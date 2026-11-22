/**
 * LLM answering for concierge properties (properties with concierge_enabled = true).
 *
 * Reads org_host_persona (host voice / brand) + property_ai_context for this
 * specific property only — no pre-built vector embeddings needed.
 */


import type { AnswerResult } from './answer';
import { LANG_LABEL } from '../language';
import { requireSupabaseAdmin } from '@/lib/shared/supabase/supabase-admin';
import { WA_ANSWER_FORMAT_GUIDE } from '../wa-format-guide';

function db() {
  return requireSupabaseAdmin();
}

export async function answerConciergeQuestion(req: {
  question: string;
  propertyId: string;
  orgId: string;
  guestName?: string;
  language: string; // BCP 47 tag — 'en', 'hi', 'te', 'ta', 'ar', etc.
}): Promise<AnswerResult> {
  const { question, propertyId, orgId, guestName, language } = req;
  const apiKey = process.env.OPENAI_API_KEY;
  const supabase = db();

  // 1. Fetch the org's host persona (voice, brand, escalation phrase)
  const { data: persona } = await supabase
    .from('org_host_persona')
    .select('host_name, brand_name, host_bio, host_voice, few_shots, escalation_phrase')
    .eq('org_id', orgId)
    .single();

  if (!persona) {
    return { text: "I don't have that information right now.", confident: false };
  }

  const escalationPhrase = persona.escalation_phrase ?? 'speak to host';

  // 2. Fetch property_ai_context for this specific property only
  const { data: ctx } = await supabase
    .from('property_ai_context')
    .select('city_brief, host_notes, local_tips, unique_features, nearby_essentials, getting_here, house_rules, parking_info')
    .eq('property_id', propertyId)
    .maybeSingle();

  const knowledgeParts: string[] = [];

  if (persona.host_bio) {
    knowledgeParts.push(`About ${persona.brand_name ?? 'the property'}:\n${persona.host_bio}`);
  }

  if (ctx) {
    if (ctx.city_brief)        knowledgeParts.push(`Property Overview:\n${ctx.city_brief}`);
    if (ctx.host_notes)        knowledgeParts.push(`Host Notes:\n${ctx.host_notes}`);
    if (ctx.local_tips)        knowledgeParts.push(`Local Tips & Contacts:\n${ctx.local_tips}`);
    if (ctx.unique_features)   knowledgeParts.push(`Unique Features:\n${ctx.unique_features}`);
    if (ctx.nearby_essentials) knowledgeParts.push(`Nearby Essentials:\n${ctx.nearby_essentials}`);
    if (ctx.getting_here)      knowledgeParts.push(`Getting Here:\n${ctx.getting_here}`);
    if (ctx.house_rules)       knowledgeParts.push(`House Rules:\n${ctx.house_rules}`);
  }

  if (Array.isArray(persona.few_shots) && persona.few_shots.length > 0) {
    const examples = (persona.few_shots as Array<{ q: string; a: string }>)
      .map(qa => `Q: ${qa.q}\nA: ${qa.a}`)
      .join('\n\n');
    knowledgeParts.push(`Example Q&A:\n${examples}`);
  }

  const knowledgeContext = knowledgeParts.join('\n\n---\n\n');

  if (!apiKey || !knowledgeContext) {
    return {
      text: `I don't have that specific detail right now. Type *${escalationPhrase}* and I'll connect you directly! 🙏`,
      confident: false,
    };
  }

  const langName = LANG_LABEL[language] ?? 'English';
  const langInstruction = `Reply in ${langName}. Mirror the guest's own language — if they wrote in ${langName}, respond naturally in ${langName}. Do not switch languages unless the guest does. Use simple, warm, conversational language.`;

  const systemPrompt = `You are ${persona.host_name ?? 'a helpful concierge'} for *${persona.brand_name ?? 'our property'}*.
Voice: ${persona.host_voice ?? 'Warm, helpful, concise, honest.'}
${guestName ? `Guest name: ${guestName}.` : ''}

Rules:
- Answer ONLY what the guest specifically asked about. Do NOT volunteer information about other facilities, topics, or services that were not part of their question — even if they appear nearby in the knowledge base.
- Answer ONLY from the knowledge below. If the answer is not there, honestly say you don't know and suggest typing "${escalationPhrase}".
- End with a practical next step or offer to help further, max 180 words total.
- ${langInstruction}

${WA_ANSWER_FORMAT_GUIDE}

Knowledge:
${knowledgeContext.substring(0, 7000)}`;

  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        max_tokens: 280,
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: question },
        ],
      }),
    });

    if (!res.ok) {
      console.error('[Concierge] GPT error:', await res.text());
      return {
        text: `I'm having trouble right now. Type *${escalationPhrase}* for immediate help. 🙏`,
        confident: false,
      };
    }

    const data = await res.json();
    const answer = data?.choices?.[0]?.message?.content?.trim();

    if (!answer) {
      return {
        text: `I'm unable to answer that right now. Type *${escalationPhrase}* and I'll connect you! 🙏`,
        confident: false,
      };
    }

    return { text: answer, confident: true };
  } catch (e) {
    console.error('[Concierge] answerConciergeQuestion error:', e);
    return {
      text: `I'm having trouble right now. Type *${escalationPhrase}* and I'll connect you directly! 🙏`,
      confident: false,
    };
  }
}
