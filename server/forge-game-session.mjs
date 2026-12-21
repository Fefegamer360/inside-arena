import { prepareForgeAssets } from './forge-assets.mjs';
import { createForgeEngine } from '@manabrew/forge-wasm';

/** Owns one Forge worker for the lifetime of a game. */
export class ForgeGameSession {
  constructor({ onState = () => {}, onPrompt = () => {}, onDisplay = () => {}, onError = () => {} } = {}) {
    this.callbacks = { onState, onPrompt, onDisplay, onError };
    this.engine = null;
    this.pending = new Map();
    this.closed = false;
    this.starting = false;
  }

  async start({ decks, playerNames, enginePlayerIndex = 0 }) {
    if (this.engine || this.starting || this.closed) throw new Error('La sesión ya se inició o cerró.');
    if (!Array.isArray(decks) || decks.length < 2 || playerNames?.length !== decks.length) {
      throw new TypeError('Se requieren mazos y nombres para al menos dos jugadores.');
    }
    this.starting = true;
    try {
      this.engine = await createForgeEngine({
      onState: (state, slot) => this.callbacks.onState(state, slot),
      onDisplay: (event, slot) => this.callbacks.onDisplay(event, slot),
      onPrompt: (prompt, slot) => {
        const key = slot ?? 'local';
        this.pending.set(key, prompt);
        this.callbacks.onPrompt(prompt, slot);
      },
      onError: (error, slot) => {
        this.callbacks.onError(error, slot);
      },
      });
      if (this.closed) throw new Error('La sesión se cerró durante el inicio.');
      const forgeAssets = await prepareForgeAssets(this.engine, decks);
      return await this.engine.startMultiplayerGame({ decks, playerNames, enginePlayerIndex, forgeAssets });
    } catch (error) {
      this.close();
      throw error;
    } finally {
      this.starting = false;
      if (this.closed && this.engine) { this.engine.dispose(); this.engine = null; }
    }
  }

  respond(promptId, action, slot) {
    const key = slot ?? 'local';
    const prompt = this.pending.get(key);
    if (!this.engine || !prompt || prompt.promptId !== promptId) {
      throw new Error('La decisión ya no está disponible.');
    }
    this.engine.respond(promptId, action, slot);
    this.pending.delete(key);
  }

  close() {
    this.closed = true;
    this.pending.clear();
    this.engine?.dispose();
    this.engine = null;
  }
}
