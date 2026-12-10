// UI for the concierge demo. Loads the JSON "database", runs the engine
// locally, and renders chat + the step-by-step trace.
import { ConciergeEngine, createSession } from './engine/concierge-engine.js';
import { formatDate } from './engine/entities.js';
import { formatMoney } from './engine/text.js';

const STORE_KEY = 'concierge-demo-v1';
const $ = (sel) => document.querySelector(sel);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const els = {
  messages: $('#messages'),
  form: $('#composer'),
  input: $('#input'),
  menuBtn: $('#menuBtn'),
  menuSheet: $('#menuSheet'),
  menuBody: $('#menuBody'),
  dbSheet: $('#dbSheet'),
  dbTabs: $('#dbTabs'),
  dbBody: $('#dbBody'),
  trace: $('#trace'),
  traceMs: $('#traceMs'),
  steps: $('#steps'),
  tryList: $('#tryList'),
};

const TRY = [
  'When is the pool open?',
  "What's the Wi-Fi password, and is breakfast free?",
  'SV1042 late check-out at 3pm',
  'Any rooms for 2 people this Saturday for 2 nights?',
  'Where is the meditation hall?',
  'swiming pool tmings?',
  'Are kids allowed?',
];

let engine;
let session;
let busy = false;

/* ── Storage (per browser, best-effort) ─────────────── */
function loadSession() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    // Bookings are relative to today, so yesterday's chat would be confusing.
    if (saved.day !== new Date().toDateString()) return null;
    return saved;
  } catch {
    return null;
  }
}
function saveSession(log) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ day: new Date().toDateString(), session, log }));
  } catch {
    /* storage unavailable — the chat still works for this visit */
  }
}

/* ── Markdown-lite renderer (escapes first, then formats) ─── */
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function renderText(text) {
  return text
    .split('\n')
    .map((line) => {
      let html = escapeHtml(line)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>')
        .replace(/(^|\s)_(?!\s)(.+?)_(?=\s|$|[.,!?])/g, '$1<em class="note">$2</em>')
        .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
      if (line.startsWith('• ')) return `<span class="li"><i class="b" aria-hidden="true">•</i>${html.slice(2)}</span>`;
      return html;
    })
    .join('<br>')
    .replace(/<br>(<span class="li">)/g, '$1')
    .replace(/(<\/span>)<br>/g, '$1');
}

/* ── Rendering ──────────────────────────────────────── */
const log = []; // [{role, text, answer?}] for restoring the chat

function timeLabel(d = new Date()) {
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

function scrollDown() {
  els.messages.scrollTop = els.messages.scrollHeight;
}

function addGuest(text) {
  const wrap = document.createElement('div');
  wrap.className = 'msg me';
  wrap.innerHTML = `<div class="bubble">${escapeHtml(text)}</div><span class="time">${timeLabel()}</span>`;
  els.messages.append(wrap);
  scrollDown();
}

function topicGrid() {
  const frag = document.createElement('div');
  for (const section of engine.menuSections()) {
    const sec = document.createElement('div');
    sec.className = 'topic-section';
    sec.innerHTML = `<h3>${escapeHtml(section.title)}</h3>`;
    const grid = document.createElement('div');
    grid.className = 'topic-grid';
    for (const t of section.topics) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'topic';
      b.innerHTML = `<b>${escapeHtml(t.list_title)}</b><small>${escapeHtml(t.list_description ?? '')}</small>`;
      b.addEventListener('click', () => {
        if (els.menuSheet.open) els.menuSheet.close();
        send(`FAQ:${t.topic_key}`, t.list_title);
      });
      grid.append(b);
    }
    sec.append(grid);
    frag.append(sec);
  }
  return frag;
}

function renderCards(cards) {
  const row = document.createElement('div');
  row.className = 'cards';
  for (const c of cards) {
    const card = document.createElement('div');
    card.className = `card ${c.type}`;
    let html = `<h4><span>${escapeHtml(c.title)}</span>${c.badge ? `<span class="badge">${escapeHtml(c.badge)}</span>` : ''}</h4>`;
    if (c.subtitle) html += `<div class="sub">${escapeHtml(c.subtitle)}</div>`;
    if (c.features) html += `<ul>${c.features.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>`;
    if (c.rows) html += `<dl>${c.rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>`;
    if (c.footer) html += `<div class="foot">${escapeHtml(c.footer)}</div>`;
    card.innerHTML = html;
    row.append(card);
  }
  return row;
}

