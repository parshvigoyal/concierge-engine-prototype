/**
 * Builds the payment balance message — shared by the guest menu Flow
 * (rendered inside the PAYMENTS_RESULT screen) and the chat send that
 * mirrors it once the guest taps "Send to chat".
 *
 * Both figures were reading the wrong columns (found 2026-09-02, from a
 * real host report after approving a stay extension — Qord's own dashboard
 * showed the correct revised numbers, this message did not):
 *  - "Total" read booking.amount directly — the GROSS pre-discount figure,
 *    not the net deal value. See dealValueOf()'s own doc comment: amount
 *    minus discount_amount is bookings.deal_value, a derived cache never to
 *    be read as amount alone.
 *  - "Balance due" read booking.balance_amount directly — a quote-time
 *    column the lock_booking_payment_fields trigger FREEZES the moment the
 *    first payment lands (see hostBalanceDue()'s doc comment). After any
 *    part-payment — or, as in the report, after a stay extension revises
 *    the deal value — that stored figure is stale by design. The live
 *    outstanding balance must be derived from booking_payments.
 */


import { type Identity } from '../identity';
import { formatINR } from '../formatters';
import { getPendingPaymentLink } from '@/lib/payments/guest-payment-link';
import { requireSupabaseAdmin } from '@/lib/shared/supabase/supabase-admin';
import { dealValueOf } from '@/lib/bookings/deal-value';
import { hostBalanceDue } from '@/lib/payments/ota-settlement';

function db() {
  return requireSupabaseAdmin();
}

interface BookingPaymentRow {
  amount: number | null;
  discount_amount: number | null;
  deal_value: number | null;
  advance_amount: number | null;
  balance_amount: number | null;
  balance_paid: boolean | null;
  source: string | null;
  ical_uid: string | null;
  ical_calendar_id: string | null;
  first_seen_via: string | null;
  sources_seen: string[] | null;
}

export async function buildPaymentBalanceMessage(identity: Identity): Promise<string> {
  if (!identity.bookingId) return `Couldn't find your payment details. Please contact your host.`;

  const { data: bookingRaw, error: bookingError } = await db()
    .from('bookings')
    .select(
      'amount, discount_amount, deal_value, advance_amount, balance_amount, balance_paid, ' +
        'source, ical_uid, ical_calendar_id, first_seen_via, sources_seen',
    )
    .eq('id', identity.bookingId)
    .single();

  if (bookingError || !bookingRaw) return `Couldn't find your payment details. Please contact your host.`;
  const booking = bookingRaw as unknown as BookingPaymentRow;

  const { data: paidRows } = await db()
    .from('booking_payments')
    .select('amount, type')
    .eq('booking_id', identity.bookingId)
    .eq('status', 'paid')
    .in('type', ['advance', 'balance', 'full', 'settlement']);
  const collected = (paidRows ?? []).reduce((s, p) => s + (Number(p.amount) || 0), 0);

  const total = dealValueOf(booking);
  const due = hostBalanceDue({ ...booking, collected });

  if (booking.balance_paid || due <= 0) {
    return `✅ *All payments settled!*\n\nTotal: ${formatINR(total)}\nStatus: Fully paid\n\nThank you! 🙏`;
  }

  const pendingLink = await getPendingPaymentLink(db(), identity.bookingId);
  const { isGuestPortalPublic, guestPortalUrl } = await import('@/lib/guest-journey/guest-portal-flag');
  if (pendingLink) {
    return `💳 *Payment Due*\n\nTotal: ${formatINR(total)}\nBalance due: *${formatINR(due)}*\n\nPay here: ${pendingLink}\n\nAny issues? Just reply and I'll help! 🙏`;
  }
  if (isGuestPortalPublic()) {
    const portalPay = `${guestPortalUrl(identity.bookingId)}?tab=payment`;
    return `💳 *Payment Due*\n\nTotal: ${formatINR(total)}\nBalance due: *${formatINR(due)}*\n\nPay here: ${portalPay}\n\nAny issues? Just reply and I'll help! 🙏`;
  }
  return `💳 *Payment Due*\n\nTotal: ${formatINR(total)}\nBalance due: *${formatINR(due)}*\n\nReply here and we'll send a payment link or UPI details.\n\nAny issues? Just reply and I'll help! 🙏`;
}
