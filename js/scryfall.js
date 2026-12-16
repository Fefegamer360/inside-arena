const SCRYFALL_BASE = 'https://api.scryfall.com';

/**
 * Search cards on Scryfall using query syntax.
 * @param {string} query
 * @returns {Promise<Array>}
 */
export async function searchScryfall(query) {
  if (!query.trim()) return [];
  const url = `${SCRYFALL_BASE}/cards/search?q=${encodeURIComponent(query)}&unique=cards`;
  const res = await fetch(url);
  if (!res.ok) {
    if (res.status === 404) return [];
    throw new Error(`Scryfall error: ${res.status}`);
  }
  const data = await res.json();
  return (data.data || []).slice(0, 40).map(normalizeCard);
}

/**
 * Fuzzy lookup by card name (ideal for OCR / text import).
 * @param {string} name
 * @returns {Promise<Object|null>}
 */
export async function fetchCardByName(name, { exact = false } = {}) {
  const clean = name.trim();
  if (!clean) return null;
  const mode = exact ? 'exact' : 'fuzzy';
  const url = `${SCRYFALL_BASE}/cards/named?${mode}=${encodeURIComponent(clean)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const card = await res.json();
  return normalizeCard(card);
}

/** Return Scryfall's name suggestions for OCR text without accepting a fuzzy match blindly. */
export async function suggestCardNames(query) {
  const clean = query.trim();
  if (!clean) return [];
  const url = `${SCRYFALL_BASE}/cards/autocomplete?q=${encodeURIComponent(clean)}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data.data) ? data.data : [];
}

/**
 * Normalize Scryfall card object into a lightweight internal format.
 */
export function normalizeCard(raw) {
  const face = raw.card_faces ? raw.card_faces[0] : raw;
  const image =
    raw.image_uris?.normal ||
    face.image_uris?.normal ||
    'https://cards.scryfall.io/normal/front/0/0/00000000-0000-0000-0000-000000000000.jpg';
  const backImage =
    raw.card_faces && raw.card_faces[1]?.image_uris?.normal
      ? raw.card_faces[1].image_uris.normal
      : 'https://upload.wikimedia.org/wikipedia/en/a/aa/Magic_the_gathering-card_back.jpg';

  return {
    id: raw.id,
    name: raw.name,
    mana_cost: raw.mana_cost || face.mana_cost || '',
    type_line: raw.type_line || face.type_line || '',
    oracle_text: raw.oracle_text || face.oracle_text || '',
    power: raw.power || face.power || null,
    toughness: raw.toughness || face.toughness || null,
    image,
    backImage,
  };
}