function addBot(answer, { live = true } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'msg bot';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = renderText(answer.text);
  wrap.append(bubble);

  if (answer.cards?.length) wrap.append(renderCards(answer.cards));
  if (answer.showMenu) {
    const box = document.createElement('div');
    box.className = 'topics-wrap';
    box.append(topicGrid());
    wrap.append(box);
  }
  if (answer.buttons?.length) {
    const replies = document.createElement('div');
    replies.className = 'replies';
    if (answer.buttons.some((b) => b.id === 'yes')) replies.dataset.confirm = '1';
    for (const b of answer.buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `reply${b.id === 'yes' ? ' primary' : ''}`;
      btn.textContent = b.label;
      btn.disabled = !live;
      btn.addEventListener('click', () => {
        if (b.id === 'MENU:main') return openMenu();
        send(b.id, b.label);
      });
      replies.append(btn);
    }
    wrap.append(replies);
  }
  const t = document.createElement('span');
  t.className = 'time';
  t.textContent = timeLabel();
  wrap.append(t);
  els.messages.append(wrap);
  scrollDown();
}

function disableOldReplies() {
  for (const b of els.messages.querySelectorAll('.replies[data-confirm] .reply')) b.disabled = true;
}

function showTyping() {
  const el = document.createElement('div');
  el.className = 'msg bot';
  el.innerHTML = '<div class="bubble typing" aria-label="Concierge is typing"><i></i><i></i><i></i></div>';
  els.messages.append(el);
  scrollDown();
  return el;
}

/* ── Trace ──────────────────────────────────────────── */
function chip(text, cls = '') {
  return `<span class="chip ${cls}">${escapeHtml(String(text))}</span>`;
}

const TOOL_LABEL = {
  check_availability: 'Room availability',
  booking_lookup: 'Booking lookup',
  request_early_checkin: 'Early check-in rules',
  request_late_checkout: 'Late check-out rules',
};

const INTENT_LABEL = {
  topic: 'Topic question',
  question: 'Open question',
  availability: 'Check availability',
  booking: 'Look up booking',
  early_checkin: 'Early check-in',
  late_checkout: 'Late check-out',
  rooms: 'Room types',
  safety: 'Safety',
  problem: 'Problem report',
  human: 'Talk to host',
};

function describeEntities(e) {
  const out = [];
  if (e.bookingCode) out.push(`code ${e.bookingCode}`);
  if (e.date) out.push(formatDate(e.date));
  if (e.endDate) out.push(`to ${formatDate(e.endDate)}`);
  if (e.nights) out.push(`${e.nights} night${e.nights > 1 ? 's' : ''}`);
  if (e.guests) out.push(`${e.guests} guest${e.guests > 1 ? 's' : ''}`);
  if (e.time) {
    const h = Math.floor(e.time.minutes / 60);
    out.push(`${h}:${String(e.time.minutes % 60).padStart(2, '0')}${e.time.explicit ? '' : ' (am/pm unclear)'}`);
  }
  return out;
}

