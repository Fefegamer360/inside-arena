import { performance } from 'node:perf_hooks';
import { ForgeGameSession } from '../server/forge-game-session.mjs';
import { forgeResponse } from '../js/forge-prompt-response.js';

const deck = { cards: [
  { name: 'Mountain', count: 24 }, { name: 'Goblin Piker', count: 16 },
  { name: 'Lightning Bolt', count: 12 }, { name: 'Shock', count: 8 },
] };
const before = process.memoryUsage().rss;
const cpu = process.cpuUsage();
const started = performance.now();
const sessions = [];
const metrics = [];
let rejectTimeout;
const expired = new Promise((_, reject) => { rejectTimeout = reject; });
const timeout = setTimeout(() => rejectTimeout(new Error('Tiempo agotado.')), 120000);
async function run(index) {
  const start = performance.now();
  const metric = { index, states: 0, bytes: 0, responses: 0, responseMs: 0 };
  metrics.push(metric);
  let resolve, reject;
  const done = new Promise((r, j) => { resolve = r; reject = j; });
  const session = new ForgeGameSession({
    onState(state) {
      metric.states++;
      metric.bytes += Buffer.byteLength(JSON.stringify(state));
      if (state.gameView.turn >= 3 || state.gameView.gameOver) resolve();
    },
    onPrompt(prompt, slot) {
      const time = performance.now();
      try {
        const i = prompt.input;
        let choice = {};
        if (i.type === 'mulligan') choice = { keep: true };
        else if (i.type === 'chooseAction') choice = {};
        else if (i.type === 'chooseCards') choice = { cardIds: i.cards.slice(0, i.min).map(c => c.id) };
        else if (i.type === 'mulliganPutBack') choice = { cardIds: i.handCardIds.slice(0, i.count) };
        else if (!['diceRolled', 'revealCards'].includes(i.type)) throw new Error('Prompt inesperado: ' + i.type);
        session.respond(prompt.promptId, forgeResponse(i, choice), slot);
        metric.responses++;
        metric.responseMs += performance.now() - time;
      } catch (error) { reject(error); }
    },
    onError(error) { reject(new Error(error.message || String(error))); },
  });
  sessions.push(session);
  try {
    await session.start({ decks: [deck, deck], playerNames: ['Uno', 'Dos'] });
    metric.startMs = Math.round(performance.now() - start);
    await done;
    metric.responseMs = Number((metric.responseMs / Math.max(1, metric.responses)).toFixed(3));
  } finally { session.close(); }
}
try {
  await Promise.race([Promise.all([run(1), run(2)]), expired]);
  const usage = process.cpuUsage(cpu);
  console.log(JSON.stringify({ elapsedMs: Math.round(performance.now() - started),
    cpuMs: Math.round((usage.user + usage.system) / 1000),
    rssDeltaMiB: Number(((process.memoryUsage().rss - before) / 1048576).toFixed(1)),
    metrics }, null, 2));
} finally {
  clearTimeout(timeout);
  sessions.forEach(s => s.close());
}
