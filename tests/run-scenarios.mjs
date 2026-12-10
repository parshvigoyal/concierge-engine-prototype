import { readFileSync } from 'node:fs';
import { ConciergeEngine, createSession } from '../docs/engine/concierge-engine.js';
const load = (f) => JSON.parse(readFileSync(new URL(`../docs/data/${f}.json`, import.meta.url)));
const data = { property: load('property'), topics: load('topics'), knowledge: load('knowledge'), rooms: load('rooms'), bookings: load('bookings') };
const engine = new ConciergeEngine(data);
const convos = JSON.parse(process.argv[2] ?? 'null') ?? [
  ['hi'],
  ['when is the pool open?'],
  ['what is the wifi password and what time is breakfast?'],
  ['FAQ:wellness'],
  ['late checkout please', 'SV1042', '3pm', 'yes'],
  ['SV1043 early check in at 10am', 'yes'],
  ['is a room available tomorrow for 4 people for 2 nights'],
  ['any rooms available?', 'friday'],
  ['how do I reach from the airport'],
  ['do you have a helipad?'],
  ['there is no hot water in my room'],
  ['someone fainted, emergency'],
  ['my booking', 'sv1045'],
  ['where is the meditation hall'],
  ['can I get a massage'],
  ['late check out at 5pm', 'SV1044'],
  ['what rooms do you have'],
  ['is there an atm', 'thanks!'],
  ['check out SV1046 late until 2pm', 'no'],
  ['what time is check out'],
];
for (const turns of convos) {
  let s = createSession();
  console.log('━━━━━━━━━━━━━━━━');
  for (const t of turns) {
    const r = engine.handle(t, s); s = r.session;
    console.log(`👤 ${t}\n🤖 ${r.answer.text.replace(/\n/g, '\n   ')}`);
    if (r.answer.cards.length) console.log('   [cards]', r.answer.cards.map(c => c.title + (c.badge ? ' ('+c.badge+')' : '')).join(' | '));
    if (r.answer.buttons.length) console.log('   [btns]', r.answer.buttons.map(b => b.label).join(' | '));
    if (!r.trace.verification.passed) console.log('   ⚠️', r.trace.verification.issues);
    console.log(`   (${r.trace.ms}ms, tools: ${r.trace.toolCalls.map(t=>t.tool+':'+t.status).join(',')})`);
  }
}
