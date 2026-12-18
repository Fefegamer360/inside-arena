import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  CARD_INTERPRETATION_STATES,
  createCardInterpretationClient,
  createCardInterpretationPrompt,
  validateCardInterpretation,
} from '../js/card-intelligence.js';
import {
  createCardIntelligenceServer,
  createOpenAICompatibleProvider,
} from '../server/card-intelligence-api.mjs';

const giantGrowth = {
  id: 'public-card-id',
  name: 'Giant Growth',
  mana_cost: '{G}',
  type_line: 'Instant',
  oracle_text: 'Target creature gets +3/+3 until end of turn.',
};

const giantGrowthInterpretation = {
  abilities: [{
    kind: 'spell',
    sourceText: giantGrowth.oracle_text,
    event: null,
    costs: [],
    targets: [{ kind: 'creature', count: 1, controller: 'any', restrictions: [] }],
    conditions: [],
    restrictions: [],
    choices: [],
    duration: { type: 'until-end-of-turn', arguments: {} },
    effects: [{
      type: 'action',
      name: 'modify-creature-stats',
      arguments: { power: 3, toughness: 3 },
    }],
  }],
};

test('only exact interpretations already supported by the rules engine are VALIDATED', () => {
  const result = validateCardInterpretation(giantGrowth, giantGrowthInterpretation);
  assert.equal(result.state, CARD_INTERPRETATION_STATES.VALIDATED);
  assert.equal(result.engineSupportedAbilities.length, 1);
  assert.deepEqual(result.errors, []);
});

test('model claims cannot validate an unsupported effect or authorize its execution', () => {
  const unsupportedCard = {
    name: 'Unknown spell',
    type_line: 'Sorcery',
    oracle_text: 'Target player gains 3 life.',
  };
  const result = validateCardInterpretation(unsupportedCard, {
    abilities: [{
      ...giantGrowthInterpretation.abilities[0],
      sourceText: unsupportedCard.oracle_text,
      effects: [{ type: 'action', name: 'change-life', arguments: { amount: 3 } }],
    }],
  });
  assert.equal(result.state, CARD_INTERPRETATION_STATES.UNSUPPORTED);
  assert.deepEqual(result.engineSupportedAbilities, []);
  assert.ok(result.errors.length > 0);
});

test('recognized and unknown abilities produce PARTIAL without executing any subset', () => {
  const llanowarElves = {
    name: 'Llanowar Elves',
    type_line: 'Creature — Elf Druid',
    oracle_text: '{T}: Add {G}.\nWhen this creature enters, draw a card.',
    power: '1',
    toughness: '1',
  };
  const result = validateCardInterpretation({
    ...llanowarElves,
  }, {
    abilities: [{
      kind: 'activated',
      sourceText: '{T}: Add {G}.',
      event: null,
      costs: [{ type: 'tap', arguments: {} }],
      targets: [],
      conditions: [],
      restrictions: [],
      choices: [],
      duration: null,
      effects: [{ type: 'action', name: 'add-mana', arguments: { color: 'G' } }],
    }],
  });
  assert.equal(result.state, CARD_INTERPRETATION_STATES.PARTIAL);
  assert.deepEqual(result.engineSupportedAbilities, []);
});

test('rejects malformed or oversized effect trees without evaluating them', () => {
  const result = validateCardInterpretation(giantGrowth, {
    abilities: [{
      ...giantGrowthInterpretation.abilities[0],
      effects: [{ type: 'execute-javascript', source: 'throw new Error()' }],
    }],
  });
  assert.equal(result.state, CARD_INTERPRETATION_STATES.UNSUPPORTED);
  assert.deepEqual(result.engineSupportedAbilities, []);
});

test('interpretation prompt only includes public Scryfall card fields', () => {
  const prompt = createCardInterpretationPrompt({
    ...giantGrowth,
    gameState: { hand: ['private card'], life: 3 },
    opponent: { library: ['private card'] },
  });
  assert.deepEqual(Object.keys(prompt.card).sort(), [
    'id', 'mana_cost', 'name', 'oracle_text', 'type_line',
  ]);
  assert.equal(JSON.stringify(prompt).includes('private card'), false);
});

test('browser client sends only card data and never accepts or transmits an API key', async () => {
  let request;
  const client = createCardInterpretationClient({
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ state: 'UNSUPPORTED' }) };
    },
  });
  await client.interpret(giantGrowth);
  assert.equal(request.url, '/api/card-intelligence/interpret');
  assert.deepEqual(Object.keys(request.options.headers), ['Content-Type']);
  assert.deepEqual(Object.keys(JSON.parse(request.options.body)), ['card']);
});

test('provider adapter keeps its API key in the server authorization header only', async () => {
  let request;
  const provider = createOpenAICompatibleProvider({
    endpoint: 'https://provider.example/v1/chat/completions',
    apiKey: 'test-only-key',
    model: 'test-model',
    fetchImpl: async (url, options) => {
      request = { url: String(url), options };
      return new Response(JSON.stringify({
        choices: [{ message: { content: '{"abilities":[]}' } }],
      }), { headers: { 'Content-Type': 'application/json' } });
    },
  });
  const result = await provider({
    card: { name: 'Grizzly Bears', type_line: 'Creature', oracle_text: '' },
    prompt: { instructions: 'Interpret only this card.' },
  });
  assert.deepEqual(result, { abilities: [] });
  assert.equal(request.options.headers.Authorization, 'Bearer test-only-key');
  assert.equal(request.options.body.includes('test-only-key'), false);
  assert.equal(request.url, 'https://provider.example/v1/chat/completions');
});

test('API validates model output and returns no executable instructions for unsupported cards', async (t) => {
  const tempDirectory = await mkdtemp(join(tmpdir(), 'inside-arena-card-ai-'));
  t.after(() => rm(tempDirectory, { recursive: true, force: true }));
  const server = createCardIntelligenceServer({
    provider: async () => giantGrowthInterpretation,
    cachePath: join(tempDirectory, 'cache.json'),
    allowedOrigins: ['http://localhost:8080'],
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/card-intelligence/interpret`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      card: { name: 'Unknown', type_line: 'Sorcery', oracle_text: 'Draw a card.' },
    }),
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.state, CARD_INTERPRETATION_STATES.UNSUPPORTED);
  assert.deepEqual(result.engineSupportedAbilities, []);
});

test('only validated interpretations enter the versioned cache and are reused', async (t) => {
  const tempDirectory = await mkdtemp(join(tmpdir(), 'inside-arena-card-ai-cache-'));
  t.after(() => rm(tempDirectory, { recursive: true, force: true }));
  let providerCalls = 0;
  const server = createCardIntelligenceServer({
    provider: async () => {
      providerCalls += 1;
      return { abilities: [] };
    },
    cachePath: join(tempDirectory, 'cache.json'),
    allowedOrigins: [],
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/card-intelligence/interpret`;
  const card = {
    id: 'bear-id',
    name: 'Grizzly Bears',
    type_line: 'Creature — Bear',
    oracle_text: '',
    power: '2',
    toughness: '2',
  };
  const request = () => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ card }),
  });
  const first = await (await request()).json();
  const second = await (await request()).json();
  assert.equal(first.state, CARD_INTERPRETATION_STATES.VALIDATED);
  assert.equal(first.cached, false);
  assert.equal(second.state, CARD_INTERPRETATION_STATES.VALIDATED);
  assert.equal(second.cached, true);
  assert.equal(providerCalls, 1);
});
