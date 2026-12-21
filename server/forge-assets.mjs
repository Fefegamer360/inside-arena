/**
 * Check the scripts selected by the published Forge asset builder.
 * Forge uses card names for script lookup. Printing identifiers remain in the deck.
 */
const canonical = name => name.normalize('NFKC').trim().toLocaleLowerCase('en-US');
export function missingForgeCards(bundle, decks) {
  const available = new Set();
  const parts = bundle.split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (!parts[i].startsWith('res/cardsfolder/')) continue;
    for (const match of parts[i + 1].matchAll(/^Name:(.+)$/gm)) available.add(canonical(match[1]));
  }
  const missing = new Set();
  for (const deck of decks) {
    for (const zone of ['cards', 'commanders', 'sideboard', 'attractions', 'contraptions', 'schemes', 'planes', 'companion']) {
      const entries = zone === 'companion' ? [deck[zone]].filter(Boolean) : deck[zone] || [];
      for (const entry of entries) {
        const name = entry.identity?.name || entry.name;
        if (!name) continue;
        const front = name.split(' // ')[0];
        if (!available.has(canonical(name)) && !available.has(canonical(front))) missing.add(name);
      }
    }
  }
  return [...missing];
}

export async function prepareForgeAssets(engine, decks) {
  const bundle = await engine.buildAssets(decks);
  const missing = missingForgeCards(bundle, decks);
  if (missing.length) throw new Error('Forge no encontró scripts para: ' + missing.join(', '));
  return bundle;
}
