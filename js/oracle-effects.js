const PERMANENT_TYPES =
  /\b(creature|artifact|enchantment|planeswalker|battle|criatura|artefacto|encantamiento|batalla)\b/i;
const INSTANT_TYPES = /\b(instant|instantáneo)\b/i;
const SORCERY_TYPES = /\b(sorcery|conjuro)\b/i;
const CREATURE_TYPES = /\b(creature|criatura)\b/i;
const LAND_TYPES = /\b(land|tierra)\b/i;
const SUPPORTED_STATIC_KEYWORDS = new Set([
  'defender',
  'flying',
  'haste',
  'reach',
  'vigilance',
]);
const BASIC_LAND_COLORS = new Map([
  ['plains', 'W'],
  ['island', 'U'],
  ['swamp', 'B'],
  ['mountain', 'R'],
  ['forest', 'G'],
]);

function normalizedKeywords(card) {
  return Array.isArray(card?.keywords)
    ? card.keywords.filter((keyword) => typeof keyword === 'string').map((keyword) => keyword.toLowerCase())
    : [];
}

function parseOracleLine(line) {
  const text = line.trim();
  let match = text.match(/^\{T\}:\s*Add\s+\{([WUBRGC])\}\.$/i);
  if (match) return { kind: 'tap-add-mana', color: match[1].toUpperCase(), sourceText: text };

  match = text.match(
    /^\{T\},\s*Sacrifice [^:]+:\s*Search your library for a basic land card, put it onto the battlefield tapped, then shuffle\.$/i,
  );
  if (match) return { kind: 'search-basic-land', sourceText: text };

  match = text.match(/^Target creature gets \+(\d+)\/\+(\d+) until end of turn\.$/i);
  if (match) {
    return {
      kind: 'temporary-creature-modifier',
      power: Number(match[1]),
      toughness: Number(match[2]),
      duration: 'until-end-of-turn',
      target: 'creature',
      sourceText: text,
    };
  }

  if (/^Counter target spell\.$/i.test(text)) {
    return { kind: 'counter-target-spell', target: 'spell', sourceText: text };
  }
  return null;
}

function isSupportedPermanentOracle(card) {
  const keywords = normalizedKeywords(card);
  if (keywords.some((keyword) => !SUPPORTED_STATIC_KEYWORDS.has(keyword))) return false;
  return (card?.oracle_text || '')
    .split('\n')
    .map((line) => line.replace(/\s*\([^)]*\)\s*/g, '').trim())
    .filter(Boolean)
    .every((line) => {
      if (parseOracleLine(line)) return true;
      const lineKeywords = line.split(',').map((keyword) => keyword.trim().toLowerCase());
      return lineKeywords.length > 0 && lineKeywords.every((keyword) =>
        keywords.includes(keyword) && SUPPORTED_STATIC_KEYWORDS.has(keyword));
    });
}

export function getStaticKeywords(card) {
  return [...new Set(normalizedKeywords(card)
    .filter((keyword) => SUPPORTED_STATIC_KEYWORDS.has(keyword)))];
}

export function getSupportedActivatedAbilities(card) {
  return (card?.oracle_text || '')
    .split('\n')
    .map(parseOracleLine)
    .filter((ability) => ability?.kind === 'tap-add-mana' || ability?.kind === 'search-basic-land');
}

export function getSupportedSpellEffect(card) {
  if (card?.layout && card.layout !== 'normal') return null;
  const typeLine = card?.type_line || '';
  const parsed = (card?.oracle_text || '').split('\n').map(parseOracleLine).filter(Boolean);
  if (INSTANT_TYPES.test(typeLine) && parsed.length === 1 &&
    parsed[0].kind === 'counter-target-spell') {
    return { kind: 'counter-target-spell' };
  }
  if (INSTANT_TYPES.test(typeLine) && parsed.length === 1 &&
    parsed[0].kind === 'temporary-creature-modifier') {
    const { kind, power, toughness, duration, target } = parsed[0];
    return { kind, power, toughness, duration, target };
  }
  if (PERMANENT_TYPES.test(typeLine) && isSupportedPermanentOracle(card)) {
    return { kind: 'resolve-permanent' };
  }
  if (SORCERY_TYPES.test(typeLine) && !(card.oracle_text || '').trim()) {
    return { kind: 'resolve-no-effect' };
  }
  return null;
}

function basicLandManaAbility(card) {
  if (!LAND_TYPES.test(card?.type_line || '') || !/\bbasic\b/i.test(card.type_line)) return null;
  for (const [subtype, color] of BASIC_LAND_COLORS) {
    if (new RegExp(`\\b${subtype}\\b`, 'i').test(card.type_line)) {
      return { kind: 'tap-add-mana', color, sourceText: `Basic land type: ${subtype}` };
    }
  }
  return null;
}

