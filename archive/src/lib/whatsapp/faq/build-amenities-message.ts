/**
 * Builds the consolidated amenities/how-to-guide message — shared by the
 * guest menu Flow (rendered inside the AMENITIES_RESULT screen) and the
 * chat send that mirrors it once the guest taps "Send to chat".
 */

import { type Identity } from '../identity';
import { answerPropertyQuestion } from './answer';
import { getCachedContent, setCachedContent } from './content-cache';
import { translateForGuest } from './translate';

export async function buildAmenitiesMessage(identity: Identity): Promise<string> {
  if (!identity.propertyId) {
    return `I couldn't find your property details. Please contact your host.`;
  }

  const notConfidentText = `I don't have detailed appliance instructions saved yet for ${identity.propertyName ?? 'this property'} — I've let your host know. For anything urgent, reply *issue* and I'll connect you with the caretaker right away.`;

  let englishText = await getCachedContent(identity.propertyId, 'amenities');

  if (!englishText) {
    // Generation is always English regardless of the guest's preference —
    // this is the single cached source of truth for the whole property.
    const answer = await answerPropertyQuestion({
      question: 'Give the guest a combined how-to guide covering: how to use the TV and OTT apps, how to turn on the geyser/hot water, how to use the AC/thermostat, and the garbage disposal rules — based only on the property information provided. If something is not documented, mention it once at the end rather than repeating it.',
      propertyId: identity.propertyId,
      orgId: identity.orgId,
      bookingId: identity.bookingId,
      phone: identity.phone,
    });

    if (!answer.confident) return notConfidentText;

    englishText = answer.text;
    // Awaited, not fire-and-forget — on Vercel a serverless function can freeze
    // execution as soon as its response is sent, which would silently drop an
    // un-awaited write for the very last content built before returning.
    await setCachedContent(identity.propertyId, 'amenities', englishText);
  }

  return translateForGuest(englishText, identity.langPref);
}
