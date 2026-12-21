import { prepareForgeAssets } from './forge-assets.mjs';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createForgeEngine } from '@manabrew/forge-wasm';
import { toForgeDeck } from './forge-deck.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = new Map([['/', join(root, 'index.html')]]);
for (const dir of ['js', 'styles', 'data']) {
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    if (entry.isFile()) files.set('/' + dir + '/' + entry.name, join(root, dir, entry.name));
  }
}
let engine;
let generation = 0;
let state = null;
let prompt = null;
let error = null;
const send = (res, code, data) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
};
async function body(req) {
  const parts = [];
  for await (const part of req) parts.push(part);
  return JSON.parse(Buffer.concat(parts).toString());
}
function close() {
  generation++;
  engine?.dispose();
  engine = null;
  state = prompt = error = null;
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/forge/start' && req.method === 'POST') {
      const { deck } = await body(req);
      const converted = toForgeDeck(deck).forge;
      close();
      const current = generation;
      const created = await createForgeEngine({
        onState(value) { if (current === generation) state = value; },
        onPrompt(value) { if (current === generation) prompt = value; },
        onError(value) { if (current === generation) error = value.message || String(value); },
      });
      if (current !== generation) { created.dispose(); throw new Error('Inicio reemplazado.'); }
      engine = created;
      try {
        const forgeAssets = await prepareForgeAssets(created, [converted]);
        await created.startGame({ deck: converted, opponentDecks: [converted], forgeAssets });
      } catch (cause) {
        if (current === generation) close();
        throw cause;
      }
      return send(res, 200, { generation: current });
    }
    if (url.pathname === '/forge/view' && req.method === 'GET') {
      return send(res, 200, { generation, state, prompt, error });
    }
    if (url.pathname === '/forge/respond' && req.method === 'POST') {
      const request = await body(req);
      if (request.generation !== generation || !prompt || request.promptId !== prompt.promptId) {
        return send(res, 409, { error: 'La decisión ya cambió.' });
      }
      engine.respond(request.promptId, request.action);
      prompt = null;
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/forge/stop' && req.method === 'POST') {
      close();
      return send(res, 200, { ok: true });
    }
    const file = files.get(url.pathname);
    if (!file || req.method !== 'GET') return send(res, 404, { error: 'No encontrado.' });
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
    res.end(await readFile(file));
  } catch (cause) {
    send(res, 500, { error: cause.message });
  }
});
server.listen(8080, '127.0.0.1', () => console.log('Forge local: http://127.0.0.1:8080/?engine=forge'));
process.on('SIGINT', () => { close(); server.close(); });
