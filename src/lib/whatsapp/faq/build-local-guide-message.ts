/**
 * Builds the local-guide answer for a given sub-item (restaurants, supermarket,
 * attractions, transport) — shared by the guest menu Flow (rendered inside the
 * LOCAL_GUIDE_RESULT screen) and the chat send that mirrors it once the guest
 * taps "Send to chat".
 */

import { type Identity } from '../identity';
import { answerPropertyQuestion } from './answer';
import { getCachedContent, setCachedContent, type ContentType } from './content-cache';
import { translateForGuest } from './translate';

const LOCAL_GUIDE_QUESTIONS: Record<string, string> = {
  restaurants:  'What are some good restaurants and cafes near this property?',
  supermarket:  'Where is the closest supermarket or pharmacy to this property?',
  attractions:  'What are the top attractions and things to do near this property?',
  transport:    'How can guests get around the area near this property — metro, cabs, autos, etc.?',
};

const LOCAL_GUIDE_CACHE_TYPES: Record<string, ContentType> = {
  restaurants:  'local_guide_restaurants',
  supermarket:  'local_guide_supermarket',
  attractions:  'local_guide_attractions',
  transport:    'local_guide_transport',
};

export async function buildLocalGuideMessage(identity: Identity, item?: string): Promise<string> {
  const question = item ? LOCAL_GUIDE_QUESTIONS[item] : undefined;
  if (!question || !item || !identity.propertyId) {
    return `Sorry, I couldn't understand that. Please try again.`;
  }

  const notConfidentText = `I don't have that local info saved yet — I've let your host know. Feel free to ask me anything else in the meantime! 😊`;
  const contentType = LOCAL_GUIDE_CACHE_TYPES[item];

  let englishText = await getCachedContent(identity.propertyId, contentType);

  if (!englishText) {
    // Generation is always English regardless of the guest's preference —
    // this is the single cached source of truth for the whole property.
    const answer = await answerPropertyQuestion({
      question,
      propertyId: identity.propertyId,
      orgId: identity.orgId,
      bookingId: identity.bookingId,
      phone: identity.phone,
    });

    if (!answer.confident) return notConfidentText;

    englishText = answer.text;
    // Awaited, not fire-and-forget — see build-amenities-message.ts for why.
    await setCachedContent(identity.propertyId, contentType, englishText);
  }

  return translateForGuest(englishText, identity.langPref);
}