function renderTrace(trace) {
  const u = trace.understanding;
  const steps = {};
  for (const li of els.steps.children) steps[li.dataset.step] = li;
  const set = (key, html, state) => {
    const li = steps[key];
    li.querySelector('.step-body').innerHTML = html;
    li.classList.remove('lit', 'skip', 'warn');
    li.dataset.state = state;
  };

  // 1 Understand
  const ents = describeEntities(u.entities);
  const goalChips = u.goals.map((g) => chip(INTENT_LABEL[g.intent] ?? g.intent, 'k') + (g.topic ? chip(g.topic) : '')).join('');
  const extras = [
    ...u.social.map((s) => chip(s)),
    ...(u.confirmation ? [chip(`said ${u.confirmation}`)] : []),
    ...(u.entityOnly ? [chip('answered a question')] : []),
  ].join('');
  const readAs = u.corrected ? `<p style="margin:0 0 6px">Read as: <em>${escapeHtml(u.corrected)}</em></p>` : '';
  set(
    'understand',
    `${readAs}<div class="chips">${goalChips}${extras}${ents.map((e) => chip(e)).join('')}</div>` +
      (u.goals.length > 1 ? `<p style="margin:6px 0 0">Split into ${u.goals.length} separate requests.</p>` : ''),
    u.goals.length || u.social.length || u.confirmation || u.entityOnly ? 'lit' : 'skip',
  );

  // 2 Plan
  const planned = trace.taskGraph;
  set(
    'plan',
    planned.length
      ? `<div class="chips">${planned
          .map((g) => chip(`${INTENT_LABEL[g.intent] ?? g.intent}: ${g.status.replace('_', ' ')}`, g.status === 'resolved' ? 'ok' : g.status === 'failed' ? 'bad' : ''))
          .join('')}</div>${planned.some((g) => g.missing?.length && g.status === 'clarifying') ? `<p style="margin:6px 0 0">Needs: ${planned.flatMap((g) => g.missing ?? []).join(', ')}</p>` : ''}`
      : 'Nothing to plan for this message.',
    planned.length ? 'lit' : 'skip',
  );

  // 3 Tools
  set(
    'tools',
    trace.toolCalls.length
      ? trace.toolCalls
          .map(
            (t) =>
              `<div class="chips">${chip(TOOL_LABEL[t.tool] ?? t.tool, 'k')}${chip(t.status.replace(/_/g, ' '), t.status === 'success' ? 'ok' : /not_|failed/.test(t.status) ? 'bad' : '')}${Object.entries(t.args ?? {})
                .filter(([k]) => k !== 'confirmed')
                .map(([k, v]) => chip(`${k}: ${v}`))
                .join('')}</div>`,
          )
          .join('')
      : 'No booking data needed.',
    trace.toolCalls.length ? 'lit' : 'skip',
  );

  // 4 Evidence
  const kn = trace.evidence.filter((e) => e.source === 'property_knowledge');
  set(
    'evidence',
    kn.length
      ? kn
          .map((e) => `<div class="ev">${escapeHtml(e.content.length > 120 ? `${e.content.slice(0, 118)}…` : e.content)}<small>${escapeHtml(e.category)} note, match score ${e.score}</small></div>`)
          .join('')
      : trace.evidence.length
        ? `${trace.evidence.length} ${trace.evidence.length === 1 ? 'fact' : 'facts'} from the booking data.`
        : 'No notes used.',
    trace.evidence.length ? 'lit' : 'skip',
  );

  // 5 Verify
  const v = trace.verification;
  set(
    'verify',
    v.passed
      ? `<div class="chips">${chip('All facts traced to data', 'ok')}</div>`
      : `<div class="chips">${chip('Check failed', 'bad')}</div><p style="margin:6px 0 0">${escapeHtml(v.issues.join(' '))}</p>`,
    v.passed ? 'lit' : 'warn',
  );

  els.traceMs.textContent = `${trace.ms < 1 ? '<1' : Math.round(trace.ms)} ms`;

  // One orchestrated moment: the steps light up in order.
  const order = ['understand', 'plan', 'tools', 'evidence', 'verify'];
  order.forEach((key, i) => {
    const li = steps[key];
    const apply = () => li.classList.add(li.dataset.state);
    if (reduceMotion) apply();
    else setTimeout(apply, 90 * i);
  });
}

/* ── Sending ────────────────────────────────────────── */
async function send(message, displayText = message) {
  const text = String(message).trim();
  if (!text || busy) return;
  busy = true;
  disableOldReplies();
  addGuest(displayText);
  log.push({ role: 'guest', text: displayText });

  const result = engine.handle(text, session);
  session = result.session;

  const typing = showTyping();
  const delay = reduceMotion ? 0 : Math.min(900, 280 + result.answer.text.length * 1.5);
  await new Promise((r) => setTimeout(r, delay));
  typing.remove();
  addBot(result.answer);
  log.push({ role: 'bot', answer: result.answer });
  renderTrace(result.trace);
  saveSession(log.slice(-60));
  busy = false;
}

/* ── Menus & dialogs ────────────────────────────────── */
function openMenu() {
  const more = document.createElement('div');
  more.className = 'intro-foot';
  const dbLink = document.createElement('button');
  dbLink.type = 'button';
  dbLink.className = 'link-btn';
  dbLink.textContent = 'Browse the sample data';
  dbLink.addEventListener('click', () => {
    els.menuSheet.close();
    openDb();
  });
  more.append(dbLink);
  els.menuBody.replaceChildren(topicGrid(), more);
  els.menuSheet.showModal();
}

for (const d of [els.menuSheet, els.dbSheet]) {
  d.addEventListener('click', (e) => {
    if (e.target === d || e.target.closest('[data-close]')) d.close();
  });
}

