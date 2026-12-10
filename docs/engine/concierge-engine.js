// ConciergeEngine — browser port of concierge-engine/src/orchestrator.
// Pipeline: understand → task graph → clarification / confirmation planning
// → tool execution → evidence retrieval → response → verification.
// Everything is deterministic and runs locally: no API keys, no server, ₹0.
import { understand } from './understanding.js';
import { KnowledgeIndex, toEvidence } from './retriever.js';
import { TOOLS, INTENT_TO_TOOL, planArguments, createDatabase, findBooking } from './tools.js';
import { verifyAnswer } from './verifier.js';
import { formatDate } from './entities.js';
import { formatMoney, formatTime, parseClock, normalize, createCorrector, tokenize } from './text.js';

const MAX_HISTORY = 40;

export function createSession() {
  return {
    conversation: [],
    goals: [],
    bookingCode: null,
    guestName: null,
    requests: [],
    handoffs: [],
    unanswered: [],
    lastTopic: null,
  };
}

export class ConciergeEngine {
  /**
   * @param {object} data  { property, topics, knowledge, rooms, bookings }
   * @param {{ today?: Date }} opts
   */
  constructor(data, { today = new Date() } = {}) {
    this.db = createDatabase(data, today);
    this.topics = [...data.topics].sort((a, b) => a.sort_order - b.sort_order);
    this.index = new KnowledgeIndex(data.knowledge);
    const topicRx = this.topics.flatMap((t) => t.regex_patterns.map((p) => {
      try { return new RegExp(p); } catch { return null; }
    })).filter(Boolean);
    // Never "fix" a word that already points at a topic (e.g. "smoking").
    this.correct = createCorrector(buildVocabulary(data), (w) => topicRx.some((rx) => rx.test(w)));
    const f = this.db.property.facts;
    // Facts rendered the way answers phrase them, so the verifier recognises them.
    this.allowedClaims = Object.values(f)
      .filter((v) => typeof v === 'string' && parseClock(v) != null)
      .map((v) => formatTime(v));
  }

  /** In demo mode, be upfront that handoffs are stored locally, not sent. */
  demoNote() {
    return this.db.property.demo_mode ? '\n_Demo: this is saved in the Host inbox (Sample data); no message is actually sent._' : '';
  }

  topic(key) {
    return this.topics.find((t) => t.topic_key === key) ?? null;
  }

  menuSections() {
    const sections = new Map();
    for (const t of this.topics) {
      if (!sections.has(t.section_title)) sections.set(t.section_title, []);
      sections.get(t.section_title).push(t);
    }
    return [...sections.entries()].map(([title, topics]) => ({ title, topics }));
  }

  welcome(session) {
    const p = this.db.property;
    return {
      text: `Namaste! 🙏 I'm the digital concierge for **${p.name}**.\nAsk me anything about your stay — timings, food, getting here, wellness — or request an early check-in / late check-out.`,
      buttons: [
        { id: 'MENU:main', label: '📋 All topics' },
        { id: 'TOOL:availability', label: '🛏️ Check availability' },
        { id: 'TOOL:late_checkout', label: '🕓 Late check-out' },
      ],
      showMenu: false,
      session,
    };
  }

