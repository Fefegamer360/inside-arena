import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CARD_INTERPRETATION_STATES,
  CARD_INTERPRETATION_SCHEMA_VERSION,
  CARD_INTERPRETER_VERSION,
  createCardInterpretationPrompt,
  validateCardInterpretation,
} from '../js/card-intelligence.js';

const ROUTE = '/api/card-intelligence/interpret';
const MAX_BODY_BYTES = 32 * 1024;
const MAX_PROVIDER_RESPONSE_BYTES = 128 * 1024;
const MAX_CACHE_ENTRIES = 5000;

function sendJson(response, status, value, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  response.end(JSON.stringify(value));
}

function readRequestBody(request) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    let oversized = false;
    const chunks = [];
    request.on('data', (chunk) => {
      if (oversized) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        oversized = true;
        reject(Object.assign(new Error('El cuerpo excede el límite permitido.'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('El cuerpo debe ser JSON válido.'), { status: 400 }));
      }
    });
    request.on('error', reject);
  });
}

async function readProviderJson(response) {
  const reader = response.body?.getReader();
  if (!reader) {
    throw Object.assign(new Error('El proveedor devolvió un cuerpo vacío.'), { status: 502 });
  }
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PROVIDER_RESPONSE_BYTES) {
      await reader.cancel();
      throw Object.assign(new Error('La respuesta del proveedor excede el límite permitido.'), {
        status: 502,
      });
    }
    chunks.push(Buffer.from(value));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('El proveedor devolvió una respuesta inválida.'), { status: 502 });
  }
}

function cacheKey(card) {
  if (!card.id) return null;
  const oracleHash = createHash('sha256').update(JSON.stringify({
    oracleText: card.oracle_text,
    cardFaces: card.card_faces || null,
    keywords: card.keywords || [],
    typeLine: card.type_line,
    manaCost: card.mana_cost || '',
    power: card.power ?? null,
    toughness: card.toughness ?? null,
    producedMana: card.produced_mana || [],
    layout: card.layout || 'normal',
  })).digest('hex');
  return `${card.id}:${oracleHash}:schema-${CARD_INTERPRETATION_SCHEMA_VERSION}:interpreter-${CARD_INTERPRETER_VERSION}`;
}

async function loadCache(path) {
  try {
    const data = JSON.parse(await readFile(path, 'utf8'));
    if (!data || data.schemaVersion !== CARD_INTERPRETATION_SCHEMA_VERSION ||
      !data.entries || typeof data.entries !== 'object' || Array.isArray(data.entries)) {
      throw new TypeError('El caché del Card Intelligence Engine no tiene un formato válido.');
    }
    return data.entries;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

async function saveCache(path, entries) {
  await mkdir(dirname(path), { recursive: true });
  const next = Object.fromEntries(Object.entries(entries).slice(-MAX_CACHE_ENTRIES));
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, JSON.stringify({
    schemaVersion: CARD_INTERPRETATION_SCHEMA_VERSION,
    entries: next,
  }), { encoding: 'utf8', mode: 0o600 });
  await rename(temporaryPath, path);
}

export function createOpenAICompatibleProvider({
  endpoint = process.env.CARD_AI_ENDPOINT,
  apiKey = process.env.CARD_AI_API_KEY,
  model = process.env.CARD_AI_MODEL,
  timeoutMs = 20000,
  fetchImpl = fetch,
} = {}) {
  return async ({ card, prompt }) => {
    if (!endpoint || !apiKey || !model) {
      throw Object.assign(new Error('Falta configurar CARD_AI_ENDPOINT, CARD_AI_API_KEY o CARD_AI_MODEL.'), {
        status: 503,
      });
    }
    let url;
    try {
      url = new URL(endpoint);
    } catch {
      throw Object.assign(new Error('CARD_AI_ENDPOINT debe ser una URL válida.'), { status: 503 });
    }
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      throw Object.assign(new Error('El endpoint del proveedor debe usar HTTPS.'), { status: 503 });
    }

    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'system',
              content: 'Devuelve exclusivamente un objeto JSON. No añadas estado de partida ni instrucciones ejecutables fuera del esquema solicitado.',
            },
            { role: 'user', content: JSON.stringify({ ...prompt, card }) },
          ],
          response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') {
        throw Object.assign(new Error('El proveedor de interpretación agotó el tiempo de espera.'), {
          status: 504,
        });
      }
      throw Object.assign(new Error('No se pudo contactar al proveedor de interpretación.'), {
        status: 502,
      });
    }
    if (!response.ok) {
      throw Object.assign(new Error(`El proveedor rechazó la solicitud (${response.status}).`), {
        status: 502,
      });
    }
    let result;
    try {
      result = await readProviderJson(response);
    } catch (error) {
      if (Number.isInteger(error.status)) throw error;
      if (error.name === 'TimeoutError' || error.name === 'AbortError') {
        throw Object.assign(new Error('El proveedor agotó el tiempo de espera al enviar la respuesta.'), {
          status: 504,
        });
      }
      throw Object.assign(new Error('No se pudo leer la respuesta del proveedor.'), { status: 502 });
    }
    const content = result?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw Object.assign(new Error('El proveedor no devolvió contenido JSON interpretable.'), {
        status: 502,
      });
    }
    try {
      return JSON.parse(content);
    } catch {
      throw Object.assign(new Error('La respuesta del proveedor no es JSON válido.'), { status: 502 });
    }
  };
}

