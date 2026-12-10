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

// ── Typo tolerance ──────────────────────────────────────────────
// Common words we never "correct", so ordinary English stays untouched.
const COMMON = new Set(
  ('want need would like could should bring take come going goes went make made doing done good great nice fine best ' +
    'room rooms night nights today tomorrow morning evening afternoon time times where when what which there their they ' +
    'this that with have from into near after before late early long much many more most less some every also just only ' +
    'thanks thank please yes yeah okay sure book booking stay staying guest guests people person family friend wife husband ' +
    'mother father son daughter child children kids work open close closed free paid price cost about around hello still ' +
    'again other another first last next week weekend month year days hour hours minute minutes help know tell show find ' +
    'check checkin checkout arrive arriving leave leaving visit visiting place places thing things allowed allow available')
    .split(/\s+/),
);

// Hinglish and common shorthand mapped to the words the knowledge base uses.
export const PHRASE_MAP = [
  [/\bkhana\b/g, 'food'],
  [/\bnashta\b/g, 'breakfast'],
  [/\bchai\b/g, 'tea'],
  [/\bpaani\b/g, 'water'],
  [/\bkamra\b/g, 'room'],
  [/\bkitne baje\b/g, 'what time'],
  [/\bkab\b/g, 'when'],
  [/\bkahan\b|\bkidhar\b/g, 'where'],
  [/\bkitna\b|\bkitne\b/g, 'how much'],
  [/\bdawai\b|\bdawa\b/g, 'medicine'],
  [/\bwify\b|\bwi fi\b/g, 'wifi'],
  [/\bpls\b|\bplz\b/g, 'please'],
  [/\bu\b/g, 'you'],
  [/\bur\b/g, 'your'],
  [/\bchk ?in\b/g, 'check in'],
  [/\bchk ?out\b/g, 'check out'],
];

export function applyPhraseMap(text) {
  let t = text;
  for (const [rx, rep] of PHRASE_MAP) t = t.replace(rx, rep);
  return t;
}

function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Build a corrector from the words the bot actually knows.
 * "brekfast" → "breakfast", "swiming" → "swimming", "medtation" → "meditation".
 */
export function createCorrector(words, protect = () => false) {
  const vocab = new Set();
  for (const w of words) if (w.length >= 4) vocab.add(w);
  // Earlier words (the curated keyword list) win ties.
  const rank = new Map([...vocab].map((w, i) => [w, i]));
  const byLength = new Map();
  for (const w of vocab) {
    if (!byLength.has(w.length)) byLength.set(w.length, []);
    byLength.get(w.length).push(w);
  }
  const cache = new Map();
  const fix = (word) => {
    if (word.length < 4 || vocab.has(word) || COMMON.has(word) || STOPWORDS.has(word) || /\d/.test(word) || protect(word)) return word;
    if (cache.has(word)) return cache.get(word);
    const max = word.length >= 7 ? 2 : 1;
    let best = word;
    let bestD = max + 1;
    for (let len = word.length - max; len <= word.length + max; len += 1) {
      for (const cand of byLength.get(len) ?? []) {
        const d = editDistance(word, cand, max);
        if (d < bestD || (d === bestD && rank.get(cand) < (rank.get(best) ?? Infinity))) {
          bestD = d;
          best = cand;
        }
      }
    }
    const out = bestD <= max ? best : word;
    cache.set(word, out);
    return out;
  };
  return (text) => text.replace(/[a-z]+/g, (w) => fix(w));
}
