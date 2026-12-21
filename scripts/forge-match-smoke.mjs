import assert from 'node:assert/strict';
import { ForgeMatch } from '../server/forge-match.mjs';
import { forgeResponse } from '../js/forge-prompt-response.js';

const count = process.argv.includes('--four') ? 4 : 2;
const deck = { cards: [
  { name: 'Mountain', count: 24 }, { name: 'Goblin Piker', count: 16 },
  { name: 'Lightning Bolt', count: 12 }, { name: 'Shock', count: 8 },
] };
let resolveDone, rejectDone;
const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
const timer = setTimeout(() => rejectDone(new Error('Tiempo agotado.')), 120000);
const seen = new Set();
const match = new ForgeMatch({
  onUpdate(index) {
    queueMicrotask(() => {
      try {
        const view = match.getView(index);
        if (view.error) throw new Error(view.error);
        if (view.state) seen.add(index);
        if (view.state?.gameView.turn >= count + 1 || view.state?.gameView.gameOver) {
          if (seen.size === count) resolveDone();
        }
        const prompt = view.prompt;
        if (!prompt || prompt.input.type === 'gameOver') return;
        let choice = {};
        switch (prompt.input.type) {
          case 'mulligan': choice = { keep: true }; break;
          case 'chooseAction': {
            const land = prompt.input.actions.find(a => a.label === 'Play Mountain');
            choice = land ? { actionId: land.id } : {}; break;
          }
          case 'chooseCards': choice = { cardIds: prompt.input.cards.slice(0, prompt.input.min).map(c => c.id) }; break;
          case 'diceRolled': case 'revealCards': break;
          default: throw new Error('Decisión inesperada: ' + prompt.input.type);
        }
        match.respond(index, prompt.promptId, forgeResponse(prompt.input, choice));
      } catch (error) { rejectDone(error); }
    });
  },
});
try {
  await match.start({ decks: Array.from({ length: count }, () => deck),
    playerNames: Array.from({ length: count }, (_, i) => 'Jugador ' + (i + 1)) });
  await done;
  assert.equal(seen.size, count);
  console.log(JSON.stringify({ seats: count, snapshots: seen.size, revision: match.revision }));
} finally {
  clearTimeout(timer);
  match.close();
}