  /**
   * Handle one guest message. Returns { answer, session, trace }.
   * `session` is a plain object (JSON-serialisable) owned by the caller.
   */
  handle(message, sessionIn = createSession()) {
    const started = performance.now();
    const session = structuredClone(sessionIn);
    const u = understand(message, { topics: this.topics, today: this.db.today, correct: this.correct });
    const parts = [];
    const evidence = [];
    const toolCalls = [];
    const buttons = [];
    let cards = [];
    let showMenu = false;
    const allowed = [...this.allowedClaims];

    // Remember the booking code for the whole conversation.
    if (u.entities.bookingCode) {
      const b = findBooking(this.db, u.entities.bookingCode);
      session.bookingCode = u.entities.bookingCode;
      if (b) session.guestName = b.guest_name;
    }

    const pending = session.goals.filter((g) => g.status === 'clarifying' || g.status === 'awaiting_confirmation');
    let activeGoals = [];

    // 1. Confirmation of a pending action — the engine, not a model, authorises it.
    const awaiting = pending.find((g) => g.status === 'awaiting_confirmation');
    if (awaiting && u.confirmation && u.goals.length === 0) {
      if (u.confirmation === 'yes') {
        awaiting.confirmed = true;
        awaiting.status = 'executing';
        activeGoals.push(awaiting);
      } else {
        awaiting.status = 'resolved';
        parts.push({ goalId: awaiting.id, text: "No problem — I haven't changed anything. Anything else I can help with?" });
      }
    }

    // 2. A message that only carries data answers our clarifying question.
    const clarifying = pending.filter((g) => g.status === 'clarifying');
    const fillsMissing = clarifying.some((g) => (g.missing ?? []).some((k) => u.entities[k] != null));
    const onlyLooseQuestions = u.goals.every((g) => g.intent === 'question' || (g.intent === 'topic' && !g.fromButton && g.confidence < 0.9));
    const isShort = normalize(message).split(' ').length <= 6;
    if (
      clarifying.length &&
      (u.isEntityOnly ||
        (fillsMissing && onlyLooseQuestions && isShort) ||
        (u.goals.length === 0 && !u.confirmation && !u.social.length))
    ) {
      u.goals = [];
      const fill = { ...u.entities };
      for (const g of clarifying) {
        g.entities = { ...g.entities, ...fill };
        g.status = 'open';
        activeGoals.push(g);
      }
    } else if (u.goals.length) {
      // New request supersedes older unfinished ones, but keeps useful entities.
      for (const g of pending) {
        const same = u.goals.find((n) => n.intent === g.intent);
        if (same) same.entities = { ...g.entities, ...same.entities };
        g.status = 'abandoned';
      }
    }

    for (const g of u.goals) {
      // Entities written elsewhere in the message (e.g. "SV1042, late checkout at 3")
      g.entities = { ...u.entities, ...g.entities };
      activeGoals.push(g);
    }

    // 3. Social niceties
    const name = session.guestName ? ` ${session.guestName}` : '';
    if (u.social.includes('greeting') && activeGoals.length === 0 && !parts.length) {
      const first = session.conversation.length === 0;
      parts.push({ text: `Hi${name}! 👋 How can I help you today? ${first ? 'Pick a topic below or just type your question.' : 'Ask away, or tap a topic.'}` });
      showMenu = first;
      if (!first) buttons.push({ id: 'MENU:main', label: '📋 All topics' });
    } else if (u.social.includes('greeting')) {
      parts.push({ text: `Hi${name}! 👋` });
    }
    if (u.social.includes('menu')) {
      parts.push({ text: 'Here is everything I can help with 👇' });
      showMenu = true;
    }
    if (u.social.includes('thanks') && activeGoals.length === 0) {
      parts.push({ text: `You're most welcome${name}! 😊 Anything else?` });
    }
    if (u.social.includes('bye') && activeGoals.length === 0) {
      parts.push({ text: `Have a peaceful stay${name}! 🌿 I'm here any time you need me.` });
    }

    // 4. Work through each goal.
    for (const g of activeGoals) {
      const result = this.#processGoal(g, session, { evidence, toolCalls, allowed });
      parts.push(...result.parts);
      if (result.buttons) buttons.push(...result.buttons);
      if (result.cards) cards = cards.concat(result.cards);
    }

    // 5. Nothing understood at all.
    if (parts.length === 0) {
      parts.push({
        text: "I'm not sure I understood that. You can ask things like *\"When is the pool open?\"* or *\"Late check-out at 2pm\"*, or pick a topic below.",
      });
      showMenu = true;
    }

    // 6. Update the task graph kept in the session.
    const keep = session.goals.filter((g) => g.status === 'clarifying' || g.status === 'awaiting_confirmation');
    const touched = new Set(activeGoals.map((g) => g.id));
    session.goals = [...keep.filter((g) => !touched.has(g.id)), ...activeGoals].slice(-10);

    const verification = verifyAnswer({ parts, goals: activeGoals.filter((g) => g.status !== 'abandoned'), evidence, facts: this.db.property.facts, allowed });

    const text = parts.map((p) => p.text).join('\n\n');
    const uniqueButtons = [];
    for (const b of buttons) if (!uniqueButtons.some((x) => x.id === b.id)) uniqueButtons.push(b);

    const answer = { text, buttons: uniqueButtons.slice(0, 4), cards, showMenu };
    session.conversation.push({ role: 'guest', content: message, timestamp: new Date().toISOString() });
    session.conversation.push({ role: 'assistant', content: text, timestamp: new Date().toISOString() });
    session.conversation = session.conversation.slice(-MAX_HISTORY);

    return {
      answer,
      session,
      trace: {
        understanding: { goals: u.goals.map(summariseGoal), entities: u.entities, corrected: u.corrected, social: u.social, confirmation: u.confirmation, entityOnly: u.isEntityOnly },
        taskGraph: session.goals.map(summariseGoal),
        evidence,
        toolCalls,
        verification,
        ms: Number((performance.now() - started).toFixed(2)),
      },
    };
  }

