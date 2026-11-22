/**
 * Builds the "talk to someone" message — host + caretaker contact info in one
 * reply. Shared by the guest menu Flow (rendered inside the TALK_RESULT
 * screen) and the chat send that mirrors it once the guest taps
 * "Send to chat", and also reused directly by the chat-keyword path
 * (handleCaretakerContact in handlers/guest.ts).
 */

import { type Identity } from '../identity';
import { getCaretakerPhonesForProperty, getHostPhonesForOrg } from '../client';
import { createHostNotification } from '../host-notify';
import { GT } from '../guest-i18n';
import { getCachedContent, setCachedContent } from './content-cache';

interface TalkPhones {
  hostPhones: string[];
  caretakerPhones: string[];
}

export async function buildTalkMessage(identity: Identity): Promise<string> {
  if (!identity.propertyId) {
    return `I couldn't find your property details. Please contact your host.`;
  }

  let phones: TalkPhones | null = null;
  const cached = await getCachedContent(identity.propertyId, 'talk');
  if (cached) {
    try { phones = JSON.parse(cached) as TalkPhones; } catch { phones = null; }
  }

  if (!phones) {
    const caretakerPhones = await getCaretakerPhonesForProperty(identity.propertyId);
    const hostPhones = identity.orgId ? await getHostPhonesForOrg(identity.orgId) : [];

    if (caretakerPhones.length === 0 && identity.orgId) {
      // Only fires on a fresh (cache-miss) lookup — once cached, this stays
      // quiet until manager_property_access actually changes (see the
      // invalidation trigger), instead of re-notifying the host every time
      // any guest opens Talk to someone with no caretaker assigned.
      void createHostNotification({
        orgId: identity.orgId,
        type: 'guest_issue',
        title: `Caretaker contact requested — ${identity.propertyName ?? 'Property'}`,
        body: `${identity.guestName ?? 'Your guest'} asked to talk to someone, but no caretaker is assigned to this property yet.`,
        propertyId: identity.propertyId,
        referenceId: identity.bookingId,
        referenceType: identity.bookingId ? 'booking' : undefined,
      });
    }

    phones = { hostPhones, caretakerPhones };
    // Awaited, not fire-and-forget — see build-amenities-message.ts for why.
    await setCachedContent(identity.propertyId, 'talk', JSON.stringify(phones));
  }

  const { hostPhones, caretakerPhones } = phones;
  const gt = GT(identity.langPref);
  const lines = [gt.guestTalkHeader];

  lines.push(
    hostPhones.length
      ? gt.guestTalkHost(hostPhones.join(', '))
      : gt.guestTalkHostUnavailable,
  );

  lines.push(
    caretakerPhones.length
      ? gt.guestTalkCaretaker(caretakerPhones.join(', '))
      : gt.guestTalkCaretakerUnassigned,
  );

  return lines.join('');
}
