/**
 * Builds the consolidated "everything about your stay" FAQ message —
 * shared by the guest menu Flow (rendered inside the FAQ_RESULT screen)
 * and the chat send that mirrors it once the guest taps "Send to chat".
 *
 * Parking and Getting Here deliberately stay out of this message — they're
 * only reachable via property_ai_context / the AI answer layer (Amenities,
 * Local Guide, or a free-text question), not folded into the structured FAQ.
 */


import { type Identity } from '../identity';
import { formatDateTimeIST } from '../formatters';
import { GT } from '../guest-i18n';
import { requireSupabaseAdmin } from '@/lib/shared/supabase/supabase-admin';
import { resolveGuestStayLabel } from '../guest-stay-label';

function db() {
  return requireSupabaseAdmin();
}

export async function buildFaqMessage(identity: Identity): Promise<string | null> {
  if (!identity.bookingId) return null;

  const { data: booking } = await db()
    .from('bookings')
    .select('org_id, check_in, check_out, guest_access_code, is_checked_in, properties!property_id(name, wifi_name, wifi_password, check_out_instructions, check_in_instructions, access_instructions, checkin_checklist, google_map_link, address, house_rules)')
    .eq('id', identity.bookingId)
    .single();

  if (!booking) return null;

  const prop = (booking as any).properties ?? {};
  const rawPropName = prop.name ?? identity.propertyName ?? 'your stay';
  // Brand - property (e.g. "Acreations - Test") so guests know which host portfolio
  const propName = await resolveGuestStayLabel({
    orgId: (booking as any).org_id ?? identity.orgId,
    propertyName: rawPropName,
    fallback: 'your stay',
  });
  const gt = GT(identity.langPref);

  // WiFi — network name OK with reservation; password only after arrival confirmed.
  let wifiSection: string;
  if (!prop.wifi_name) {
    wifiSection = `${gt.guestFaqWifiHeader}\n${gt.guestFaqWifiMissing}`;
  } else if (!booking.is_checked_in) {
    wifiSection =
      `${gt.guestFaqWifiHeader}\nNetwork: *${prop.wifi_name}*\n` +
      `Password is shared when you arrive — reply *I’m here* on the day and we’ll send it.`;
  } else if (!prop.wifi_password) {
    if (identity.orgId) {
      const { createHostNotification } = await import('../host-notify');
      void createHostNotification({
        orgId: identity.orgId,
        type: 'guest_issue',
        title: `WiFi password needed — ${propName}`,
        body: `${identity.guestName ?? 'Your guest'} opened the FAQ menu but the WiFi password isn't saved. Please update it in property settings.`,
        propertyId: identity.propertyId,
        referenceId: identity.bookingId,
        referenceType: 'booking',
      });
    }
    wifiSection = `${gt.guestFaqWifiHeader}\n${gt.guestFaqWifiPasswordPending}`;
  } else {
    wifiSection = `${gt.guestFaqWifiHeader}\n${gt.guestFaqWifiDetails(prop.wifi_name, prop.wifi_password)}`;
  }

  // Check-in — entry details only after is_checked_in.
  const checkinTime = formatDateTimeIST(booking.check_in);
  let checkinSection: string;
  if (!booking.is_checked_in) {
    checkinSection =
      `${gt.guestFaqCheckinHeader(checkinTime)}\n` +
      `Entry details are shared when you arrive — reply *I’m here* on the day and we’ll send them here.`;
  } else {
    checkinSection = `${gt.guestFaqCheckinHeader(checkinTime)}`;
    const { isGuestPortalPublic } = await import('@/lib/guest-journey/guest-portal-flag');
    if (isGuestPortalPublic() && booking.guest_access_code) {
      checkinSection += `\n${gt.guestFaqAccessCode(booking.guest_access_code)}`;
    }
    if (prop.access_instructions) {
      checkinSection += `\n🚪 ${String(prop.access_instructions).substring(0, 200)}`;
    }
    if (prop.check_in_instructions) {
      checkinSection += `\nℹ️ ${String(prop.check_in_instructions).substring(0, 200)}`;
    }
  }

  // Checkout
  const checkoutTime = formatDateTimeIST(booking.check_out);
  const checkoutInstructions = prop.check_out_instructions
    ? `\n📋 ${String(prop.check_out_instructions).substring(0, 200)}`
    : '';
  const checkoutSection = `${gt.guestFaqCheckoutHeader(checkoutTime)}${checkoutInstructions}`;

  // Location — gated on proximity to check-in, same rule as the standalone handler
  const hoursToCheckin = (new Date(booking.check_in).getTime() - Date.now()) / 3600000;
  const closeToCheckin = hoursToCheckin <= 36;
  let locationSection: string;
  if (prop.google_map_link && closeToCheckin) {
    locationSection = `${gt.guestFaqLocationHeader}\n${prop.google_map_link}\n${prop.address ?? ''}`;
  } else if (prop.google_map_link) {
    locationSection = `${gt.guestFaqLocationHeader}\n${gt.guestFaqLocationPendingMorning}`;
  } else {
    locationSection = `${gt.guestFaqLocationHeader}\n${gt.guestFaqLocationPendingCloser}`;
  }

  // Check-in checklist — previously only surfaced to pre-booking leads, never
  // to the confirmed guest actually arriving. Items are host-entered free text.
  let checklistSection = '';
  if (Array.isArray(prop.checkin_checklist) && prop.checkin_checklist.length > 0) {
    const items = (prop.checkin_checklist as string[]).map((item) => `✅ ${item}`).join('\n');
    checklistSection = `\n\n${gt.guestFaqChecklistHeader}\n${items}`;
  }

  // House rules — truncated with a portal link if long (only when portal is public).
  // The rules text itself is host-entered free text and left as typed.
  const { isGuestPortalPublic, guestPortalUrl } = await import('@/lib/guest-journey/guest-portal-flag');
  let rulesSection: string;
  if (!prop.house_rules) {
    rulesSection = `${gt.guestFaqRulesHeader}\n${gt.guestFaqRulesMissing}`;
  } else {
    const rules = String(prop.house_rules).trim();
    let body = rules;
    if (rules.length > 250) {
      body = `${rules.slice(0, 250)}…`;
      if (isGuestPortalPublic() && identity.bookingId) {
        body += `\n${gt.guestFaqRulesMoreLink(guestPortalUrl(identity.bookingId))}`;
      } else {
        body += `\nReply *house rules* if you need the full list.`;
      }
    }
    rulesSection = `${gt.guestFaqRulesHeader}\n${body}`;
  }

  // Footer nudges Main menu — the chat handler also re-sends the Flow CTA after this text
  return `${gt.guestFaqTitle(propName)}\n\n${wifiSection}\n\n${checkinSection}\n\n${checkoutSection}\n\n${locationSection}${checklistSection}\n\n${rulesSection}\n\n${gt.guestFaqFooter}`;
}
