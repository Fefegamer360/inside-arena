import { ForgeCardCatalog } from './forge-card-catalog.js';
import { renderForgeDecision } from './forge-decision-controls.js';
import { ForgeTableProjection } from './forge-table-projection.js';
import { forgeResponse } from './forge-prompt-response.js';

/** Experimental local bridge. All game decisions are supplied by Forge. */
export function attachLocalForge(table, onOpponents) {
  let generation = null;
  let timer;
  let lastPrompt;
  let currentPrompt;
  let latestGame;
  let catalog = new ForgeCardCatalog();
  const labels = new Map();
  let attackTargets = new Map();
  const projection = new ForgeTableProjection((identity) => catalog.resolve(identity));
  async function request(path, data) {
    const response = await fetch(path, data === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Error de Forge.');
    return result;
  }
  const overlay = document.getElementById('modal-overlay');
  const title = document.getElementById('modal-title');
  const body = document.getElementById('modal-body');
  async function respond(prompt, choice) {
    await request('/forge/respond', { generation, promptId: prompt.promptId, action: forgeResponse(prompt.input, choice) });
    overlay.classList.add('hidden');
  }
  function showPrompt(prompt) {
    const input = prompt.input;
    title.textContent = input.presentation?.title || ({
      mulligan: 'Mano inicial', chooseAction: 'Prioridad', chooseAttackers: 'Declarar atacantes',
      chooseBlockers: 'Declarar bloqueadores',
    })[input.type] || 'Decisión de Forge';
    body.replaceChildren();
    const addButton = (label, choice) => {
      const button = document.createElement('button');
      button.className = 'btn-sm';
      button.textContent = label;
      button.onclick = async () => {
        button.disabled = true;
        try { await respond(prompt, typeof choice === 'function' ? choice() : choice); }
        catch (error) { table.log(error.message); button.disabled = false; }
      };
      body.appendChild(button);
    };
    if (input.type === 'diceRolled' || input.type === 'revealCards') addButton('Continuar', {});
    else if (input.type === 'mulligan') {
      addButton('Conservar mano', { keep: true });
      addButton('Mulligan', { keep: false });
    } else if (input.type === 'chooseAction') {
      for (const action of input.actions) addButton(action.label || action.type, { actionId: action.id });
      addButton('Pasar prioridad', {});
    } else if (input.type === 'payManaCost') {
      for (const action of input.actions) addButton(action.description || action.type, { actionId: action.id });
      if (input.canConfirmFromPool) addButton('Pagar', { auto: false });
      addButton('Cancelar', { cancel: true });
    } else if (input.type === 'chooseBoolean') {
      addButton(input.confirmLabel, { value: true });
      addButton(input.denyLabel, { value: false });
    } else if (renderForgeDecision(input, body, addButton, id => labels.get(id) || id)) {
      // The decision controls use the same modal as the rest of the table.
    } else {
      body.textContent = 'Esta decisión todavía no tiene controles locales disponibles: ' + input.type;
    }
    overlay.classList.remove('hidden');
  }
  async function poll() {
    try {
      const view = await request('/forge/view');
      if (generation !== view.generation) return;
      if (view.error) table.log(view.error);
      if (view.state) {
        const game = view.state.gameView;
        latestGame = game;
        const localId = game.players[0]?.id;
        const signature = JSON.stringify([game, localId]);
        if (localId && signature !== table.forgeViewSignature) {
          const projected = projection.project(view.state, localId);
          labels.clear();
          for (const player of projected.players) labels.set(player.id, player.name);
          for (const zone of projected.zones) for (const item of zone.cards) {
            if (!item.flipped) labels.set(item.uid, item.card.name);
          }
          const own = projected.battlefield.filter(c => c.controllerId === localId);
          Object.assign(table.state, {
            life: projected.life, counters: projected.counters, hand: projected.hand,
            library: Array.from({ length: projected.libraryCount }, () => ({})),
            battlefield: own, graveyard: projected.graveyard, exile: projected.exile,
            command: projected.command, turnNumber: projected.turnNumber,
            gameStarted: true, deckLoaded: true,
          });
          const opponents = projected.players.filter(p => p.id !== localId).map(p => ({
            peerId: p.id, name: p.name, life: p.life, counters: p.counters,
            handCount: projected.zones.find(z => z.ownerId === p.id && z.zone === 'hand')?.count || 0,
            libraryCount: projected.zones.find(z => z.ownerId === p.id && z.zone === 'library')?.count || 0,
            battlefield: projected.battlefield.filter(c => c.controllerId === p.id),
            ...Object.fromEntries(['graveyard', 'exile', 'command'].map(zone =>
              [zone, projected.zones.find(z => z.ownerId === p.id && z.zone === zone)?.cards || []])),
            turnNumber: projected.turnNumber,
          }));
          onOpponents(opponents);
          table.forgeViewSignature = signature;
          table.render();
        }
      }
      if (view.state?.gameView?.gameOver) {
        const winner = view.state.gameView.players.find(p => p.id === view.state.gameView.winnerId);
        await request('/forge/stop', {});
        generation = null;
        currentPrompt = null;
        table.state.gameStarted = false;
        table.state.deckLoaded = false;
        table.render();
        title.textContent = 'Partida terminada';
        body.textContent = winner ? 'Ganador: ' + winner.name : 'La partida terminó en empate.';
        overlay.classList.remove('hidden');
        return;
      }
      currentPrompt = view.prompt;
      if (view.prompt?.input?.type === 'chooseAction' && view.prompt.input.actions.length === 0) {
        await respond(view.prompt, {});
        return;
      }
      if (view.prompt && view.prompt.promptId !== lastPrompt) {
        lastPrompt = view.prompt.promptId;
        if (view.prompt.input.type === 'gameOver') table.log('La partida terminó.');
        else if (view.prompt.input.type === 'chooseAction') {
          overlay.classList.add('hidden');
          table.render();
        } else if (view.prompt.input.type === 'chooseAttackers') {
          attackTargets = new Map(view.prompt.input.attackers.filter(a => a.mustAttack && a.validTargetIds.length)
            .map(a => [a.attackerId, a.validTargetIds[0]]));
          overlay.classList.add('hidden');
          table.render();
        } else if (view.prompt.input.type === 'chooseBlockers') {
          overlay.classList.add('hidden');
          table.render();
        } else showPrompt(view.prompt);
      }
    } catch (error) { table.log(error.message); }
    finally { if (generation !== null) timer = setTimeout(poll, 350); }
  }

  table.loadDeck = async (deck) => {
    if (!deck) return;
    clearTimeout(timer);
    projection.positions.clear();
    table.forgeViewSignature = null;
    latestGame = null;
    catalog = new ForgeCardCatalog(deck.cards.map(({ card }) => card));
    try {
      const result = await request('/forge/start', { deck });
      generation = result.generation;
      lastPrompt = undefined;
      table.state.deckLoaded = true;
      poll();
    } catch (error) { table.log(error.message); }
  };
  // The local Forge prompt owns game actions while this mode is enabled.
  for (const method of ['drawCards', 'mulligan', 'keepOpeningHand', 'endTurn', 'passPriority',
    'playFromHand', 'togglePermanentTap', 'handleContextAction', 'startCombat', 'confirmAttackers',
    'confirmBlockers', 'resolveCombat', 'untapAll', 'shuffleLibrary', 'createToken', 'changeLife']) {
    table[method] = () => {};
  }

  table.renderCombatControls = () => {
    const controls = document.getElementById('combat-controls');
    const status = document.getElementById('combat-status');
    const actions = document.getElementById('combat-actions');
    if (!controls || !status || !actions) return;
    const type = currentPrompt?.input?.type;
    const visible = type === 'chooseAttackers' || type === 'chooseBlockers';
    controls.classList.toggle('hidden', !visible);
    actions.replaceChildren();
    if (!visible) return;
    status.textContent = type === 'chooseAttackers'
      ? 'Selecciona atacantes en tu campo y confirma.' : 'Elige las bloqueadoras.';
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'btn-sm';
    button.dataset.combatAction = type === 'chooseAttackers' ? 'confirm-attackers' : 'declare-blockers';
    button.textContent = type === 'chooseAttackers' ? 'Confirmar atacantes' : 'Declarar bloqueadores';
    actions.appendChild(button);
  };
  const originalRender = table.render.bind(table);
  table.render = () => {
    for (const permanent of table.state.battlefield) {
      permanent.attackSelected = currentPrompt?.input?.type === 'chooseAttackers' && attackTargets.has(permanent.uid);
    }
    originalRender();
    document.querySelectorAll('#battlefield .bf-card').forEach((element, index) => {
      element.dataset.forgeObjectId = table.state.battlefield[index]?.uid || '';
    });
    const controls = document.getElementById('priority-controls');
    const status = document.getElementById('priority-status');
    const pass = document.getElementById('btn-pass-priority');
    if (!controls || !status || !pass) return;
    const priority = currentPrompt?.input?.type === 'chooseAction';
    const stack = latestGame?.stack || [];
    controls.classList.toggle('hidden', !priority && !stack.length);
    pass.hidden = !priority;
    const list = document.getElementById('stack-items');
    if (list) {
      list.replaceChildren();
      for (const spell of [...stack].reverse()) {
        const item = document.createElement('li');
        item.textContent = spell.identity?.name || spell.sourceAbilityText || spell.text || 'Habilidad';
        list.appendChild(item);
      }
    }
    if (priority) {
      status.textContent = 'Tienes prioridad. Juega una carta o pasa.';
      pass.disabled = false;
    } else status.textContent = 'Pila';
  };
  function sendAction(action) {
    if (!currentPrompt || !action) return;
    respond(currentPrompt, { actionId: action.id }).catch(error => table.log(error.message));
  }
  function selectAction(cardId) {
    if (currentPrompt?.input?.type !== 'chooseAction') return;
    const actions = currentPrompt.input.actions.filter(a => a.cardId === cardId);
    if (actions.length === 1) sendAction(actions[0]);
    else if (actions.length > 1) showPrompt({ ...currentPrompt, input: { ...currentPrompt.input, actions } });
  }
  table.playFromHand = (uid) => selectAction(uid);
  table.togglePermanentTap = (permanent) => selectAction(permanent.uid);
  table.activatePermanentAbility = (permanent) => selectAction(permanent.uid);
  function toggleAttacker(id) {
    if (currentPrompt?.input?.type !== 'chooseAttackers') return;
    const option = currentPrompt.input.attackers.find(a => a.attackerId === id);
    if (!option?.validTargetIds.length) return;
    if (attackTargets.has(id)) {
      if (option.mustAttack) return;
      attackTargets.delete(id);
      table.render();
      return;
    }
    if (option.validTargetIds.length === 1) {
      attackTargets.set(id, option.validTargetIds[0]);
      table.render();
      return;
    }
    title.textContent = 'Elige objetivo del ataque';
    body.replaceChildren();
    for (const target of option.validTargetIds) {
      const button = document.createElement('button');
      button.className = 'btn-sm'; button.textContent = labels.get(target) || target;
      button.onclick = () => {
        attackTargets.set(id, target);
        overlay.classList.add('hidden');
        table.render();
      };
      body.appendChild(button);
    }
    overlay.classList.remove('hidden');
  }
  document.getElementById('battlefield')?.addEventListener('click', event => {
    if (currentPrompt?.input?.type !== 'chooseAttackers') return;
    const id = event.target.closest('.bf-card')?.dataset.forgeObjectId;
    if (!id) return;
    event.stopPropagation();
    toggleAttacker(id);
  }, true);
  table.handleContextAction = action => {
    if (action === 'attack') toggleAttacker(table.contextTargetUid);
    else if (action === 'activate') selectAction(table.contextTargetUid);
  };
  table.confirmAttackers = () => {
    if (currentPrompt?.input?.type !== 'chooseAttackers') return;
    const assignments = [...attackTargets].map(([attackerId, targetId]) => ({ attackerId, targetId }));
    respond(currentPrompt, { assignments }).catch(error => table.log(error.message));
  };
  table.showBlockerSelection = () => {
    if (currentPrompt?.input?.type === 'chooseBlockers') showPrompt(currentPrompt);
  };
  table.passPriority = () => {
    if (currentPrompt?.input?.type === 'chooseAction') {
      respond(currentPrompt, {}).catch(error => table.log(error.message));
    }
  };
}
