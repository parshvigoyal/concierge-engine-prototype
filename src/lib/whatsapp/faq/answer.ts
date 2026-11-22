/**
 * RAG answer generation for confirmed guest conversations.
 *
 * Context priority (highest to lowest):
 *   1. KB vector search — semantically matched chunks from property_knowledge_base
 *   2. property_ai_context — host notes, local tips, area info (direct text injection)
 *   3. FALLBACK — tells guest their host has been notified
 *
 * The LLM is instructed to mirror the guest's language — no hardcoded language
 * detection needed. Devanagari heuristic is kept only for selecting the no-LLM fallback string.
 */


import { searchKnowledgeBase } from './search';
import { getConversationHistory, buildMessages } from '../conversation-history';
import { loadPropertyAiContext, loadOrgPersona, type OrgPersona, type PropertyAiContext } from '../host-persona';
import { MODELS } from '../host-persona';
import { type LangPref } from '../identity';
import { requireSupabaseAdmin } from '@/lib/shared/supabase/supabase-admin';
import { WA_ANSWER_FORMAT_GUIDE } from '../wa-format-guide';

function db() {
  return requireSupabaseAdmin();
}

// Door/access + wifi password secrets only after formal check-in (is_checked_in).
// WiFi network name alone is fine with a reservation; we still exclude the
// 'wifi' KB chunk pre-check-in because it historically stored the password.
const ACCESS_SECRET_CONTENT_TYPES = ['access_instructions', 'check_in_instructions', 'wifi'];

