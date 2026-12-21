/** Convert a saved Inside Arena deck without mutating it. */
export function toForgeDeck(deck) {
  if (!deck || !Array.isArray(deck.cards)) throw new TypeError('El mazo debe contener cartas.');
  const convert = (entries, zone) => {
    if (!Array.isArray(entries)) throw new TypeError(`Zona inválida: ${zone}`);
    return entries.map((entry, index) => {
      const card = entry?.card;
      const count = entry?.qty;
      if (!card || typeof card.name !== 'string' || !card.name.trim() ||
          !Number.isSafeInteger(count) || count < 1) {
        throw new TypeError(`Carta o cantidad inválida en ${zone}, entrada ${index + 1}.`);
      }
      return {
        identity: {
          name: card.name,
          ...(card.set ? { setCode: card.set.toUpperCase() } : {}),
          ...(card.collector_number ? { cardNumber: String(card.collector_number) } : {}),
        },
        count,
      };
    });
  };
  const result = {
    name: deck.name || 'Mazo',
    cards: convert(deck.cards, 'cards'),
  };
  for (const zone of ['sideboard', 'commanders', 'attractions', 'contraptions', 'schemes', 'planes']) {
    if (deck[zone] !== undefined) result[zone] = convert(deck[zone], zone);
  }
  if (deck.format) result.format = deck.format;
  if (deck.companion) result.companion = convert([deck.companion], 'companion')[0];
  // Keep catalog IDs and other metadata alongside the runtime deck.
  return { forge: result, source: structuredClone(deck) };
}
