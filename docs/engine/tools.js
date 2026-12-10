// Operational tools that run against the sample database.
// Each tool declares required arguments (so the engine can ask clarifying
// questions deterministically) and returns a ToolResult with evidence.
import { addDays, dayDiff, formatDate, fromISODate, startOfDay, toISODate } from './entities.js';
import { formatMoney, formatTime, parseClock } from './text.js';

/** Turn the JSON "database" into an in-memory store with real dates. */
export function createDatabase({ property, topics, knowledge, rooms, bookings }, today = new Date()) {
  const base = startOfDay(today);
  const materialized = bookings.bookings.map((b) => {
    const checkIn = addDays(base, b.check_in_offset);
    return {
      ...b,
      checkIn: toISODate(checkIn),
      checkOut: toISODate(addDays(checkIn, b.nights)),
    };
  });
  return { property, topics, knowledge, rooms, bookings: materialized, today: base };
}

export function findBooking(db, code) {
  if (!code) return null;
  return db.bookings.find((b) => b.code.toUpperCase() === String(code).toUpperCase()) ?? null;
}

/** Number of units of a room type occupied on the night starting `iso`. */
export function occupiedUnits(db, roomId, iso, { excludeCode } = {}) {
  return db.bookings.filter(
    (b) => b.room_id === roomId && b.code !== excludeCode && b.status !== 'cancelled' && b.checkIn <= iso && iso < b.checkOut,
  ).length;
}

function roomById(db, id) {
  return db.rooms.find((r) => r.id === id);
}

function ev(id, content, source = 'live_data') {
  return { id, source, content, reference: 'sample database', confidence: 1, verified: true };
}

/** "at 3" for a late check-out means 3 PM; "at 10" for an early check-in means 10 AM. */
function resolveTime(time, { pmIfBelow }) {
  if (!time) return null;
  let minutes = time.minutes;
  if (!time.explicit && minutes < pmIfBelow * 60) minutes += 12 * 60;
  return minutes;
}