  #processGoal(g, session, ctx) {
    switch (g.intent) {
      case 'safety':
        return this.#safety(g);
      case 'human':
        return this.#human(g, session);
      case 'problem':
        return this.#problem(g, session);
      case 'rooms':
        return this.#rooms(g);
      case 'topic':
      case 'question':
        return this.#information(g, session, ctx);
      default:
        if (INTENT_TO_TOOL[g.intent]) return this.#tool(g, session, ctx);
        return this.#information(g, session, ctx);
    }
  }

  #safety(g) {
    const f = this.db.property.facts;
    g.status = 'escalated';
    return {
      parts: [
        {
          goalId: g.id,
          text: `🚨 **If this is an emergency, call ${f.emergency_number} right away.**\nThen call reception on **${f.reception_phone}** (open ${f.reception_hours}) — the campus clinic has a doctor on call and staff can reach you within minutes. ${this.db.property.demo_mode ? '' : "I've also alerted the host."}`,
        },
      ],
      buttons: [{ id: 'FAQ:medical', label: '🏥 Clinic & essentials' }],
    };
  }

  #human(g, session) {
    const p = this.db.property;
    g.status = 'escalated';
    session.handoffs.push({ at: new Date().toISOString(), request: g.request });
    return {
      parts: [{ goalId: g.id, text: `Of course. I've passed this to **${p.hostName}**, your host, who will reply here. For anything urgent, reception is on **${p.facts.reception_phone}**, ${p.facts.reception_hours}.${this.demoNote()}`, checkClaims: false }],
    };
  }

  #problem(g, session) {
    const p = this.db.property;
    g.status = 'escalated';
    session.handoffs.push({ at: new Date().toISOString(), request: g.request, type: 'problem' });
    return {
      parts: [{ goalId: g.id, text: `I'm really sorry about that 🙏 I've logged it for ${p.hostName} and the reception team so someone can fix it quickly. If it's urgent, please call reception on **${p.facts.reception_phone}** (${p.facts.reception_hours}).${this.demoNote()}`, checkClaims: false }],
    };
  }

  #rooms(g) {
    g.status = 'resolved';
    const cards = this.db.rooms.map((r) => ({
      type: 'room',
      title: r.name,
      subtitle: `Sleeps ${r.capacity} · ${formatMoney(r.price_per_night)}/night`,
      features: r.features,
    }));
    return {
      parts: [{ goalId: g.id, text: 'Here are our room types 🛏️', checkClaims: false }],
      cards,
      buttons: [{ id: 'TOOL:availability', label: '🛏️ Check availability' }],
    };
  }

  #tool(g, session, ctx) {
    const toolName = INTENT_TO_TOOL[g.intent];
    const tool = TOOLS[toolName];
    const plan = planArguments(g, toolName, session);

    if (plan.missing.length) {
      g.status = 'clarifying';
      g.missing = plan.missing;
      ctx.toolCalls.push({ tool: toolName, status: 'needs_clarification', missing: plan.missing });
      const buttons = [];
      if (plan.missing[0] === 'bookingCode') buttons.push({ id: 'SV1042', label: 'Try demo code SV1042' });
      if (plan.missing[0] === 'date') buttons.push({ id: 'tomorrow', label: 'Tomorrow' }, { id: 'this saturday for 2 nights', label: 'This weekend' });
      if (plan.missing[0] === 'time' && g.intent === 'late_checkout') buttons.push({ id: '1pm', label: '1 PM' }, { id: '3pm', label: '3 PM' });
      if (plan.missing[0] === 'time' && g.intent === 'early_checkin') buttons.push({ id: '10am', label: '10 AM' }, { id: '12pm', label: '12 PM' });
      return { parts: [{ goalId: g.id, text: plan.question, checkClaims: false }], buttons };
    }

    const result = tool.run(plan.args, this.db);
    ctx.toolCalls.push({ tool: toolName, args: redactArgs(plan.args), status: result.status });
    if (result.evidence) ctx.evidence.push(...result.evidence);

    if (result.status === 'not_found' || result.status === 'not_allowed' || result.status === 'failed') {
      if (toolName === 'check_availability' && result.status === 'not_found') {
        g.status = 'resolved';
        return {
          parts: [{ goalId: g.id, text: `Sorry, we're fully booked${result.data.guests ? ` for ${result.data.guests} guests` : ''} from ${formatDate(result.data.date, this.db.today)} for ${result.data.nights} night(s) 😔 Would you like to try another date?` }],
        };
      }
      g.status = 'failed';
      if (result.status === 'not_found' && plan.args.bookingCode) session.bookingCode = null;
      return { parts: [{ goalId: g.id, text: result.error, checkClaims: false }] };
    }

    if (toolName === 'check_availability') return this.#availabilityAnswer(g, result, ctx);
    if (toolName === 'booking_lookup') return this.#bookingAnswer(g, result);

    const d = result.data;
    if (d.noRequestNeeded) {
      g.status = 'resolved';
      const f = this.db.property.facts;
      const msg =
        toolName === 'request_early_checkin'
          ? `Good news — no request needed! Standard check-in is from **${formatTime(f.check_in_time)}**, so ${formatTime(d.minutes)} works perfectly.`
          : `Good news — no request needed! Standard check-out is **${formatTime(f.check_out_time)}**, so ${formatTime(d.minutes)} is fine.`;
      return { parts: [{ goalId: g.id, text: msg, checkClaims: false }] };
    }

    if (result.status === 'needs_confirmation') {
      g.status = 'awaiting_confirmation';
      g.summary = result.summary;
      return {
        parts: [{ goalId: g.id, text: `✅ That's possible!\n${result.summary}\n\nShall I confirm it?` }],
        buttons: [
          { id: 'yes', label: '✅ Yes, confirm' },
          { id: 'no', label: '✖️ No, thanks' },
        ],
      };
    }

    // Confirmed & executed — idempotent by booking + request type.
    g.status = 'resolved';
    const key = `${toolName}:${d.booking.code}`;
    const existing = session.requests.find((r) => r.key === key);
    const record = { key, tool: toolName, booking: d.booking.code, time: formatTime(d.minutes), date: d.date, fee: d.fee, at: new Date().toISOString() };
    if (existing) Object.assign(existing, record);
    else session.requests.push(record);
    const ref = `REQ-${d.booking.code.slice(2)}${toolName === 'request_late_checkout' ? 'L' : 'E'}`;
    return {
      parts: [
        {
          goalId: g.id,
          text: `🎉 Done! ${g.summary ?? ''}\nReference: **${ref}**. Reception has been informed${d.fee ? ' — the fee can be paid at check-out' : ''}.`,
          checkClaims: false,
        },
      ],
      buttons: [
        { id: 'FAQ:food', label: '🍽️ Dining' },
        { id: 'MENU:main', label: '📋 All topics' },
      ],
    };
  }

  #availabilityAnswer(g, result, ctx) {
    g.status = 'resolved';
    const { date, nights, guests, available } = result.data;
    for (const r of available) ctx.allowed.push(formatMoney(r.total));
    const cards = available.map((r) => ({
      type: 'room',
      title: r.room.name,
      subtitle: `${formatMoney(r.room.price_per_night)}/night · sleeps ${r.room.capacity}`,
      badge: `${r.free} left`,
      footer: `${formatMoney(r.total)} for ${nights} night${nights > 1 ? 's' : ''}`,
      features: r.room.features,
    }));
    return {
      parts: [
        {
          goalId: g.id,
          text: `${result.data.hintMissed ? `The ${result.data.hintMissed} isn't free for those dates, but here's what is` : "Here's what's free"} from **${formatDate(date, this.db.today)}** for ${nights} night${nights > 1 ? 's' : ''}${guests ? `, ${guests} guest${guests > 1 ? 's' : ''}` : ''} 🛏️`,
          checkClaims: false,
        },
      ],
      cards,
      buttons: [{ id: 'talk to the host', label: '💬 Book with host' }],
    };
  }

  #bookingAnswer(g, result) {
    g.status = 'resolved';
    const { booking: b, room, due } = result.data;
    return {
      parts: [{ goalId: g.id, text: `Here are your booking details, ${b.guest_name} 📄`, checkClaims: false }],
      cards: [
        {
          type: 'booking',
          title: `${b.code} · ${room.name}`,
          rows: [
            ['Check-in', `${formatDate(b.checkIn, this.db.today)}, ${formatTime(this.db.property.facts.check_in_time)}`],
            ['Check-out', `${formatDate(b.checkOut, this.db.today)}, ${formatTime(this.db.property.facts.check_out_time)}`],
            ['Guests', String(b.guests)],
            ['Paid', `${formatMoney(b.paid)} of ${formatMoney(b.total)}`],
            ['Balance', due > 0 ? `${formatMoney(due)} due at check-in` : 'Fully paid ✅'],
          ],
        },
      ],
      buttons: [
        { id: 'TOOL:early_checkin', label: '🕙 Early check-in' },
        { id: 'TOOL:late_checkout', label: '🕓 Late check-out' },
      ],
    };
  }

  /** "pool", "tell me about food", "khana kahan milega" → whole-topic overview. */
  #isBroad(request, topic) {
    const generic = new Set(['tell', 'about', 'info', 'information', 'detail', 'details', 'option', 'facility', 'facilitie', 'there', 'what', 'some', 'show', 'more']);
    const own = new Set(tokenize(`${topic.topic_key} ${topic.list_title}`));
    const rest = tokenize(request).filter((t) => !generic.has(t) && this.index.idf.has(t) && !own.has(t));
    const mentionsTopic = tokenize(request).some((t) => own.has(t));
    return rest.length === 0 && (mentionsTopic || tokenize(request).length <= 2);
  }

  #information(g, session, ctx) {
    const topic = g.topicKey ? this.topic(g.topicKey) : null;
    let chunks = [];

    if (topic && !g.broad) g.broad = this.#isBroad(g.request, topic);
    if (topic && g.broad) {
      chunks = this.index.topOfCategory(topic.topic_key, 3).map((c) => ({ chunk: c, score: 1 }));
    } else if (topic) {
      // Search everywhere but favour the detected topic, so "where is the
      // meditation hall?" can still surface the campus-directions note.
      const hits = this.index.search(g.request, { boostCategory: topic.topic_key, limit: 3 });
      const top = hits[0]?.score ?? 0;
      chunks = top >= 1.8 ? hits.filter((h, i) => i === 0 || (h.score >= top * 0.72 && h.chunk.category === topic.topic_key)).slice(0, 2) : this.index.topOfCategory(topic.topic_key, 2).map((c) => ({ chunk: c, score: 0.5 }));
    } else {
      // Open question: favour the topic we were just talking about, so
      // "and what about dinner?" or "how much does it cost?" stay in context.
      const hits = this.index.search(g.request, { boostCategory: session.lastTopic, limit: 3 });
      const top = hits[0]?.score ?? 0;
      if (top >= 2.2) chunks = hits.filter((h) => h.score >= top * 0.6).slice(0, 2);
    }

    if (!chunks.length) {
      g.status = 'escalated';
      session.unanswered.push({ at: new Date().toISOString(), question: g.request });
      return {
        parts: [
          {
            goalId: g.id,
            text: `Hmm, I don't have that in my notes yet, and I'd rather not guess 🙏 I've passed your question to **${this.db.property.hostName}**, who will reply here soon.${this.demoNote()}`,
            checkClaims: false,
          },
        ],
        buttons: [{ id: 'MENU:main', label: '📋 See topics' }],
      };
    }

    g.status = 'resolved';
    for (const c of chunks) ctx.evidence.push(toEvidence(c.chunk, c.score));
    const resolvedTopic = this.topic(chunks[0].chunk.category) ?? topic;
    if (resolvedTopic) session.lastTopic = resolvedTopic.topic_key;
    const lines = chunks.map((c) => c.chunk.content);
    let text = resolvedTopic ? `**${resolvedTopic.list_title}**\n` : '';
    text += lines.length > 1 ? lines.map((l) => `• ${l}`).join('\n') : lines[0];
    if (resolvedTopic?.maps_destination && (g.broad || /where|direction|how (do|to) (i )?(get|reach|go)|map|location/.test(normalize(g.request)))) {
      text += `\n📍 [Open in Google Maps](https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(resolvedTopic.maps_destination)})`;
    }

    const buttons = [];
    for (const key of (resolvedTopic?.related_topic_keys ?? []).slice(0, 3)) {
      if (key === 'default') buttons.push({ id: 'MENU:main', label: '📋 All topics' });
      else {
        const t = this.topic(key);
        if (t) buttons.push({ id: `FAQ:${key}`, label: t.list_title });
      }
    }
    return { parts: [{ goalId: g.id, text }], buttons };
  }
}

