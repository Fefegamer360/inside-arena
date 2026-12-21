import { ForgeGameSession } from './forge-game-session.mjs';

/**
 * Owns a game and retains the most recent Forge view for each seat.
 * A transport can subscribe to updates and request a fresh snapshot after reconnecting.
 */
export class ForgeMatch {
  constructor({ createSession = callbacks => new ForgeGameSession(callbacks), onUpdate = () => {} } = {}) {
    this.createSession = createSession;
    this.onUpdate = onUpdate;
    this.seats = [];
    this.session = null;
    this.revision = 0;
    this.status = 'new';
  }

  async start({ decks, playerNames, enginePlayerIndex = 0 }) {
    if (this.status !== 'new') throw new Error('La partida ya fue iniciada.');
    if (!Array.isArray(decks) || decks.length < 2 || playerNames?.length !== decks.length ||
        !Number.isInteger(enginePlayerIndex) || enginePlayerIndex < 0 || enginePlayerIndex >= decks.length) {
      throw new TypeError('La lista de asientos no es válida.');
    }
    this.status = 'starting';
    this.seats = decks.map((_, index) => ({
      slot: index === enginePlayerIndex ? undefined : 'player-' + index,
      state: null, prompt: null, events: [], error: null, revision: 0,
    }));
    const update = (slot, change) => {
      const seat = this.seats.find(s => s.slot === slot);
      if (!seat || this.status === 'closed') return;
      change(seat);
      seat.revision = ++this.revision;
      this.onUpdate(this.seats.indexOf(seat), seat.revision);
    };
    this.session = this.createSession({
      onState: (state, slot) => update(slot, seat => {
        seat.state = state;
        if (state.gameView?.gameOver) seat.prompt = null;
      }),
      onPrompt: (prompt, slot) => update(slot, seat => { seat.prompt = prompt; }),
      onDisplay: (event, slot) => update(slot, seat => {
        seat.events.push({ revision: this.revision + 1, event });
        if (seat.events.length > 100) seat.events.shift();
      }),
      onError: (error, slot) => update(slot, seat => { seat.error = error.message || String(error); }),
    });
    try {
      await this.session.start({ decks, playerNames, enginePlayerIndex });
      if (this.status !== 'closed') this.status = 'playing';
    } catch (error) {
      this.close();
      throw error;
    }
  }

  waitingSeats() {
    return this.seats.flatMap((seat, index) => seat.prompt && seat.prompt.input?.type !== 'gameOver' ? [index] : []);
  }

  getView(index, afterRevision = 0) {
    const seat = this.seats[index];
    if (!seat) throw new RangeError('Asiento desconocido.');
    return structuredClone({
      status: this.status, revision: seat.revision, state: seat.state, prompt: seat.prompt,
      events: seat.events.filter(entry => entry.revision > afterRevision), error: seat.error,
    });
  }

  respond(index, promptId, action) {
    const seat = this.seats[index];
    if (!seat?.prompt || seat.prompt.promptId !== promptId || !this.session) {
      throw new Error('La decisión ya no está disponible.');
    }
    this.session.respond(promptId, action, seat.slot);
    seat.prompt = null;
    seat.revision = ++this.revision;
    this.onUpdate(index, seat.revision);
  }

  close() {
    this.status = 'closed';
    this.session?.close();
    this.session = null;
    for (const seat of this.seats) seat.prompt = null;
  }
}