export const TOOLS = {
  check_availability: {
    name: 'check_availability',
    label: 'Check room availability',
    required: ['date'],
    questions: {
      date: 'Sure! Which date would you like to check in? (e.g. "tomorrow", "Friday" or "20 Dec")',
    },
    run(args, db) {
      const nights = Math.max(1, Math.min(30, args.nights ?? (args.endDate ? dayDiff(fromISODate(args.date), fromISODate(args.endDate)) : 1)));
      if (dayDiff(db.today, fromISODate(args.date)) < 0) {
        return { toolName: this.name, status: 'not_allowed', error: 'That date is in the past — please pick today or a future date.' };
      }
      const guests = args.guests ?? null;
      const results = db.rooms.map((room) => {
        let free = room.units;
        for (let i = 0; i < nights; i += 1) {
          const night = toISODate(addDays(fromISODate(args.date), i));
          free = Math.min(free, room.units - occupiedUnits(db, room.id, night));
        }
        const unitsNeeded = guests ? Math.ceil(guests / room.capacity) : 1;
        const fits = guests ? room.capacity >= guests || (room.id === 'r_dorm' && free >= guests) : true;
        const bedsNeeded = room.id === 'r_dorm' && guests ? guests : unitsNeeded;
        return {
          room,
          free,
          fits,
          available: fits && free >= (room.id === 'r_dorm' ? bedsNeeded : 1),
          total: room.price_per_night * nights * (room.id === 'r_dorm' && guests ? guests : 1),
        };
      });
      let available = results.filter((r) => r.available);
      let hintMissed = null;
      if (args.roomHint) {
        const wanted = available.filter((r) => r.room.name.toLowerCase().includes(args.roomHint));
        if (wanted.length) available = wanted;
        else hintMissed = db.rooms.find((r) => r.name.toLowerCase().includes(args.roomHint))?.name ?? null;
      }
      const data = { date: args.date, nights, guests, available, all: results, hintMissed };
      return {
        toolName: this.name,
        status: available.length ? 'success' : 'not_found',
        data,
        evidence: results.map((r) =>
          ev(`avail_${r.room.id}`, `${r.room.name}: ${r.free} of ${r.room.units} free from ${args.date} for ${nights} night(s), ${formatMoney(r.room.price_per_night)}/night, sleeps ${r.room.capacity}.`),
        ),
      };
    },
  },

  booking_lookup: {
    name: 'booking_lookup',
    label: 'Look up booking',
    required: ['bookingCode'],
    questions: {
      bookingCode: 'Happy to check! What is your booking code? It looks like **SV1042** and is in your confirmation message.',
    },
    run(args, db) {
      const b = findBooking(db, args.bookingCode);
      if (!b) return { toolName: this.name, status: 'not_found', error: `I couldn't find booking ${args.bookingCode}.` };
      const room = roomById(db, b.room_id);
      const due = b.total - b.paid;
      return {
        toolName: this.name,
        status: 'success',
        data: { booking: b, room, due },
        evidence: [ev(`booking_${b.code}`, `Booking ${b.code} for ${b.guest_name}: ${room.name}, ${b.guests} guest(s), ${b.checkIn} to ${b.checkOut}, paid ${formatMoney(b.paid)} of ${formatMoney(b.total)}.`)],
      };
    },
  },

  request_early_checkin: {
    name: 'request_early_checkin',
    label: 'Request early check-in',
    required: ['bookingCode', 'time'],
    needsConfirmation: true,
    questions: {
      bookingCode: 'I can check that for you. What is your booking code? (e.g. **SV1042**)',
      time: 'What time would you like to check in? Early check-in is possible from 10:00 AM.',
    },
    run(args, db) {
      const f = db.property.facts;
      const b = findBooking(db, args.bookingCode);
      if (!b) return { toolName: this.name, status: 'not_found', error: `I couldn't find booking ${args.bookingCode}. Could you double-check the code?` };
      const room = roomById(db, b.room_id);
      const arrivalDiff = dayDiff(db.today, fromISODate(b.checkIn));
      if (arrivalDiff < 0 || b.status === 'checked_in') {
        return { toolName: this.name, status: 'not_allowed', data: { booking: b }, error: `Booking ${b.code} is already checked in, so early check-in doesn't apply.` };
      }
      const minutes = resolveTime(args.time, { pmIfBelow: 7 });
      const standard = parseClock(f.check_in_time);
      const earliest = parseClock(f.early_checkin_earliest);
      const freeFrom = parseClock(f.early_checkin_free_from);
      const base = { booking: b, room, minutes };
      if (minutes >= standard) {
        return { toolName: this.name, status: 'success', data: { ...base, noRequestNeeded: true }, evidence: [ev('fact_checkin', `Standard check-in is ${formatTime(standard)}.`, 'property_fact')] };
      }
      if (minutes < earliest) {
        return {
          toolName: this.name,
          status: 'not_allowed',
          data: { ...base, earliest },
          error: `The earliest possible check-in is ${formatTime(earliest)}. You're welcome to arrive earlier, leave your luggage at reception and have breakfast at the Dining Hall.`,
        };
      }
      const nightBefore = toISODate(addDays(fromISODate(b.checkIn), -1));
      const busy = occupiedUnits(db, b.room_id, nightBefore, { excludeCode: b.code });
      if (busy >= room.units) {
        return {
          toolName: this.name,
          status: 'not_allowed',
          data: { ...base, reason: 'occupied' },
          error: `Every ${room.name} is occupied the night before your arrival, so I can't guarantee early check-in. Your room will be ready at ${formatTime(standard)} — you can leave your bags at reception and use the campus until then.`,
        };
      }
      const fee = minutes < freeFrom ? f.early_checkin_fee : 0;
      return {
        toolName: this.name,
        status: args.confirmed ? 'success' : 'needs_confirmation',
        data: { ...base, fee, date: b.checkIn },
        evidence: [
          ev(`early_${b.code}`, `${room.name} has a free unit the night before ${b.checkIn}. Early check-in at ${formatTime(minutes)} ${fee ? `costs ${formatMoney(fee)}` : 'is free'} (free from ${formatTime(freeFrom)}).`),
        ],
        summary: `Early check-in at **${formatTime(minutes)}** on ${formatDate(b.checkIn, db.today)} for booking **${b.code}** (${room.name}) — ${fee ? `fee ${formatMoney(fee)}, payable at reception` : 'no extra charge'}.`,
      };
    },
  },

  request_late_checkout: {
    name: 'request_late_checkout',
    label: 'Request late check-out',
    required: ['bookingCode', 'time'],
    needsConfirmation: true,
    questions: {
      bookingCode: 'Sure — what is your booking code? (e.g. **SV1042**)',
      time: 'Until what time would you like to stay? Late check-out is possible until 4:00 PM.',
    },
    run(args, db) {
      const f = db.property.facts;
      const b = findBooking(db, args.bookingCode);
      if (!b) return { toolName: this.name, status: 'not_found', error: `I couldn't find booking ${args.bookingCode}. Could you double-check the code?` };
      const room = roomById(db, b.room_id);
      if (dayDiff(db.today, fromISODate(b.checkOut)) < 0) {
        return { toolName: this.name, status: 'not_allowed', data: { booking: b }, error: `Booking ${b.code} has already checked out.` };
      }
      const minutes = resolveTime(args.time, { pmIfBelow: 10 });
      const standard = parseClock(f.check_out_time);
      const latest = parseClock(f.late_checkout_latest);
      const freeUntil = parseClock(f.late_checkout_free_until);
      const base = { booking: b, room, minutes };
      if (minutes <= standard) {
        return { toolName: this.name, status: 'success', data: { ...base, noRequestNeeded: true }, evidence: [ev('fact_checkout', `Standard check-out is ${formatTime(standard)}.`, 'property_fact')] };
      }
      if (minutes > latest) {
        return {
          toolName: this.name,
          status: 'not_allowed',
          data: { ...base, latest },
          error: `The latest possible check-out is ${formatTime(latest)}. If you need longer, I can check whether an extra night is available — just ask me about availability for that night.`,
        };
      }
      const busy = occupiedUnits(db, b.room_id, b.checkOut, { excludeCode: b.code });
      const highDemand = busy >= room.units;
      if (highDemand && minutes > freeUntil) {
        return {
          toolName: this.name,
          status: 'not_allowed',
          data: { ...base, reason: 'arrivals', suggest: freeUntil },
          error: `Every ${room.name} has guests arriving on your check-out day, so the latest I can offer is ${formatTime(freeUntil)} (free of charge). Would you like that instead? Reply "late checkout at 12pm".`,
        };
      }
      const fee = minutes > freeUntil ? f.late_checkout_fee : 0;
      return {
        toolName: this.name,
        status: args.confirmed ? 'success' : 'needs_confirmation',
        data: { ...base, fee, date: b.checkOut },
        evidence: [
          ev(`late_${b.code}`, `${room.name} can be held until ${formatTime(minutes)} on ${b.checkOut}; ${fee ? `fee ${formatMoney(fee)}` : 'free'} (free until ${formatTime(freeUntil)}).`),
        ],
        summary: `Late check-out until **${formatTime(minutes)}** on ${formatDate(b.checkOut, db.today)} for booking **${b.code}** (${room.name}) — ${fee ? `fee ${formatMoney(fee)}, payable at reception` : 'no extra charge'}.`,
      };
    },
  },
};

export const INTENT_TO_TOOL = {
  availability: 'check_availability',
  booking: 'booking_lookup',
  early_checkin: 'request_early_checkin',
  late_checkout: 'request_late_checkout',
};

/** Work out which required arguments are still missing for a goal. */
export function planArguments(goal, toolName, session) {
  const tool = TOOLS[toolName];
  const e = goal.entities ?? {};
  const args = {
    date: e.date,
    endDate: e.endDate,
    nights: e.nights,
    guests: e.guests,
    roomHint: e.roomHint,
    time: e.time,
    bookingCode: e.bookingCode ?? session.bookingCode,
    confirmed: goal.confirmed === true,
  };
  const missing = tool.required.filter((k) => args[k] == null);
  return { args, missing, question: missing.length ? tool.questions[missing[0]] : null };
}