const EXTRA_VOCAB =
  'tomorrow today tonight breakfast lunch dinner available availability vacancy booking reservation checkout checkin ' +
  'early late emergency swimming meditation password wifi airport station taxi directions massage ayurveda yoga library ' +
  'medicine doctor hospital pharmacy cancel cancellation refund payment children family weekend saturday sunday monday ' +
  'smoking smoke alcohol pets tuesday wednesday thursday friday january february march april june july august september october november december ' +
  'complaint broken working problem dirty noisy towel laundry parking reception schedule timing timings program event';

function buildVocabulary(data) {
  const words = new Set(EXTRA_VOCAB.split(/\s+/));
  const add = (text) => {
    for (const w of normalize(text).match(/[a-z]+/g) ?? []) words.add(w);
  };
  for (const k of data.knowledge) add(`${k.category} ${k.content}`);
  for (const t of data.topics) {
    add(`${t.list_title} ${t.list_description ?? ''} ${t.faq_question}`);
    for (const p of t.regex_patterns) add(p.replace(/\\[a-z]/g, ' ').replace(/[^a-z ]/g, ' '));
  }
  for (const r of data.rooms) add(`${r.name} ${r.features.join(' ')}`);
  return words;
}

function summariseGoal(g) {
  return { id: g.id, intent: g.intent, kind: g.kind, status: g.status, topic: g.topicKey ?? undefined, request: g.request, entities: g.entities, missing: g.missing };
}

function redactArgs(args) {
  const out = {};
  for (const [k, v] of Object.entries(args)) if (v != null && v !== false) out[k] = k === 'time' ? formatTime(v.minutes) : v;
  return out;
}
