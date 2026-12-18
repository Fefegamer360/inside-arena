import {
  auditCardCompatibility,
  getStaticKeywords,
  getSupportedActivatedAbilities,
  getSupportedSpellEffect,
} from './oracle-effects.js';

export const CARD_INTERPRETATION_SCHEMA_VERSION = 1;
export const CARD_INTERPRETER_VERSION = '1';
export const CARD_INTERPRETATION_STATES = Object.freeze({
  VALIDATED: 'VALIDATED',
  PARTIAL: 'PARTIAL',
  UNSUPPORTED: 'UNSUPPORTED',
});

const ABILITY_KINDS = new Set([
  'activated',
  'triggered',
  'static',
  'continuous',
  'replacement',
  'prevention',
  'spell',
]);
const NODE_LIMITS = Object.freeze({ depth: 8, nodes: 100, list: 30, text: 2000 });

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function exactKeys(value, keys) {
  return isRecord(value) && Object.keys(value).every((key) => keys.includes(key)) &&
    keys.every((key) => Object.hasOwn(value, key));
}

function isShortString(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 100;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

function isBoundedJson(value, depth = 0, budget = { nodes: 0 }) {
  if (++budget.nodes > NODE_LIMITS.nodes || depth > NODE_LIMITS.depth) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return value.length <= NODE_LIMITS.text;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    return value.length <= NODE_LIMITS.list && value.every((item) =>
      isBoundedJson(item, depth + 1, budget));
  }
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  return keys.length <= NODE_LIMITS.list && keys.every((key) =>
    key !== '__proto__' && key !== 'constructor' && key.length <= 100 &&
    isBoundedJson(value[key], depth + 1, budget));
}

function getExpectedAbilities(card) {
  const expected = [];
  const spellEffect = getSupportedSpellEffect(card);
  const typeLine = card?.type_line || '';
  const isPermanent = /\b(creature|artifact|enchantment|planeswalker|battle|criatura|artefacto|encantamiento|batalla)\b/i
    .test(typeLine);

  for (const ability of getSupportedActivatedAbilities(card)) {
    if (ability.kind === 'tap-add-mana') {
      expected.push({
        kind: 'activated',
        sourceText: ability.sourceText,
        event: null,
        costs: [{ type: 'tap', arguments: {} }],
        targets: [],
        conditions: [],
        restrictions: [],
        choices: [],
        duration: null,
        effects: [{ type: 'action', name: 'add-mana', arguments: { color: ability.color } }],
      });
    } else if (ability.kind === 'search-basic-land') {
      expected.push({
        kind: 'activated',
        sourceText: ability.sourceText,
        event: null,
        costs: [{ type: 'tap', arguments: {} }, { type: 'sacrifice-source', arguments: {} }],
        targets: [],
        conditions: [],
        restrictions: [],
        choices: [],
        duration: null,
        effects: [{ type: 'action', name: 'search-basic-land', arguments: {} }],
      });
    }
  }

  if (spellEffect && !isPermanent) {
    const sourceText = (card?.oracle_text || '').trim();
    if (spellEffect.kind === 'counter-target-spell') {
      expected.push({
        kind: 'spell',
        sourceText,
        event: null,
        costs: [],
        targets: [{ kind: 'spell', count: 1, controller: 'any', restrictions: [] }],
        conditions: [],
        restrictions: [],
        choices: [],
        duration: null,
        effects: [{ type: 'action', name: 'counter-spell', arguments: {} }],
      });
    } else if (spellEffect.kind === 'temporary-creature-modifier') {
      expected.push({
        kind: 'spell',
        sourceText,
        event: null,
        costs: [],
        targets: [{
          kind: 'creature',
          count: 1,
          controller: 'any',
          restrictions: [],
        }],
        conditions: [],
        restrictions: [],
        choices: [],
        duration: { type: 'until-end-of-turn', arguments: {} },
        effects: [{
          type: 'action',
          name: 'modify-creature-stats',
          arguments: {
            power: spellEffect.power,
            toughness: spellEffect.toughness,
          },
        }],
      });
    }
  }

  for (const keyword of getStaticKeywords(card)) {
    expected.push({
      kind: 'static',
      sourceText: keyword,
      event: null,
      costs: [],
      targets: [],
      conditions: [],
      restrictions: [],
      choices: [],
      duration: { type: 'while-source-is-on-battlefield', arguments: {} },
      effects: [{ type: 'action', name: 'grant-keyword', arguments: { keyword } }],
    });
  }
  return expected;
}

