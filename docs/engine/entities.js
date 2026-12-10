// Deterministic entity extraction: dates, times, guest counts, nights, booking codes.
import { normalize } from './text.js';

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  a: 1, an: 1, single: 1, couple: 2,
};
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
export function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return startOfDay(x);
}
export function toISODate(d) {
  const x = startOfDay(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
export function fromISODate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function dayDiff(a, b) {
  return Math.round((startOfDay(b) - startOfDay(a)) / 86400000);
}
export function formatDate(iso, today = new Date()) {
  const d = fromISODate(iso);
  const diff = dayDiff(today, d);
  const label = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  if (diff === 0) return `today (${label})`;
  if (diff === 1) return `tomorrow (${label})`;
  return label;
}

function toNumber(word) {
  if (/^\d+$/.test(word)) return Number(word);
  return NUMBER_WORDS[word] ?? null;
}

/** Extract every date mentioned, in order of appearance. */
export function extractDates(text, today = new Date()) {
  const t = normalize(text);
  const base = startOfDay(today);
  const found = [];
  const push = (index, date) => found.push({ index, date: toISODate(date) });

  for (const m of t.matchAll(/\bday after tomorrow\b/g)) push(m.index, addDays(base, 2));
  for (const m of t.matchAll(/\b(today|tonight|now)\b/g)) push(m.index, base);
  for (const m of t.matchAll(/(?<!after )\btomorrow\b|\btmrw?\b|\bkal\b/g)) push(m.index, addDays(base, 1));
  for (const m of t.matchAll(/\b(next |this |on |coming )?(sun|mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?)(day)?\b/g)) {
    const key = m[2].slice(0, 3);
    const idx = WEEKDAYS.findIndex((w) => w.startsWith(key));
    if (idx < 0) continue;
    let delta = (idx - base.getDay() + 7) % 7;
    if (m[1]?.trim() === 'next' && delta === 0) delta = 7;
    push(m.index, addDays(base, delta));
  }
  // "12 dec", "12th december"
  for (const m of t.matchAll(/\b(\d{1,2})(st|nd|rd|th)?\s*(of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/g)) {
    push(m.index, resolveDayMonth(Number(m[1]), MONTHS.indexOf(m[4]), base));
  }
  // "dec 12", "december 12th"
  for (const m of t.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(st|nd|rd|th)?\b/g)) {
    push(m.index, resolveDayMonth(Number(m[2]), MONTHS.indexOf(m[1]), base));
  }
  // "12/12" or "12-12" (day/month, Indian format)
  for (const m of t.matchAll(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/g)) {
    const day = Number(m[1]);
    const month = Number(m[2]) - 1;
    if (month < 0 || month > 11 || day < 1 || day > 31) continue;
    push(m.index, resolveDayMonth(day, month, base));
  }
  // "in 3 days"
  for (const m of t.matchAll(/\bin (\d+|one|two|three|four|five|six|seven) days?\b/g)) {
    push(m.index, addDays(base, toNumber(m[1])));
  }

  found.sort((a, b) => a.index - b.index);
  const seen = new Set();
  return found.filter((f) => (seen.has(f.date) ? false : seen.add(f.date))).map((f) => f.date);
}

function resolveDayMonth(day, month, base) {
  let d = new Date(base.getFullYear(), month, day);
  if (dayDiff(base, d) < -1) d = new Date(base.getFullYear() + 1, month, day);
  return d;
}

/**
 * Extract a clock time. Returns minutes since midnight plus whether the
 * meridiem was explicit, so tools can disambiguate "at 3" sensibly.
 */
export function extractTime(text) {
  const t = normalize(text);
  if (/\bnoon\b|\bmidday\b/.test(t)) return { minutes: 12 * 60, explicit: true };
  let m = /\b(\d{1,2})(?::|\.)?(\d{2})?\s*(am|pm|a\.m\.|p\.m\.)\b/.exec(t);
  if (m) {
    let h = Number(m[1]) % 12;
    if (m[3].startsWith('p')) h += 12;
    return { minutes: h * 60 + Number(m[2] ?? 0), explicit: true };
  }
  m = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(t);
  if (m) return { minutes: Number(m[1]) * 60 + Number(m[2]), explicit: Number(m[1]) >= 13 || Number(m[1]) === 0 };
  m = /\b(?:at|by|till|until|around|about|before|after|check.?out|checkout|check.?in|checkin)\s+(\d{1,2})(?:\s*(?:o'?clock|baje))?\b(?!\s*(?:days?|nights?|people|guests|persons|adults|st|nd|rd|th|\/|-))/.exec(t);
  if (m && Number(m[1]) <= 12) return { minutes: Number(m[1]) * 60, explicit: false };
  return null;
}

export function extractGuests(text) {
  const t = normalize(text);
  let m = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*(people|persons?|guests?|adults?|pax|of us|members)\b/.exec(t);
  if (m) return toNumber(m[1]);
  m = /\bfor\s+(\d+|one|two|three|four|five|six)\b(?!\s*(nights?|days?|am|pm|:))/.exec(t);
  if (m) return toNumber(m[1]);
  if (/\b(just me|only me|myself|solo|alone)\b/.test(t)) return 1;
  if (/\b(couple|my (wife|husband|partner))\b/.test(t)) return 2;
  return null;
}

export function extractNights(text) {
  const t = normalize(text);
  const m = /\b(\d+|one|two|three|four|five|six|seven|a)\s*(nights?|days?)\b/.exec(t);
  if (m && !/\bin\s+$/.test(t.slice(0, m.index))) return toNumber(m[1]);
  if (/\b(a|one) week\b/.test(t)) return 7;
  if (/\bweekend\b/.test(t)) return 2;
  return null;
}

export function extractBookingCode(text) {
  const m = /\bsv[\s-]?(\d{4})\b/i.exec(String(text));
  if (m) return `SV${m[1]}`;
  const bare = /^\s*#?(\d{4})\s*$/.exec(String(text));
  return bare ? `SV${bare[1]}` : null;
}

export function extractEntities(text, today = new Date()) {
  const entities = {};
  const dates = extractDates(text, today);
  if (dates.length) {
    entities.date = dates[0];
    if (dates.length > 1) entities.endDate = dates[1];
  }
  const time = extractTime(text);
  if (time) entities.time = time;
  const guests = extractGuests(text);
  if (guests) entities.guests = guests;
  const nights = extractNights(text);
  if (nights) entities.nights = nights;
  const code = extractBookingCode(text);
  if (code) entities.bookingCode = code;
  return entities;
}
