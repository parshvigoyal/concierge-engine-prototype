// Run with: npm test   (Node 18+, no dependencies)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ConciergeEngine, createSession } from '../docs/engine/concierge-engine.js';

const load = (f) => JSON.parse(readFileSync(new URL(`../docs/data/${f}.json`, import.meta.url)));
const data = { property: load('property'), topics: load('topics'), knowledge: load('knowledge'), rooms: load('rooms'), bookings: load('bookings') };
const engine = new ConciergeEngine(data);

function chat(...turns) {
  let session = createSession();
  let last;
  for (const t of turns) {
    last = engine.handle(t, session);
    session = last.session;
  }
  return { ...last, session };
}

test('answers a topic question from the knowledge base', () => {
  const r = chat('When is the pool open?');
  assert.match(r.answer.text, /6:30 AM–9:30 AM/);
  assert.equal(r.trace.verification.passed, true);
});

test('splits one message into two goals', () => {
  const r = chat("what's the wifi password and what time is breakfast?");
  assert.match(r.answer.text, /peaceful2026/);
  assert.match(r.answer.text, /breakfast 7:30/);
  assert.equal(r.trace.understanding.goals.length, 2);
});

test('asks for missing details, then needs confirmation before acting', () => {
  let r = chat('late checkout please');
  assert.match(r.answer.text, /booking code/i);
  r = engine.handle('SV1042', r.session);
  assert.match(r.answer.text, /what time/i);
  r = engine.handle('3pm', r.session);
  assert.match(r.answer.text, /Shall I confirm/);
  assert.equal(r.session.requests.length, 0);
  r = engine.handle('yes', r.session);
  assert.match(r.answer.text, /Done/);
  assert.equal(r.session.requests.length, 1);
});

test('declining a confirmation changes nothing', () => {
  const r = chat('SV1046 late check out at 2pm', 'no');
  assert.equal(r.session.requests.length, 0);
});

test('refuses a late check-out beyond the limit', () => {
  const r = chat('SV1044 late check out at 6pm');
  assert.match(r.answer.text, /latest possible check-out is 4:00 PM/);
});

test('checks availability against bookings', () => {
  const r = chat('is a room available tomorrow for 4 people for 2 nights');
  const names = r.answer.cards.map((c) => c.title);
  assert.ok(!names.includes('Family Cottage'), 'both family cottages are booked');
});

test('admits when it does not know instead of guessing', () => {
  const r = chat('do you have a helipad?');
  assert.match(r.answer.text, /don't have that/);
  assert.equal(r.session.unanswered.length, 1);
});

test('safety messages get emergency guidance first', () => {
  const r = chat('someone fainted, emergency');
  assert.match(r.answer.text, /112/);
});

test('looks up a booking and remembers the code', () => {
  const r = chat('my booking', 'sv1045');
  assert.equal(r.answer.cards[0].type, 'booking');
  assert.equal(r.session.bookingCode, 'SV1045');
  assert.equal(r.session.guestName, 'Sara');
});

test('every reply passes verification across a long conversation', () => {
  const turns = ['hi', 'FAQ:wellness', 'how much is shirodhara', 'is there an atm', 'where is the library', 'what rooms do you have', 'thanks'];
  let session = createSession();
  for (const t of turns) {
    const r = engine.handle(t, session);
    session = r.session;
    assert.equal(r.trace.verification.passed, true, `failed on "${t}": ${r.trace.verification.issues}`);
  }
});

test('understands typos', () => {
  assert.match(chat('wats the wify pasword').answer.text, /peaceful2026/);
  assert.match(chat('brekfast timing').answer.text, /breakfast 7:30/);
});

test('understands common Hinglish words', () => {
  assert.match(chat('medtation kab hai').answer.text, /6:30 AM/);
  assert.match(chat('khana kahan milega').answer.text, /Dining Hall/);
});

test('keeps context for follow-up questions', () => {
  const r = chat('tell me about food', 'and what about dinner?');
  assert.match(r.answer.text, /dinner/i);
  assert.equal(r.session.lastTopic, 'food');
});

test('answers cancellation questions with the policy', () => {
  assert.match(chat('can i cancel my booking').answer.text, /free cancellation up to 3 days/);
});

test('respects a requested room type', () => {
  const r = chat('book the suite tomorrow');
  assert.deepEqual(r.answer.cards.map((c) => c.title), ['Lake View Suite']);
});

test('is upfront that handoffs are not sent in the demo', () => {
  assert.match(chat('I want to talk to someone').answer.text, /no message is actually sent/);
});

test('does not "correct" words that already match a topic', () => {
  assert.match(chat('is smoking allowed').answer.text, /smoke-free/);
});