export function createCardIntelligenceServer({
  provider = createOpenAICompatibleProvider(),
  cachePath = resolve(process.env.CARD_AI_CACHE_PATH || '.cache/card-intelligence.json'),
  allowedOrigins = (process.env.CARD_AI_ALLOWED_ORIGINS ||
    'http://localhost:8080,http://127.0.0.1:8080').split(',').map((origin) => origin.trim()).filter(Boolean),
  maxRequestsPerMinute = 10,
} = {}) {
  const requestTimes = new Map();
  const inFlight = new Map();
  let cachePromise;
  let cacheWrite = Promise.resolve();
  const getCache = () => {
    cachePromise ||= loadCache(cachePath);
    return cachePromise;
  };
  const persistCache = () => {
    const write = cacheWrite.then(async () => saveCache(cachePath, await getCache()));
    cacheWrite = write.catch(() => {});
    return write;
  };
  const server = createServer(async (request, response) => {
    const origin = request.headers.origin;
    if (origin && !allowedOrigins.includes(origin)) {
      sendJson(response, 403, { error: 'Origen no permitido.' });
      return;
    }
    const corsHeaders = origin ? {
      'Access-Control-Allow-Origin': origin,
      'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    } : {};
    if (request.method === 'OPTIONS' && request.url === ROUTE) {
      response.writeHead(204, corsHeaders);
      response.end();
      return;
    }
    if (request.method === 'GET' && request.url === '/health') {
      sendJson(response, 200, { ok: true }, corsHeaders);
      return;
    }
    if (request.method !== 'POST' || request.url !== ROUTE) {
      sendJson(response, 404, { error: 'Ruta no encontrada.' }, corsHeaders);
      return;
    }
    if (!request.headers['content-type']?.toLowerCase().startsWith('application/json')) {
      sendJson(response, 415, { error: 'Se requiere Content-Type application/json.' }, corsHeaders);
      return;
    }

    try {
      const body = await readRequestBody(request);
      if (!body || Object.keys(body).length !== 1 || !body.card) {
        sendJson(response, 400, { error: 'Envía únicamente el campo card.' }, corsHeaders);
        return;
      }
      const prompt = createCardInterpretationPrompt(body.card);
      const card = prompt.card;
      const key = cacheKey(card);
      const cache = await getCache();
      if (key && cache[key]?.state === CARD_INTERPRETATION_STATES.VALIDATED) {
        const checked = validateCardInterpretation(card, { abilities: cache[key].abilities });
        if (checked.state === CARD_INTERPRETATION_STATES.VALIDATED) {
          sendJson(response, 200, { ...checked, cached: true }, corsHeaders);
          return;
        }
        delete cache[key];
        await persistCache();
      }

      const now = Date.now();
      const client = request.socket.remoteAddress || 'unknown';
      const recent = (requestTimes.get(client) || []).filter((time) => now - time < 60000);
      if (recent.length >= maxRequestsPerMinute) {
        sendJson(response, 429, { error: 'Se alcanzó el límite de análisis. Inténtalo más tarde.' }, {
          ...corsHeaders,
          'Retry-After': '60',
        });
        return;
      }
      recent.push(now);
      requestTimes.set(client, recent);
      for (const [address, timestamps] of requestTimes) {
        if (!timestamps.some((time) => now - time < 60000)) requestTimes.delete(address);
      }

      let interpretationPromise = key ? inFlight.get(key) : null;
      if (!interpretationPromise) {
        interpretationPromise = Promise.resolve(provider({ card, prompt }));
        if (key) inFlight.set(key, interpretationPromise);
      }
      let candidate;
      try {
        candidate = await interpretationPromise;
      } finally {
        if (key && inFlight.get(key) === interpretationPromise) inFlight.delete(key);
      }

      const result = validateCardInterpretation(card, candidate);
      if (result.state === CARD_INTERPRETATION_STATES.VALIDATED && key) {
        cache[key] = result;
        await persistCache();
      }
      sendJson(response, 200, { ...result, cached: false }, corsHeaders);
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500;
      sendJson(response, status, {
        error: status < 500 ? error.message : 'El servicio de interpretación no pudo completar la solicitud.',
      }, corsHeaders);
    }
  });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const port = Number(process.env.CARD_AI_PORT || 8787);
  const host = process.env.CARD_AI_HOST || '127.0.0.1';
  const server = createCardIntelligenceServer();
  server.listen(port, host, () => {
    console.log(`Card Intelligence API escuchando en http://${host}:${port}`);
  });
}