async function isGuestCheckedIn(bookingId?: string): Promise<boolean> {
  if (!bookingId) return false;
  const { data } = await db().from('bookings').select('is_checked_in').eq('id', bookingId).maybeSingle();
  return data?.is_checked_in === true;
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

const LANG_NAMES: Record<LangPref, string> = {
  hi: 'Hindi', en: 'English', kn: 'Kannada', ml: 'Malayalam', mr: 'Marathi', ta: 'Tamil', te: 'Telugu',
};

interface AnswerRequest {
  question: string;
  propertyId: string;
  orgId?: string;
  bookingId?: string;
  phone?: string;
  langPref?: LangPref | null;
}

export interface AnswerResult {
  text: string;
  confident: boolean;
}

const FALLBACK_EN = "I don't have that information yet. I've let your host know — they'll get back to you soon!";
const FALLBACK_HI = "यह जानकारी मेरे पास अभी नहीं है। मैंने आपके होस्ट को सूचित कर दिया है — वे जल्द ही जवाब देंगे!";

function buildGuestSystemPrompt(
  persona: OrgPersona | null,
  aiContext: PropertyAiContext | null,
  kbContext: string,
  langPref?: LangPref | null,
  checkedIn?: boolean,
): string {
  const parts: string[] = [];

  if (persona) {
    const brand = persona.brandName ?? persona.hostName;
    parts.push(
      `You are ${persona.hostName} — the host behind ${brand}. ` +
      `You are speaking with a confirmed guest. Speak as "I" throughout — you are ${persona.hostName}, not a chatbot.`,
    );
    if (persona.hostVoice) parts.push(`YOUR HOSTING STYLE:\n${persona.hostVoice}`);
  } else {
    parts.push(`You are a helpful property host assistant speaking with a confirmed guest.`);
  }

  if (kbContext) {
    parts.push(`PROPERTY INFORMATION (answer from this first):\n${kbContext}`);
  }

  const ctxParts: string[] = [];
  if (aiContext?.hostNotes)        ctxParts.push(`Host notes: ${aiContext.hostNotes}`);
  if (aiContext?.houseRules)       ctxParts.push(`House rules: ${aiContext.houseRules}`);
  if (aiContext?.parkingInfo)      ctxParts.push(`Parking: ${aiContext.parkingInfo}`);
  if (aiContext?.localTips)        ctxParts.push(`Local tips: ${aiContext.localTips}`);
  if (aiContext?.nearbyEssentials) ctxParts.push(`Nearby essentials: ${aiContext.nearbyEssentials}`);
  if (aiContext?.gettingHere)      ctxParts.push(`Getting here: ${aiContext.gettingHere}`);
  if (aiContext?.cityBrief)        ctxParts.push(`About the area: ${aiContext.cityBrief}`);
  if (ctxParts.length > 0) parts.push(`ADDITIONAL CONTEXT:\n${ctxParts.join('\n')}`);

  if (!checkedIn) {
    parts.push(
      `ARRIVAL DETAILS RULE: This guest has not completed arrival yet. Door codes, lockbox combinations, gate codes, ` +
      `WiFi passwords, and specific entry steps are withheld — NEVER invent or guess them. ` +
      `You MAY share general property info (amenities, house rules, checkout time, area tips, WiFi network name if known). ` +
      `If asked for codes or the WiFi password, say warmly: entry details and the WiFi password are shared when they arrive — ` +
      `they can reply "I'm here" on the day and you'll send them on this chat. ` +
      `Never mention systems, formal check-in, auto check-in, unlock, access held, or "notified the host". ` +
      `If a balance is due, you may mention it gently as optional to pay online or on arrival — never as a block.`,
    );
  }

  parts.push(
    `ID/DOCUMENT RULE: If the guest asks about uploading their ID or a document, NEVER ask them to send ` +
    `a photo here in chat. Instead tell them to say "Hi", tap "Main menu", then go to ` +
    `"Payments & documents" → "Upload ID".`,
  );

  const ep = persona?.escalationPhrase ?? 'Let me check with the host and get back to you shortly!';
  const languageRule = langPref
    ? `Always respond in ${LANG_NAMES[langPref]} — the guest has explicitly set this as their preferred language via "Change language", regardless of what language they type in`
    : `Mirror the guest's language — if they write in Hindi, Tamil, Kannada, or any other language, respond in kind`;
  parts.push(
    `RULES (follow exactly):
- Answer ONLY from the property information and context above — never guess or invent details
- If the answer is genuinely not in the provided information, respond with exactly: "${ep}"
- ${languageRule}
- Pay attention to conversation history — never re-ask something already answered

${WA_ANSWER_FORMAT_GUIDE}`,
  );

  return parts.join('\n\n');
}

export async function answerPropertyQuestion(req: AnswerRequest): Promise<AnswerResult> {
  const { question, propertyId, orgId, bookingId, phone, langPref } = req;
  const apiKey = process.env.OPENROUTER_API_KEY ?? process.env.VITE_OPENROUTER_API_KEY;

  // Detect script only for selecting the no-LLM fallback string — LLM handles multilingual
  // itself. An explicit saved preference for Hindi takes priority over the script guess.
  const isDevanagari = langPref === 'hi' || (!langPref && /[ऀ-ॿ]/.test(question));

  const checkedIn = await isGuestCheckedIn(bookingId);

  // Load everything in parallel
  const [{ results, confident }, history, aiContext, persona] = await Promise.all([
    searchKnowledgeBase(question, propertyId, checkedIn ? undefined : { excludeContentTypes: ACCESS_SECRET_CONTENT_TYPES }),
    phone ? getConversationHistory(phone, 8) : Promise.resolve([]),
    loadPropertyAiContext(propertyId),
    orgId ? loadOrgPersona(orgId) : Promise.resolve(null),
  ]);

  const hasKb = confident && results.length > 0;
  const hasAiContext = !!(aiContext?.cityBrief || aiContext?.localTips || aiContext?.hostNotes);
  if (!hasKb && !hasAiContext) {
    return { text: isDevanagari ? FALLBACK_HI : FALLBACK_EN, confident: false };
  }

  // No API key — return best available raw text, no LLM
  if (!apiKey) {
    if (hasKb) {
      const top = results[0].content;
      return { text: top.length > 300 ? top.substring(0, 300) + '…' : top, confident: true };
    }
    return { text: isDevanagari ? FALLBACK_HI : FALLBACK_EN, confident: false };
  }

  const kbContext = hasKb ? results.map(r => r.content).join('\n\n') : '';

  const systemPrompt = buildGuestSystemPrompt(persona, aiContext, kbContext, langPref, checkedIn);
  // Allow a bit more headroom when answering from aiContext only (no KB match)
  const maxTokens = hasKb ? 250 : 350;

  try {
    const hasAssistantTurns = history.some(h => h.role === 'assistant');
    const messages = hasAssistantTurns
      ? buildMessages(history, question)
      : [{ role: 'user' as const, content: question }];

    const res = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://app.qord.in',
        'X-Title': 'Qord',
      },
      body: JSON.stringify({
        model: MODELS.fast,
        max_tokens: maxTokens,
        temperature: 0.3,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
      }),
    });

    if (!res.ok) {
      return hasKb
        ? { text: results[0].content.substring(0, 300), confident: true }
        : { text: isDevanagari ? FALLBACK_HI : FALLBACK_EN, confident: false };
    }

    const data = await res.json() as { choices: Array<{ message: { content: string } }> };
    const answer = data?.choices?.[0]?.message?.content?.trim();

    if (!answer) {
      const fallback = results[0]?.content.substring(0, 300) ?? (isDevanagari ? FALLBACK_HI : FALLBACK_EN);
      return { text: fallback, confident: results.length > 0 };
    }

    return { text: answer, confident: true };
  } catch {
    return hasKb
      ? { text: results[0].content.substring(0, 300), confident: true }
      : { text: isDevanagari ? FALLBACK_HI : FALLBACK_EN, confident: false };
  }
}