function validateNode(node, context, depth = 0) {
  if (depth > NODE_LIMITS.depth || ++context.nodes > NODE_LIMITS.nodes || !isRecord(node)) {
    context.errors.push('El árbol de efectos excede sus límites o contiene un nodo inválido.');
    return false;
  }
  if (node.type === 'action') {
    if (!exactKeys(node, ['type', 'name', 'arguments']) ||
      !isShortString(node.name) || !isRecord(node.arguments) ||
      !isBoundedJson(node.arguments)) {
      context.errors.push('La acción debe tener tipo, nombre y argumentos estructurados.');
      return false;
    }
    return true;
  }
  if (node.type === 'sequence') {
    if (!exactKeys(node, ['type', 'steps']) || !Array.isArray(node.steps) ||
      node.steps.length > NODE_LIMITS.list || node.steps.length === 0) {
      context.errors.push('La secuencia de efectos no es válida.');
      return false;
    }
    return node.steps.every((step) => validateNode(step, context, depth + 1));
  }
  if (node.type === 'conditional') {
    if (!exactKeys(node, ['type', 'condition', 'then', 'otherwise']) ||
      !isRecord(node.condition) || !isShortString(node.condition.type) ||
      !isRecord(node.condition.arguments) || !isBoundedJson(node.condition.arguments) ||
      Object.keys(node.condition).some((key) => !['type', 'arguments'].includes(key)) ||
      !Array.isArray(node.then) ||
      !Array.isArray(node.otherwise) || node.then.length > NODE_LIMITS.list ||
      node.otherwise.length > NODE_LIMITS.list) {
      context.errors.push('La condición o sus ramas no tienen una estructura válida.');
      return false;
    }
    return [...node.then, ...node.otherwise].every((step) =>
      validateNode(step, context, depth + 1));
  }
  if (node.type === 'choice') {
    if (!exactKeys(node, ['type', 'chooser', 'minimum', 'maximum', 'options']) ||
      !isShortString(node.chooser) || !Number.isInteger(node.minimum) ||
      !Number.isInteger(node.maximum) || node.minimum < 0 ||
      node.maximum < node.minimum || !Array.isArray(node.options) ||
      node.options.length === 0 || node.options.length > NODE_LIMITS.list ||
      node.options.some((option) => !exactKeys(option, ['label', 'effects']) ||
        typeof option.label !== 'string' || option.label.length > NODE_LIMITS.text ||
        !Array.isArray(option.effects) || option.effects.length > NODE_LIMITS.list)) {
      context.errors.push('La elección del jugador no tiene una estructura válida.');
      return false;
    }
    return node.options.every((option) => option.effects.every((step) =>
      validateNode(step, context, depth + 1)));
  }
  context.errors.push(`Tipo de nodo de efecto desconocido: ${String(node.type).slice(0, 100)}.`);
  return false;
}

function isStringList(value) {
  return Array.isArray(value) && value.length <= NODE_LIMITS.list &&
    value.every((item) => typeof item === 'string' && item.length <= NODE_LIMITS.text);
}

function isDescriptorList(value) {
  return Array.isArray(value) && value.length <= NODE_LIMITS.list &&
    value.every((item) => exactKeys(item, ['type', 'arguments']) &&
      isShortString(item.type) &&
      isRecord(item.arguments) && isBoundedJson(item.arguments));
}

