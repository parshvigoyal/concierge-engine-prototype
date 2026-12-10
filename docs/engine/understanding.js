// Rule-based understanding layer — replaces the LLM "UnderstandingModel".
// Splits a guest message into clauses, finds one or more goals per message,
// and extracts entities. Deterministic, instant, free.
import { normalize, applyPhraseMap } from './text.js';
import { extractEntities } from './entities.js';

const RX = {
  greeting: /^(hi+|hello+|hey+|hola|namaste|namaskar|good (morning|afternoon|evening)|yo)\b[\s!,.]*$/,
  greetingPrefix: /^(hi+|hello+|hey+|namaste|good (morning|afternoon|evening))\b[\s!,.]*/,
  thanks: /\b(thanks?|thank you|thx|ty|dhanyavad|shukriya|great,? thanks|perfect|awesome|got it|cool)\b/,
  bye: /\b(bye|good ?night|see you|that'?s all)\b/,
  menu: /\b(menu|help|options|topics|what can you (do|help)|start over|main menu)\b/,
  yes: /^(yes|yeah|yep|yup|sure|ok(ay)?|confirm(ed)?|please do|go ahead|do it|book it|haan|ha|ji|y)\b/,
  no: /^(no|nope|nah|cancel|don'?t|not now|never ?mind|leave it)\b/,
  human: /\b(talk|speak|chat|connect)\b.*\b(human|person|someone|host|staff|manager|owner|meera|real)\b|\b(call me|human please|agent)\b/,
  safety: /\b(emergency|fire|smoke alarm|injur|bleed|unconscious|faint|chest pain|heart attack|can'?t breathe|ambulance|police|unsafe|attack|snake|accident|stroke)\b/,
  problem: /\b(not working|doesn'?t work|isn'?t working|broken|dirty|noisy|noise|complain|complaint|no hot water|cold water|leak|smell|stinks?|bugs?|insects?|mosquito|ac (is )?not|power cut|no power|no electricity|locked out|lost (my )?key|unhappy|disappointed|rude)\b/,
  availability: /\b(availab\w*|vacanc\w*|free rooms?|any rooms?|rooms? (free|left|open)|book (a |the )?(\w+ )?(room|cottage|suite|dorm|bed|stay)|need (a )?room|room for|can i (book|stay)|want to (book|stay)|reserve|do you have (a |any )?(room|space|cottage|suite))\b/,
  earlyCheckin: /\b(early check.?in|check.?in early|checkin early|arrive early|come early|reach early|arriving early|earlier check.?in|check.?in (at|by|around) \d|check in before)\b|\bcheck.?in\b.{0,25}\bearly\b|\bearly\b.{0,20}\bcheck.?in\b/,
  lateCheckout: /\b(late check.?out|check.?out late|checkout late|leave late|leave later|later check.?out|extend (my )?check.?out|check.?out (at|by|around) \d|stay (a bit |little )?(longer|later) (on|till|until)|check out after)\b|\bcheck.?out\b.{0,25}\blate\b|\blate\b.{0,20}\bcheck.?out\b/,
  cancel: /\b(cancel|cancellation|refund|change (my )?(dates?|booking)|reschedule|postpone)\b/,
  booking: /\b(my booking|booking details|my reservation|my stay|reservation details|balance|how much (do i|i|left to) (owe|pay)|amount due|have i paid|payment status|my room)\b/,
  rooms: /\b(room types?|what rooms|kinds? of rooms|room (price|rate|tariff)s?|tariff|how much (is|for) a (room|night)|price per night)\b/,
};

/** Split a message into clauses that may each carry a separate goal. */
export function splitClauses(message) {
  const text = normalize(message);
  return text
    .split(/(?<=[?!.])\s+|\s*[;\n]\s*|\s+(?:and also|also|plus|and then|btw|by the way)\s+|\s+and\s+(?=(?:what|where|when|how|is|are|can|could|do|does|any|i|my|the|tell)\b)/)
    .map((c) => c.replace(/^[,.\s]+|[,\s]+$/g, '').trim())
    .filter((c) => c.length > 0);
}

function matchTopic(clause, topics) {
  let best = null;
  for (const t of topics) {
    let hits = 0;
    for (const p of t.regex_patterns) {
      try {
        if (new RegExp(p).test(clause)) hits += 1;
      } catch {
        /* skip malformed pattern */
      }
    }
    if (hits > 0 && (!best || hits > best.hits)) best = { key: t.topic_key, hits };
  }
  return best?.key ?? null;
}

let goalCounter = 0;
function goal(kind, intent, request, extra = {}) {
  goalCounter += 1;
  return {
    id: `g${Date.now().toString(36)}${goalCounter}`,
    kind,
    intent,
    request,
    status: 'open',
    entities: {},
    confidence: 0.9,
    ...extra,
  };
}

/**
 * Understand one guest message.
 * Returns { goals, entities, confirmation, social, isEntityOnly }.
 */
export function understand(message, { topics, today = new Date(), correct = null }) {
  const original = normalize(message);
  const mapped = applyPhraseMap(original);
  const raw = correct ? correct(mapped) : mapped;
  const entities = extractEntities(raw, today);
  const bookingCode = extractEntities(message, today).bookingCode;
  if (bookingCode) entities.bookingCode = bookingCode;
  const result = { goals: [], entities, confirmation: null, social: [], isEntityOnly: false, corrected: raw !== original ? raw : null };

  if (!raw) return result;

  // A bare "11" or "3 pm" is almost always an answer to "what time?".
  const bareTime = /^(?:at |by |till |until )?(\d{1,2})$/.exec(raw);
  if (bareTime && Number(bareTime[1]) <= 23) {
    result.entities.time ??= { minutes: Number(bareTime[1]) * 60, explicit: Number(bareTime[1]) > 12 };
    result.isEntityOnly = true;
    return result;
  }

  // Button presses from the UI carry explicit ids — no guessing needed.
  const button = /^(faq|menu|tool):(\w+)$/i.exec(message.trim());
  if (button) {
    const [, type, key] = button;
    if (type.toLowerCase() === 'menu') result.social.push('menu');
    else if (type.toLowerCase() === 'tool') result.goals.push(goal('action', key, message, { fromButton: true }));
    else result.goals.push(goal('information', 'topic', message, { topicKey: key, fromButton: true, broad: true }));
    return result;
  }

  if (RX.yes.test(raw) && raw.split(' ').length <= 6) result.confirmation = 'yes';
  else if (RX.no.test(raw) && raw.split(' ').length <= 6) result.confirmation = 'no';

  let text = raw;
  if (RX.greetingPrefix.test(text)) {
    result.social.push('greeting');
    text = text.replace(RX.greetingPrefix, '').trim();
  }

  for (const clause of splitClauses(text)) {
    const words = clause.split(' ').length;
    const clauseEntities = extractEntities(clause, today);

    if (RX.safety.test(clause)) {
      result.goals.push(goal('safety', 'safety', clause, { entities: clauseEntities, confidence: 1 }));
      continue;
    }
    if (RX.human.test(clause)) {
      result.goals.push(goal('action', 'human', clause));
      continue;
    }
    if (RX.problem.test(clause)) {
      result.goals.push(goal('problem', 'problem', clause, { topicKey: matchTopic(clause, topics) }));
      continue;
    }
    if (RX.lateCheckout.test(clause)) {
      result.goals.push(goal('action', 'late_checkout', clause, { entities: clauseEntities }));
      continue;
    }
    if (RX.earlyCheckin.test(clause)) {
      result.goals.push(goal('action', 'early_checkin', clause, { entities: clauseEntities }));
      continue;
    }
    if (RX.availability.test(clause)) {
      const hint = /\b(family|garden|dorm|suite|lake)\b/.exec(clause)?.[1];
      result.goals.push(goal('information', 'availability', clause, { entities: { ...clauseEntities, ...(hint ? { roomHint: hint } : {}) } }));
      continue;
    }
    if (RX.cancel.test(clause) && !RX.yes.test(clause)) {
      result.goals.push(goal('information', 'topic', clause, { topicKey: 'stay', confidence: 0.9 }));
      continue;
    }
    if (RX.booking.test(clause)) {
      result.goals.push(goal('information', 'booking', clause, { entities: clauseEntities }));
      continue;
    }
    if (RX.rooms.test(clause)) {
      result.goals.push(goal('information', 'rooms', clause));
      continue;
    }
    if (RX.menu.test(clause) && words <= 6) {
      result.social.push('menu');
      continue;
    }
    if (RX.greeting.test(clause)) {
      result.social.push('greeting');
      continue;
    }
    if ((RX.thanks.test(clause) || RX.bye.test(clause)) && words <= 6) {
      result.social.push(RX.bye.test(clause) ? 'bye' : 'thanks');
      continue;
    }
    if ((RX.yes.test(clause) || RX.no.test(clause)) && words <= 6) continue;

    // Clause that is only data (a code, a date, a time) — likely answers a question we asked.
    const stripped = clause
      .replace(/\b(sv[\s-]?\d{4}|\d{1,2}(:\d{2})?\s*(am|pm)?|today|tomorrow|tonight|noon|next|this|coming|(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|st|nd|rd|th|week|weekend|it'?s|is|my|code|booking|at|by|on|for|from|to|the|around|nights?|days?|people|guests?|of us|\d+)\b/g, '')
      .replace(/[^a-z]/g, '');
    if (Object.keys(clauseEntities).length > 0 && stripped.length <= 3) {
      result.isEntityOnly = true;
      continue;
    }

    const topicKey = matchTopic(clause, topics);
    result.goals.push(
      goal('information', topicKey ? 'topic' : 'question', clause, {
        topicKey,
        broad: false,
        confidence: topicKey ? 0.85 : 0.5,
      }),
    );
  }

  if (result.goals.length === 0 && result.social.length === 0 && !result.confirmation && Object.keys(entities).length) {
    result.isEntityOnly = true;
  }
  return result;
}
