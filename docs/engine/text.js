// Text helpers shared by understanding + retrieval. Pure functions, no I/O.

const STOPWORDS = new Set(
  ('a an the is are was were be been am i me my mine we our you your it its this that these those ' +
    'there here of to in on at for from by with and or but if so as do does did can could would should ' +
    'will shall may might must have has had what which who whom whose when where why how any some ' +
    'please tell know about give get want need like also just there\'s it\'s im i\'m ok okay hi hello hey ' +
    'kindly pls plz thanks thank u ur r much many')
    .split(/\s+/),
);

// Small synonym map used for query expansion in BM25.
const SYNONYMS = {
  timing: ['time', 'open', 'hours'],
  timings: ['time', 'open', 'hours'],
  time: ['hours', 'open'],
  open: ['hours', 'time'],
  close: ['hours', 'time'],
  closing: ['hours', 'time'],
  price: ['cost', 'fee', '₹'],
  cost: ['price', 'fee'],
  charge: ['fee', 'cost'],
  fee: ['cost', 'price'],
  eat: ['food', 'meal', 'dining'],
  hungry: ['food', 'meal', 'dining', 'café'],
  coffee: ['café', 'cafe'],
  wifi: ['wi', 'fi', 'password', 'network'],
  internet: ['wi', 'fi', 'network'],
  massage: ['abhyanga', 'treatment', 'wellness'],
  spa: ['wellness', 'treatment', 'massage'],
  doctor: ['clinic', 'medical'],
  medicine: ['clinic', 'medicines', 'store'],
  cash: ['atm'],
  money: ['atm', 'cash'],
  cab: ['taxi', 'uber', 'ola'],
  taxi: ['cab', 'uber'],
  pickup: ['airport', 'pickup'],
  swim: ['pool', 'swimming'],
  swimming: ['pool'],
  book: ['books', 'library'],
  walk: ['walking', 'path', 'garden'],
  free: ['free', 'charge'],
  kids: ['children', 'family'],
  towel: ['towels'],
};

export function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function stem(word) {
  if (word.length <= 3) return word;
  if (word.length === 4) return /[^s]s$/.test(word) ? word.slice(0, -1) : word;
  return word
    .replace(/(ings|ing)$/, '')
    .replace(/(ies)$/, 'y')
    .replace(/(es|s)$/, '')
    .replace(/(ed)$/, '');
}

export function tokenize(text, { keepStopwords = false } = {}) {
  const words = normalize(text).match(/[a-z0-9₹]+/g) ?? [];
  const out = [];
  for (const w of words) {
    if (!keepStopwords && STOPWORDS.has(w)) continue;
    out.push(stem(w));
  }
  return out;
}

export function expandQuery(tokens) {
  const out = [...tokens];
  for (const t of tokens) {
    const syn = SYNONYMS[t];
    if (syn) for (const s of syn) out.push(stem(s));
  }
  return out;
}

export function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Format "14:00" or minutes → "2:00 PM". */
export function formatTime(value) {
  let minutes = typeof value === 'number' ? value : parseClock(value);
  if (minutes == null) return String(value);
  const h24 = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** "14:00" → 840 */
export function parseClock(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? ''));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function formatMoney(amount, currency = 'INR') {
  if (currency === 'INR') return `₹${Number(amount).toLocaleString('en-IN')}`;
  return `${currency} ${amount}`;
}