function structurallyValidAbility(ability, context) {
  const keys = [
    'kind', 'sourceText', 'event', 'costs', 'targets', 'conditions', 'restrictions',
    'choices', 'duration', 'effects',
  ];
  if (!exactKeys(ability, keys) || !ABILITY_KINDS.has(ability.kind) ||
    typeof ability.sourceText !== 'string' || !ability.sourceText.trim() ||
    ability.sourceText.length > NODE_LIMITS.text ||
    (ability.event !== null && (!isRecord(ability.event) ||
      !exactKeys(ability.event, ['type', 'arguments']) ||
      !isShortString(ability.event.type) || !isRecord(ability.event.arguments) ||
      !isBoundedJson(ability.event.arguments))) ||
    !isDescriptorList(ability.costs) || !Array.isArray(ability.targets) ||
    ability.targets.length > NODE_LIMITS.list ||
    ability.targets.some((target) => !exactKeys(target, ['kind', 'count', 'controller', 'restrictions']) ||
      !isShortString(target.kind) || !Number.isInteger(target.count) ||
      target.count < 1 || !isShortString(target.controller) ||
      !isStringList(target.restrictions)) ||
    !isDescriptorList(ability.conditions) || !isStringList(ability.restrictions) ||
    !isDescriptorList(ability.choices) ||
    (ability.duration !== null && (!isRecord(ability.duration) ||
      !exactKeys(ability.duration, ['type', 'arguments']) ||
      !isShortString(ability.duration.type) || !isRecord(ability.duration.arguments) ||
      !isBoundedJson(ability.duration.arguments))) ||
    !Array.isArray(ability.effects) || ability.effects.length > NODE_LIMITS.list) {
    context.errors.push('Una habilidad no respeta el esquema de interpretación.');
    return false;
  }
  return ability.effects.every((effect) => validateNode(effect, context));
}

function abilityMatchesExpected(actual, expected) {
  return JSON.stringify(canonicalize(actual)) === JSON.stringify(canonicalize(expected));
}

function toCardInput(card) {
  if (!isRecord(card)) throw new TypeError('Se requiere una carta Scryfall válida.');
  const fields = ['id', 'oracle_id', 'name', 'mana_cost', 'type_line', 'oracle_text',
    'power', 'toughness', 'keywords', 'produced_mana', 'colors', 'color_identity',
    'layout', 'card_faces'];
  const input = Object.fromEntries(fields.filter((key) => Object.hasOwn(card, key))
    .map((key) => [key, card[key]]));
  if (typeof input.name !== 'string' || !input.name.trim() ||
    input.name.length > 300 || typeof input.oracle_text !== 'string' ||
    input.oracle_text.length > 10000 || typeof input.type_line !== 'string' ||
    input.type_line.length > 500 || (input.id !== undefined &&
      (typeof input.id !== 'string' || input.id.length > 100)) ||
    (input.oracle_id !== undefined &&
      (typeof input.oracle_id !== 'string' || input.oracle_id.length > 100)) ||
    (input.mana_cost !== undefined &&
      (typeof input.mana_cost !== 'string' || input.mana_cost.length > 300)) ||
    (input.layout !== undefined &&
      (typeof input.layout !== 'string' || input.layout.length > 100)) ||
    ['power', 'toughness'].some((key) => input[key] !== undefined &&
      input[key] !== null && (typeof input[key] !== 'string' || input[key].length > 20)) ||
    ['keywords', 'produced_mana', 'colors', 'color_identity'].some((key) =>
      input[key] !== undefined && (!Array.isArray(input[key]) ||
        input[key].length > NODE_LIMITS.list ||
        input[key].some((value) => typeof value !== 'string' || value.length > 100)))) {
    throw new TypeError('La carta debe incluir nombre, tipo y texto Oracle válidos.');
  }
  if (input.card_faces !== undefined) {
    if (!Array.isArray(input.card_faces) || input.card_faces.length > 5) {
      throw new TypeError('La lista de caras de la carta no es válida.');
    }
    input.card_faces = input.card_faces.map((face) => {
      if (!isRecord(face)) throw new TypeError('Una cara de carta no es válida.');
      const faceFields = ['name', 'mana_cost', 'type_line', 'oracle_text', 'power', 'toughness', 'keywords'];
      const projectedFace = Object.fromEntries(faceFields
        .filter((key) => Object.hasOwn(face, key))
        .map((key) => [key, face[key]]));
      if (Object.values(projectedFace).some((value) => typeof value !== 'string' &&
        !(Array.isArray(value) && value.every((item) => typeof item === 'string'))) ||
        Object.values(projectedFace).some((value) => typeof value === 'string' && value.length > 10000) ||
        (projectedFace.keywords && projectedFace.keywords.length > NODE_LIMITS.list)) {
        throw new TypeError('Los datos de una cara de carta no son válidos.');
      }
      return projectedFace;
    });
  }
  return input;
}

