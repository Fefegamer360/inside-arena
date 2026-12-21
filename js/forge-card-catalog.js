/** Resolve engine identities to the original catalog printings. */
export class ForgeCardCatalog {
  constructor(cards = []) {
    this.printings = new Map();
    this.names = new Map();
    const normalize = value => String(value || '').trim().toLocaleLowerCase('en-US');
    this.normalize = normalize;
    for (const card of cards) {
      if (!card?.name) continue;
      if (card.set && card.collector_number) {
        this.printings.set(normalize(card.set) + '\0' + normalize(card.collector_number), card);
      }
      const name = normalize(card.name);
      if (!this.names.has(name)) this.names.set(name, new Map());
      this.names.get(name).set(card.id || JSON.stringify(card), card);
    }
  }

  isAmbiguous(name) {
    return (this.names.get(this.normalize(name))?.size || 0) > 1;
  }

  resolve(identity) {
    if (!identity) return null;
    const normalize = this.normalize;
    const printing = this.printings.get(normalize(identity.setCode) + '\0' + normalize(identity.cardNumber));
    if (printing) return printing;
    const matches = this.names.get(normalize(identity.name));
    return matches?.size === 1 ? [...matches.values()][0] : null;
  }
}