export function auditCardCompatibility(card) {
  if (card?.layout && card.layout !== 'normal') {
    if (!Array.isArray(card.card_faces) || !card.card_faces.length) {
      return {
        name: card?.name || 'Unknown',
        scryfallId: card?.id || null,
        oracleId: card?.oracle_id || null,
        abilities: [{ sourceText: `Layout no normal: ${card.layout}`, kind: 'multi-face-layout', status: 'NO IMPLEMENTADA' }],
        implementedAbilities: [],
        pendingAbilities: [{ sourceText: `Layout no normal: ${card.layout}`, kind: 'multi-face-layout', status: 'NO IMPLEMENTADA' }],
        status: 'NO IMPLEMENTADA',
      };
    }
    const faceReports = card.card_faces.map((face) => auditCardCompatibility({
      ...card,
      ...face,
      card_faces: null,
      layout: 'normal',
      name: face.name || card.name,
    }));
    const abilities = faceReports.flatMap((report) => report.abilities.map((ability) => ({
      ...ability,
      sourceText: `${report.name}: ${ability.sourceText}`,
    })));
    abilities.push({
      sourceText: `Reglas de carta multifaz (${card.layout})`,
      kind: 'multi-face-mechanic',
      status: 'NO IMPLEMENTADA',
    });
    const supportedCount = abilities.filter((ability) => ability.status === 'IMPLEMENTADA').length;
    const pendingCount = abilities.length - supportedCount;
    const status = pendingCount === 0
      ? 'IMPLEMENTADA'
      : supportedCount > 0
        ? 'PARCIAL'
        : 'NO IMPLEMENTADA';
    return {
      name: card.name || 'Unknown',
      scryfallId: card.id || null,
      oracleId: card.oracle_id || null,
      abilities,
      implementedAbilities: abilities.filter((ability) => ability.status === 'IMPLEMENTADA'),
      pendingAbilities: abilities.filter((ability) => ability.status !== 'IMPLEMENTADA'),
      status,
    };
  }

  const abilities = [];
  const addAbility = (ability, status = 'IMPLEMENTADA') => {
    abilities.push({
      sourceText: ability.sourceText || ability.name || ability.kind,
      kind: ability.kind,
      status,
    });
  };
  const isCreature = CREATURE_TYPES.test(card?.type_line || '');
  const isLand = LAND_TYPES.test(card?.type_line || '');
  const keywords = normalizedKeywords(card);
  const parsedLines = (card?.oracle_text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const parsedAbilities = parsedLines.map(parseOracleLine);
  const supportedLines = new Set(parsedAbilities.filter(Boolean).map(({ sourceText }) => sourceText));

  if (isCreature) {
    const hasNumericStats = /^-?\d+$/.test(String(card.power ?? '')) &&
      /^-?\d+$/.test(String(card.toughness ?? ''));
    addAbility({
      kind: 'creature-base-stats',
      sourceText: `${card.power ?? '?'}/${card.toughness ?? '?'}`,
    }, hasNumericStats ? 'IMPLEMENTADA' : 'NO IMPLEMENTADA');
  }
  const basicMana = basicLandManaAbility(card);
  if (basicMana) addAbility(basicMana);
  else if (isLand && Array.isArray(card.produced_mana) && card.produced_mana.length) {
    addAbility({
      kind: 'tap-add-mana',
      sourceText: `Scryfall produced_mana: ${card.produced_mana.join(', ')}`,
    });
  }

  for (const keyword of keywords) {
    const supported = SUPPORTED_STATIC_KEYWORDS.has(keyword);
    addAbility({ kind: `keyword:${keyword}`, sourceText: keyword }, supported
      ? 'IMPLEMENTADA'
      : 'NO IMPLEMENTADA');
  }

  for (const ability of parsedAbilities.filter(Boolean)) {
    if (ability.kind === 'tap-add-mana' || ability.kind === 'search-basic-land') addAbility(ability);
  }
  const spellEffect = getSupportedSpellEffect(card);
  if (spellEffect && !PERMANENT_TYPES.test(card?.type_line || '')) addAbility(spellEffect);

  for (const line of parsedLines) {
    if (supportedLines.has(line)) continue;
    const lineKeywords = line.split(',').map((keyword) => keyword.trim().toLowerCase());
    if (lineKeywords.length && lineKeywords.every((keyword) =>
      keywords.includes(keyword) && SUPPORTED_STATIC_KEYWORDS.has(keyword))) continue;
    if (spellEffect?.sourceText === line) continue;
    addAbility({ kind: 'unparsed-oracle', sourceText: line }, 'NO IMPLEMENTADA');
  }

  if (!abilities.length) {
    addAbility({ kind: isLand ? 'land' : 'no-detected-ability', sourceText: 'Sin habilidades Oracle detectadas' },
      isLand ? 'NO IMPLEMENTADA' : 'IMPLEMENTADA');
  }
  const supportedCount = abilities.filter((ability) => ability.status === 'IMPLEMENTADA').length;
  const unsupportedCount = abilities.length - supportedCount;
  const status = unsupportedCount === 0
    ? 'IMPLEMENTADA'
    : supportedCount > 0
      ? 'PARCIAL'
      : 'NO IMPLEMENTADA';
  return {
    name: card?.name || 'Unknown',
    scryfallId: card?.id || null,
    oracleId: card?.oracle_id || null,
    abilities,
    implementedAbilities: abilities.filter((ability) => ability.status === 'IMPLEMENTADA'),
    pendingAbilities: abilities.filter((ability) => ability.status !== 'IMPLEMENTADA'),
    status,
  };
}
