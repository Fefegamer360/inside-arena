import { ForgeGameSession } from '../server/forge-game-session.mjs';
import { forgeResponse } from '../js/forge-prompt-response.js';
import assert from 'node:assert/strict';

const deck = { cards: [
  { identity: { name: 'Mountain' }, count: 40 },
  { identity: { name: 'Goblin Piker' }, count: 6 },
  { identity: { name: 'Lightning Bolt' }, count: 6 },
  { identity: { name: 'Shock' }, count: 6 },
] };
const counts = new Map();
let states = 0;
let playedLand = false;
let reachedCheckpoint = false;
let resolveDone;
let rejectDone;
const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
const timer = setTimeout(() => rejectDone(new Error('Tiempo de prueba agotado.')), 120000);
const session = new ForgeGameSession({
  onState(state) {
    states++;

    if (state.gameView.turn >= 3 || state.gameView.gameOver) { reachedCheckpoint = true; resolveDone(); }
  },
  onPrompt(prompt, slot) {
    try {
      const input = prompt.input;
      counts.set(input.type, (counts.get(input.type) || 0) + 1);
      if (input.type === 'gameOver') { reachedCheckpoint = true; resolveDone(); return; }
      let choice = {};
      switch (input.type) {
        case 'mulligan': choice = { keep: true }; break;
        case 'chooseAction':
          const land = input.actions.find(action => action.label === 'Play Mountain');
          if (land) playedLand = true;
          choice = land ? { actionId: land.id } : { exhaustStack: false }; break;
        case 'chooseAttackers': choice = { assignments: input.attackers.filter(a => a.mustAttack && a.validTargetIds.length)
          .map(a => ({ attackerId: a.attackerId, targetId: a.validTargetIds[0] })) }; break;
        case 'chooseBlockers': choice = { assignments: [] }; break;
        case 'chooseCards': choice = { cardIds: input.cards.slice(0, input.min).map(c => c.id) }; break;
        case 'mulliganPutBack': choice = { cardIds: input.handCardIds.slice(0, input.count) }; break;
        case 'payManaCost': choice = { cancel: true }; break;
        default:
          if (!['diceRolled', 'revealCards'].includes(input.type)) throw new Error('Prompt inesperado: ' + input.type);
      }
      session.respond(prompt.promptId, forgeResponse(input, choice), slot);
    } catch (error) { rejectDone(error); }
  },
  onError(error) { rejectDone(new Error(error.message || String(error))); },
});
try {
  await session.start({ decks: [deck, deck], playerNames: ['Uno', 'Dos'] });
  await done;
  assert.ok(playedLand && reachedCheckpoint && states > 0 && counts.has('mulligan') && counts.has('chooseAction'));
  console.log(JSON.stringify({ reachedCheckpoint, playedLand, states, prompts: Object.fromEntries(counts) }, null, 2));
} finally {
  clearTimeout(timer);
  session.close();
}
