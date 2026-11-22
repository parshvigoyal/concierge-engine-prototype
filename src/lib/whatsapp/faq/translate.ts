/**
 * Lightweight translation pass for cached English content (Amenities, Local
 * Guide). These answers are cached in English per property (see
 * content-cache.ts) since the underlying property data doesn't vary by
 * guest — but a guest's saved language preference still needs to be honored.
 * Translating the already-final English text is a small, cheap LLM call
 * compared to re-running the full RAG + generation pipeline per guest.
 *
 * Not itself cached per language yet — every non-English request re-translates.
 * If that becomes a meaningful cost, the next step is caching per
 * (property_id, content_type, lang) instead of just (property_id, content_type).
 */

import { MODELS } from '../host-persona';
import { type LangPref } from '../identity';

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

const LANG_NAMES: Record<LangPref, string> = {
  hi: 'Hindi', en: 'English', kn: 'Kannada', ml: 'Malayalam', mr: 'Marathi', ta: 'Tamil', te: 'Telugu',
};

export async function translateForGuest(englishText: string, langPref?: LangPref | null): Promise<string> {
  if (!langPref || langPref === 'en') return englishText;

  const apiKey = process.env.OPENROUTER_API_KEY ?? process.env.VITE_OPENROUTER_API_KEY;
  if (!apiKey) return englishText;

  try {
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
        max_tokens: 400,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content: `Translate the following WhatsApp message into ${LANG_NAMES[langPref]}. Keep all emoji, *bold* markdown, line breaks, and formatting exactly as-is — only translate the words. Reply with ONLY the translated text, nothing else.`,
          },
          { role: 'user', content: englishText },
        ],
      }),
    });

    if (!res.ok) return englishText;

    const data = (await res.json()) as { choices: Array<{ message: { content: string } }> };
    const translated = data?.choices?.[0]?.message?.content?.trim();
    return translated || englishText;
  } catch {
    return englishText;
  }
}
