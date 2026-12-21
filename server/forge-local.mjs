import { ForgeMatch } from './forge-match.mjs';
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
let match;
let sourceDecks;
let generation = 0;
let state = null;
let prompt = null;
let error = null;
let sourceDeck = null;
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
  match?.close();
  match = null;
  sourceDecks = null;
  engine?.dispose();
  engine = null;
  state = prompt = error = sourceDeck = null;
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/forge/start' && req.method === 'POST') {
      const { deck, decks, playerNames, startingLife = 20 } = await body(req);
      if (decks) {
        const convertedDecks = decks.map(item => toForgeDeck(item).forge);
        if (startingLife !== 20) throw new Error('Usá 20 vidas iniciales en esta versión local.');
        close();
        const current = generation;
        const created = new ForgeMatch();
        match = created;
        sourceDecks = structuredClone(decks);
        try {
          await created.start({ decks: convertedDecks, playerNames });
          if (current !== generation) { created.close(); throw new Error('Inicio reemplazado.'); }
        } catch (cause) {
          if (current === generation) close();
          throw cause;
        }
        return send(res, 200, { generation: current, seatCount: decks.length });
      }
      const converted = toForgeDeck(deck).forge;
      if (startingLife !== 20) {
        throw new Error('Forge WASM 0.2.0 no aplicó vidas iniciales personalizadas en la prueba local. Usá 20.');
      }
      close();
      const current = generation;
      const created = await createForgeEngine({
        onState(value) { if (current === generation) state = value; },
        onPrompt(value) { if (current === generation) prompt = value; },
        onError(value) { if (current === generation) error = value.message || String(value); },
      });
      if (current !== generation) { created.dispose(); throw new Error('Inicio reemplazado.'); }
      engine = created;
      sourceDeck = structuredClone(deck);
      try {
        const forgeAssets = await prepareForgeAssets(created, [converted]);
        await created.startGame({ deck: converted, opponentDecks: [converted], forgeAssets, startingLife,
          ...(converted.commanders?.length ? { commanderName: converted.commanders[0].identity.name } : {}) });
      } catch (cause) {
        if (current === generation) close();
        throw cause;
      }
      return send(res, 200, { generation: current });
    }
    if (url.pathname === '/forge/view' && req.method === 'GET') {
      if (match) {
        const seat = Number(url.searchParams.get('seat') || 0);
        const view = match.getView(seat);
        return send(res, 200, { generation, ...view, sourceDeck: sourceDecks[seat],
          seatCount: sourceDecks.length, waitingSeats: match.waitingSeats() });
      }
      return send(res, 200, { generation, state, prompt, error, sourceDeck });
    }
    if (url.pathname === '/forge/respond' && req.method === 'POST') {
      const request = await body(req);
      if (match && request.generation === generation) {
        match.respond(request.seat ?? 0, request.promptId, request.action);
        return send(res, 200, { ok: true });
      }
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
server.listen(Number(process.env.PORT ?? 8080), '127.0.0.1', () =>
  console.log('Forge local: http://127.0.0.1:' + server.address().port + '/?engine=forge'));
process.on('SIGINT', () => { close(); server.close(); });
