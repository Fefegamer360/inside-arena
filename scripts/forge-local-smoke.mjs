import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { forgeResponse } from '../js/forge-prompt-response.js';

const child = spawn(process.execPath, ['server/forge-local.mjs'], {
  env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const timeout = setTimeout(() => child.kill(), 90000);
try {
  let output = '';
  const url = await new Promise((resolve, reject) => {
    child.stdout.on('data', data => {
      output += data;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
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
  const deck = { name: 'Prueba', cards: [
    { qty: 24, card: { name: 'Mountain' } },
    { qty: 18, card: { name: 'Goblin Piker' } },
    { qty: 12, card: { name: 'Lightning Bolt' } },
    { qty: 6, card: { name: 'Shock' } },
  ] };
  const started = await request('/forge/start', { deck, startingLife: 20 });
  let view;
  for (let i = 0; i < 100; i++) {
    view = await request('/forge/view');
    if (view.prompt) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(view.prompt);
  const reloaded = await request('/forge/view');
  assert.equal(reloaded.generation, started.generation);
  assert.equal(reloaded.prompt.promptId, view.prompt.promptId);
  assert.deepEqual(reloaded.sourceDeck, deck);
  view = reloaded;
  for (let i = 0; i < 100 && view.prompt?.input.type !== 'mulligan'; i++) {
    if (view.prompt) await request('/forge/respond', { generation: started.generation,
      promptId: view.prompt.promptId, action: forgeResponse(view.prompt.input, {}) });
    await new Promise(resolve => setTimeout(resolve, 100));
    view = await request('/forge/view');
  }
  assert.ok(view.state.gameView.players.every(player => player.life === 20));
  await request('/forge/respond', { generation: started.generation, promptId: view.prompt.promptId,
    action: forgeResponse(view.prompt.input, {}) });
  await request('/forge/stop', {});
  console.log('Sesión local recuperada y cerrada correctamente.');
} finally {
  clearTimeout(timeout);
  child.kill();
  await once(child, 'exit').catch(() => {});
}

