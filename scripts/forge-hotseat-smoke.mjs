import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { forgeResponse } from '../js/forge-prompt-response.js';

const count = process.argv.includes('--four') ? 4 : 2;
const child = spawn(process.execPath, ['server/forge-local.mjs'], {
  env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const timeout = setTimeout(() => child.kill(), 120000);
try {
  const url = await new Promise((resolve, reject) => {
    let text = '';
    child.stdout.on('data', data => {
      text += data;
      const match = text.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    child.once('exit', code => reject(new Error('Servidor finalizó: ' + code)));
  });
  async function request(path, data) {
    const response = await fetch(url + path, data === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }
  const deck = { id: 'test', name: 'Prueba', cards: [
    { qty: 24, card: { name: 'Mountain' } }, { qty: 18, card: { name: 'Goblin Piker' } },
    { qty: 12, card: { name: 'Lightning Bolt' } }, { qty: 6, card: { name: 'Shock' } },
  ] };
  const game = await request('/forge/start', { decks: Array.from({ length: count }, () => deck),
    playerNames: Array.from({ length: count }, (_, i) => 'Jugador ' + i) });
  const seats = new Set();
  const deadline = Date.now() + 100000;
  let turn = 0;
  while (turn < count + 1 && Date.now() < deadline) {
    const summary = await request('/forge/view?seat=0');
    if (summary.error) throw new Error(summary.error);
    for (const seat of summary.waitingSeats) {
      const view = await request('/forge/view?seat=' + seat);
      if (view.state) { seats.add(seat); turn = Math.max(turn, view.state.gameView.turn); }
      if (!view.prompt) continue;
      const input = view.prompt.input;
      let choice = {};
      if (input.type === 'mulligan') choice = { keep: true };
      else if (input.type === 'chooseAction') {
        const land = input.actions.find(a => a.label === 'Play Mountain');
        if (land) choice = { actionId: land.id };
      } else if (input.type === 'chooseCards') choice = { cardIds: input.cards.slice(0, input.min).map(c => c.id) };
      else if (!['diceRolled', 'revealCards'].includes(input.type)) throw new Error('Decisión inesperada: ' + input.type);
      await request('/forge/respond', { generation: game.generation, seat, promptId: view.prompt.promptId,
        action: forgeResponse(input, choice) });
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(seats.size, count);
  assert.ok(turn >= count + 1);
  await request('/forge/stop', {});
  console.log(JSON.stringify({ seats: seats.size, turn, seatsObserved: seats.size }));
} finally {
  clearTimeout(timeout);
  child.kill();
  await once(child, 'exit').catch(() => {});
}
