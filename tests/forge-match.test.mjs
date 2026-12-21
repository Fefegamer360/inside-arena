import test from 'node:test';
import assert from 'node:assert/strict';
import { ForgeMatch } from '../server/forge-match.mjs';

test('recupera la última vista de cada asiento y entrega respuestas a Forge', async () => {
  let callbacks;
  const replies = [];
  let closed = false;
  const match = new ForgeMatch({
    createSession(options) {
      callbacks = options;
      return { async start() {}, respond: (...args) => replies.push(args), close: () => { closed = true; } };
    },
  });
  await match.start({ decks: [{}, {}, {}, {}], playerNames: ['A', 'B', 'C', 'D'] });
  callbacks.onState({ gameView: { turn: 1 } });
  callbacks.onState({ gameView: { turn: 2 } }, 'player-2');
  callbacks.onPrompt({ promptId: 7 }, 'player-2');
  const recovered = match.getView(2);
  assert.equal(recovered.state.gameView.turn, 2);
  assert.equal(recovered.prompt.promptId, 7);
  recovered.state.gameView.turn = 99;
  assert.equal(match.getView(2).state.gameView.turn, 2);
  match.respond(2, 7, { type: 'chooseAction' });
  assert.equal(replies[0][2], 'player-2');
  assert.throws(() => match.respond(2, 7, {}));
  match.close();
  assert.ok(closed);
});