function table(headers, rows) {
  if (!rows.length) return '<p class="empty">Nothing here yet.</p>';
  return `<table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => (typeof c === 'object' && c?.html ? `<td class="${c.cls ?? ''}">${c.html}</td>` : `<td>${escapeHtml(String(c))}</td>`)).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

const DB_TABS = {
  Bookings: () =>
    table(
      ['Code', 'Guest', 'Room', 'Stay', 'Guests', 'Paid', ''],
      engine.db.bookings.map((b) => [
        { html: escapeHtml(b.code), cls: 'code' },
        b.guest_name,
        engine.db.rooms.find((r) => r.id === b.room_id).name,
        `${formatDate(b.checkIn)} → ${formatDate(b.checkOut)}`,
        b.guests,
        `${formatMoney(b.paid)} / ${formatMoney(b.total)}`,
        { html: `<button type="button" data-code="${escapeHtml(b.code)}">Ask</button>` },
      ]),
    ),
  Rooms: () =>
    table(
      ['Room', 'Sleeps', 'Units', 'Per night', 'Features'],
      engine.db.rooms.map((r) => [r.name, r.capacity, r.units, formatMoney(r.price_per_night), r.features.join(', ')]),
    ),
  Knowledge: () => table(['Topic', 'Note'], engine.db.knowledge.map((k) => [k.category, k.content])),
  Topics: () => table(['Topic', 'Menu label', 'Matches words like'], engine.topics.map((t) => [t.topic_key, t.list_title, t.regex_patterns.slice(0, 6).join(', ')])),
  'Host inbox': () =>
    table(
      ['When', 'Request', 'Booking', 'Details'],
      [
        ...session.requests.map((r) => [timeLabel(new Date(r.at)), r.tool === 'request_late_checkout' ? 'Late check-out' : 'Early check-in', r.booking, `${r.time}, ${formatDate(r.date)}${r.fee ? `, fee ${formatMoney(r.fee)}` : ''}`]),
        ...session.handoffs.map((h) => [timeLabel(new Date(h.at)), h.type === 'problem' ? 'Problem report' : 'Asked for host', '—', h.request]),
        ...session.unanswered.map((q) => [timeLabel(new Date(q.at)), 'Question for host', '—', q.question]),
      ],
    ),
};

function showDbTab(name) {
  for (const t of els.dbTabs.children) t.setAttribute('aria-selected', String(t.dataset.tab === name));
  els.dbBody.innerHTML = DB_TABS[name]();
}

function openDb() {
  if (!els.dbTabs.children.length) {
    for (const name of Object.keys(DB_TABS)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab';
      b.role = 'tab';
      b.dataset.tab = name;
      b.textContent = name;
      b.addEventListener('click', () => showDbTab(name));
      els.dbTabs.append(b);
    }
  }
  showDbTab('Bookings');
  els.dbSheet.showModal();
}
els.dbBody.addEventListener('click', (e) => {
  const code = e.target.closest('button[data-code]')?.dataset.code;
  if (!code) return;
  els.dbSheet.close();
  send(`${code} my booking`);
});

/* ── Boot ───────────────────────────────────────────── */
async function loadData() {
  const names = ['property', 'topics', 'knowledge', 'rooms', 'bookings'];
  const files = await Promise.all(
    names.map((n) =>
      fetch(`data/${n}.json`).then((r) => {
        if (!r.ok) throw new Error(`Couldn't load data/${n}.json (${r.status})`);
        return r.json();
      }),
    ),
  );
  return Object.fromEntries(names.map((n, i) => [n, files[i]]));
}

function greet() {
  els.messages.innerHTML = `<div class="day">Today</div>`;
  addBot(engine.welcome());
}

function reset() {
  session = createSession();
  log.length = 0;
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    /* ignore */
  }
  greet();
  for (const li of els.steps.children) li.classList.remove('lit', 'skip', 'warn');
  els.traceMs.textContent = '';
  els.input.focus();
}

async function boot() {
  try {
    engine = new ConciergeEngine(await loadData());
  } catch (err) {
    els.messages.innerHTML = `<div class="msg bot"><div class="bubble">The sample data didn't load: ${escapeHtml(err.message)}. If you opened this file directly, serve the <code>docs</code> folder instead (for example <code>npx serve docs</code>).</div></div>`;
    return;
  }

  const saved = loadSession();
  session = saved?.session ?? createSession();
  greet();
  if (saved?.log?.length) {
    for (const item of saved.log) {
      if (item.role === 'guest') addGuest(item.text);
      else addBot(item.answer, { live: false });
      log.push(item);
    }
  }

  for (const q of TRY) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = q;
    b.addEventListener('click', () => send(q));
    els.tryList.append(b);
  }

  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = els.input.value;
    els.input.value = '';
    send(v);
  });
  els.menuBtn.addEventListener('click', openMenu);
  $('#openDb').addEventListener('click', openDb);
  $('#resetBtn').addEventListener('click', reset);

  const toggle = $('#traceToggle');
  const setTrace = (open) => {
    els.trace.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', () => setTrace(!els.trace.classList.contains('open')));
  $('#traceClose').addEventListener('click', () => setTrace(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setTrace(false);
  });
}

boot();

// Offline support: cache the app after the first visit (free, no server needed).
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