export function createCardInterpretationPrompt(card) {
  const input = toCardInput(card);
  return {
    schemaVersion: CARD_INTERPRETATION_SCHEMA_VERSION,
    interpreterVersion: CARD_INTERPRETER_VERSION,
    card: input,
    instructions: [
      'Interpreta únicamente las habilidades impresas en esta carta; no inventes reglas ni resultados.',
      'No recibes ni debes solicitar estado de partida, vidas, mano, biblioteca o datos de otros jugadores.',
      'Devuelve JSON con el único campo abilities.',
      'Cada habilidad debe incluir kind, sourceText, event, costs, targets, conditions, restrictions, choices, duration y effects.',
      'Representa secuencias con {type:"sequence",steps:[...]}, condiciones con {type:"conditional",condition:{type,arguments},then:[],otherwise:[]} y elecciones con {type:"choice",chooser,minimum,maximum,options:[{label,effects:[]}]} .',
      'Representa operaciones como {type:"action",name,arguments:{...}}. Conserva los nombres de acción del texto; no generes código.',
      'Usa arrays vacíos y null cuando no correspondan. No afirmes que la interpretación está validada.',
    ].join(' '),
  };
}

export function validateCardInterpretation(card, candidate) {
  const errors = [];
  let input;
  try {
    input = toCardInput(card);
  } catch (error) {
    return {
      state: CARD_INTERPRETATION_STATES.UNSUPPORTED,
      abilities: [],
      errors: [error.message],
      engineSupportedAbilities: [],
    };
  }

  if (!exactKeys(candidate, ['abilities']) || !Array.isArray(candidate.abilities) ||
    candidate.abilities.length > NODE_LIMITS.list) {
    return {
      state: CARD_INTERPRETATION_STATES.UNSUPPORTED,
      abilities: [],
      errors: ['La respuesta del analizador no respeta el esquema superior.'],
      engineSupportedAbilities: [],
    };
  }

  const context = { errors, nodes: 0 };
  const structurallyValid = candidate.abilities.every((ability) =>
    structurallyValidAbility(ability, context));
  if (!structurallyValid) {
    return {
      state: CARD_INTERPRETATION_STATES.UNSUPPORTED,
      abilities: candidate.abilities,
      errors,
      engineSupportedAbilities: [],
    };
  }

  const expected = getExpectedAbilities(input);
  const unmatched = [...expected];
  const matched = [];
  for (const ability of candidate.abilities) {
    const index = unmatched.findIndex((entry) => abilityMatchesExpected(ability, entry));
    if (index < 0) {
      errors.push(`La habilidad "${ability.sourceText}" no coincide exactamente con una capacidad del motor existente.`);
      continue;
    }
    matched.push(ability);
    unmatched.splice(index, 1);
  }
  if (unmatched.length) {
    errors.push(`Faltan ${unmatched.length} habilidad(es) reconocidas por el motor existente.`);
  }

  const compatibility = auditCardCompatibility(input);
  const allAbilitiesSupported = compatibility.status === 'IMPLEMENTADA' &&
    matched.length === expected.length && unmatched.length === 0 &&
    candidate.abilities.length === expected.length;
  const state = allAbilitiesSupported
    ? CARD_INTERPRETATION_STATES.VALIDATED
    : matched.length > 0
      ? CARD_INTERPRETATION_STATES.PARTIAL
      : CARD_INTERPRETATION_STATES.UNSUPPORTED;

  return {
    state,
    schemaVersion: CARD_INTERPRETATION_SCHEMA_VERSION,
    interpreterVersion: CARD_INTERPRETER_VERSION,
    card: {
      id: input.id || null,
      oracleId: input.oracle_id || null,
      name: input.name,
    },
    abilities: candidate.abilities,
    errors,
    compatibility,
    engineSupportedAbilities: state === CARD_INTERPRETATION_STATES.VALIDATED
      ? matched
      : [],
  };
}

export function createCardInterpretationClient({ apiUrl = '/api/card-intelligence/interpret', fetchImpl = fetch } = {}) {
  return {
    async interpret(card, { signal } = {}) {
      const input = toCardInput(card);
      const response = await fetchImpl(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ card: input }),
        signal,
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        throw new Error(detail?.error || `El servicio de interpretación respondió ${response.status}.`);
      }
      return response.json();
    },
  };
}
