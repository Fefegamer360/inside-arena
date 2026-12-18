function isCreature(permanent) {
  return /\b(creature|criatura)\b/i.test(permanent?.card?.type_line || '');
}

function hasKeyword(permanent, keyword) {
  const aliases = keyword.toLowerCase().split('|');
  const card = permanent?.card || {};
  const keywords = Array.isArray(card.keywords)
    ? card.keywords.map((value) => String(value).trim().toLowerCase())
    : [];
  const oracleKeywords = (card.oracle_text || '')
    .split('\n')
    .flatMap((line) => line.replace(/\s*\([^)]*\)\s*/g, '').split(','))
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return aliases.some((alias) => keywords.includes(alias) || oracleKeywords.includes(alias));
}

function numericStat(value) {
  const normalized = String(value ?? '').trim();
  return /^-?\d+$/.test(normalized) ? Number(normalized) : null;
}

function temporaryModifierTotal(permanent, stat) {
  return (permanent.temporaryModifiers || []).reduce((total, modifier) =>
    total + (Number.isInteger(modifier?.[stat]) ? modifier[stat] : 0), 0);
}

function positiveCount(value) {
  return Number.isInteger(value) ? Math.max(0, value) : 0;
}

function getCounterCount(permanent, key, legacyKey = null) {
  const typed = permanent?.counters;
  if (typed && typeof typed === 'object' &&
    Object.hasOwn(typed, legacyKey || key)) {
    return positiveCount(typed[legacyKey || key]);
  }
  const value = permanent?.[key] ??
    (typeof typed === 'number' ? (legacyKey === '+1/+1' ? typed : 0) :
      typed?.[legacyKey || key] ?? typed?.[key]);
  return positiveCount(value);
}

function protectionQualities(permanent) {
  if (!hasKeyword(permanent, 'protection|protección')) return [];
  return (permanent?.card?.oracle_text || '')
    .split('\n')
    .map((line) => line.trim().match(/^(?:protection from|protección contra)\s+(.+?)[.!]?$/i)?.[1])
    .filter(Boolean)
    .flatMap((value) => value.split(/\s+and\s+|,\s*/i))
    .map((quality) => quality.trim().replace(/^from\s+/i, '').toLowerCase())
    .filter(Boolean);
}

const COLOR_NAMES = new Map([
  ['white', 'W'], ['blanco', 'W'], ['blue', 'U'], ['azul', 'U'],
  ['black', 'B'], ['negro', 'B'], ['red', 'R'], ['rojo', 'R'],
  ['green', 'G'], ['verde', 'G'],
]);

function sourceHasQuality(source, quality) {
  if (quality === 'everything' || quality === 'todo') return true;
  const color = COLOR_NAMES.get(quality);
  const sourceColors = Array.isArray(source?.card?.colors)
    ? source.card.colors
    : Array.isArray(source?.card?.color_identity) ? source.card.color_identity : [];
  if (color) return sourceColors.includes(color);
  if (quality === 'colorless') return sourceColors.length === 0;
  if (quality === 'multicolored' || quality === 'multicolour') return sourceColors.length > 1;
  if (quality === 'monocolored' || quality === 'monocolour') return sourceColors.length === 1;
  if (quality === 'colored' || quality === 'coloured') return sourceColors.length > 0;
  if (quality === 'all colors' || quality === 'every color' || quality === 'each color') {
    return sourceColors.length > 0;
  }
  const typeLine = source?.card?.type_line || '';
  if (quality === 'creature' || quality === 'creatures') return isCreature(source);
  const normalized = quality.replace(/s$/, '');
  if (['artifact', 'enchantment', 'planeswalker', 'battle', 'land'].includes(normalized)) {
    return new RegExp(`\\b${normalized}\\b`, 'i').test(typeLine);
  }
  return new RegExp(`\\b${quality.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
    .test(typeLine);
}

function hasProtectionFrom(target, source) {
  const qualities = protectionQualities(target);
  return qualities.includes('everything') || qualities.includes('todo') ||
    qualities.some((quality) => sourceHasQuality(source, quality));
}

function dealsDamageInStep(permanent, damageStep) {
  const firstStrike = hasKeyword(permanent, 'first strike|dañar primero');
  const doubleStrike = hasKeyword(permanent, 'double strike|dañar dos veces');
  return damageStep === 'first-strike'
    ? firstStrike || doubleStrike
    : doubleStrike || !firstStrike;
}

function lethalDamageRequired(target, source) {
  const toughness = CombatEngine.getToughness(target) ?? 0;
  if (toughness <= 0 || target.damageMarked >= toughness || target.deathtouchDamageMarked) return 0;
  return hasKeyword(source, 'deathtouch|toque mortal') ? 1 : toughness - (target.damageMarked || 0);
}

function controllerId(permanent) {
  return permanent?.controllerId || permanent?.ownerId || '';
}

function byUid(permanents) {
  return new Map(permanents.map((permanent) => [permanent.uid, permanent]));
}

export class CombatEngine {
  static isCreature(permanent) {
    return isCreature(permanent);
  }

  static hasKeyword(permanent, keyword) {
    return hasKeyword(permanent, keyword);
  }

  static getPower(permanent) {
    const power = numericStat(permanent?.card?.power);
    if (power === null) return null;
    return power + getCounterCount(permanent, 'plusOneCounters', '+1/+1') -
      getCounterCount(permanent, 'minusOneCounters', '-1/-1') +
      temporaryModifierTotal(permanent, 'power');
  }

  static getToughness(permanent) {
    const toughness = numericStat(permanent?.card?.toughness);
    if (toughness === null) return null;
    return toughness + getCounterCount(permanent, 'plusOneCounters', '+1/+1') -
      getCounterCount(permanent, 'minusOneCounters', '-1/-1') +
      temporaryModifierTotal(permanent, 'toughness');
  }

  static canBeTargetedBy(target, sourceCard) {
    if (!isCreature(target)) return false;
    return !hasProtectionFrom(target, { card: sourceCard });
  }

  static getPlusOneCounterCount(permanent) {
    return getCounterCount(permanent, 'plusOneCounters', '+1/+1');
  }

  static getMinusOneCounterCount(permanent) {
    return getCounterCount(permanent, 'minusOneCounters', '-1/-1');
  }

  static hasProtectionFrom(target, source) {
    return hasProtectionFrom(target, source);
  }

  static dealsDamageInStep(permanent, damageStep) {
    return dealsDamageInStep(permanent, damageStep);
  }

  static canAttack(permanent, activePlayerId) {
    if (!isCreature(permanent)) return { legal: false, reason: 'Solo las criaturas pueden atacar.' };
    if (controllerId(permanent) !== activePlayerId) {
      return { legal: false, reason: 'Solo puedes atacar con criaturas que controlas.' };
    }
    if (permanent.tapped) return { legal: false, reason: 'Una criatura girada no puede atacar.' };
    if (permanent.enteredThisTurn && !hasKeyword(permanent, 'haste|prisa')) {
      return { legal: false, reason: 'Esta criatura tiene mareo de invocación.' };
    }
    if (hasKeyword(permanent, 'defender|defensor')) {
      return { legal: false, reason: 'Una criatura con defensor no puede atacar.' };
    }
    if (this.getPower(permanent) === null || this.getToughness(permanent) === null) {
      return { legal: false, reason: 'El combate inicial requiere fuerza y resistencia numéricas.' };
    }
    return { legal: true };
  }

  static validateAttackers({ activePlayerId, defendingPlayerId, battlefield, attackerUids }) {
    if (!activePlayerId || !defendingPlayerId || activePlayerId === defendingPlayerId) {
      return { legal: false, reason: 'El jugador defensor no es válido.' };
    }
    if (!Array.isArray(attackerUids) || new Set(attackerUids).size !== attackerUids.length) {
      return { legal: false, reason: 'La lista de atacantes no es válida.' };
    }
    const permanents = byUid(battlefield);
    for (const uid of attackerUids) {
      const permanent = permanents.get(uid);
      if (!permanent) return { legal: false, reason: 'Uno de los atacantes ya no está en el campo.' };
      const legality = this.canAttack(permanent, activePlayerId);
      if (!legality.legal) return { ...legality, uid };
      if (permanent.attacking || permanent.blocking) {
        return { legal: false, reason: 'Una criatura no puede participar dos veces en el combate.', uid };
      }
    }
    return { legal: true };
  }

  static validateBlockers({ defendingPlayerId, attackers, blockers, assignments }) {
    if (!Array.isArray(assignments)) return { legal: false, reason: 'La lista de bloqueos no es válida.' };
    const attackerMap = byUid(attackers.filter((permanent) => permanent.attacking));
    const blockerMap = byUid(blockers);
    const assignedBlockers = new Set();
    const normalized = [];

    for (const assignment of assignments) {
      const attacker = attackerMap.get(assignment?.attackerUid);
      const blocker = blockerMap.get(assignment?.blockerUid);
      if (!attacker) return { legal: false, reason: 'El atacante elegido no está atacando.' };
      if (!blocker) return { legal: false, reason: 'La bloqueadora elegida ya no está en el campo.' };
      if (controllerId(blocker) !== defendingPlayerId) {
        return { legal: false, reason: 'Solo puedes bloquear con criaturas que controlas.' };
      }
      if (!isCreature(blocker)) return { legal: false, reason: 'Solo las criaturas pueden bloquear.' };
      if (blocker.tapped) return { legal: false, reason: 'Una criatura girada no puede bloquear.' };
      if (blocker.attacking ||
        (blocker.blocking && blocker.blockingAttackerUid !== attacker.uid)) {
        return { legal: false, reason: 'Una criatura no puede atacar y bloquear simultáneamente.' };
      }
      if (blocker.uid === attacker.uid) {
        return { legal: false, reason: 'Una criatura no puede bloquearse a sí misma.' };
      }
      if (hasProtectionFrom(blocker, attacker) || hasProtectionFrom(attacker, blocker)) {
        return { legal: false, reason: 'La protección impide esta asignación de bloqueo.' };
      }
      if (hasKeyword(attacker, 'flying|vuelo') &&
        !hasKeyword(blocker, 'flying|vuelo|reach|alcance')) {
        return { legal: false, reason: 'Una criatura con vuelo solo puede ser bloqueada por una criatura con vuelo o alcance.' };
      }
      if (this.getPower(blocker) === null || this.getToughness(blocker) === null) {
        return { legal: false, reason: 'El combate inicial requiere fuerza y resistencia numéricas.' };
      }
      if (assignedBlockers.has(blocker.uid)) {
        return { legal: false, reason: 'Una criatura solo puede bloquear a un atacante.' };
      }
      assignedBlockers.add(blocker.uid);
      normalized.push({ blockerUid: blocker.uid, attackerUid: attacker.uid });
    }
    return { legal: true, assignments: normalized };
  }

  static defaultDamageAssignments({
    attackers,
    blockers,
    blockerAssignments,
    blockerOrder,
    defendingPlayerId,
    damageStep = 'regular',
  }) {
    const blockerMap = byUid(blockers);
    const damageAssignments = [];
    for (const attacker of attackers) {
      if (!dealsDamageInStep(attacker, damageStep)) continue;
      const assigned = blockerAssignments
        .filter((entry) => entry.attackerUid === attacker.uid)
        .map((entry) => blockerMap.get(entry.blockerUid))
        .filter(Boolean);
      if (!assigned.length) {
        const wasBlocked = blockerAssignments.some((entry) => entry.attackerUid === attacker.uid);
        if (wasBlocked && hasKeyword(attacker, 'trample|arrollar') && defendingPlayerId) {
          damageAssignments.push({
            attackerUid: attacker.uid,
            playerId: defendingPlayerId,
            amount: Math.max(0, this.getPower(attacker) ?? 0),
          });
        }
        continue;
      }

      const orderedIds = (blockerOrder?.[attacker.uid] || assigned.map((blocker) => blocker.uid))
        .filter((uid) => blockerMap.has(uid));
      const ordered = orderedIds.map((uid) => blockerMap.get(uid));
      let damageLeft = Math.max(0, this.getPower(attacker) ?? 0);
      for (let index = 0; index < ordered.length; index += 1) {
        const blocker = ordered[index];
        const lethal = lethalDamageRequired(blocker, attacker);
        const amount = hasKeyword(attacker, 'trample|arrollar')
          ? Math.min(damageLeft, lethal)
          : Math.min(damageLeft, index === ordered.length - 1 ? damageLeft : lethal);
        damageAssignments.push({
          attackerUid: attacker.uid,
          blockerUid: blocker.uid,
          amount,
        });
        damageLeft -= amount;
      }
      if (damageLeft > 0 && hasKeyword(attacker, 'trample|arrollar') && defendingPlayerId) {
        damageAssignments.push({ attackerUid: attacker.uid, playerId: defendingPlayerId, amount: damageLeft });
      }
    }
    return damageAssignments;
  }

  static resolveDamage({
    combatId,
    attackerPlayerId,
    defendingPlayerId,
    attackers,
    blockers,
    blockerAssignments,
    blockedAttackerUids,
    blockerOrder,
    damageAssignments,
    damageStep = 'regular',
  }) {
    if (!combatId || !attackerPlayerId || !defendingPlayerId || attackerPlayerId === defendingPlayerId) {
      return { legal: false, reason: 'La partida no tiene jugadores de combate válidos.' };
    }
    if (!['first-strike', 'regular'].includes(damageStep)) {
      return { legal: false, reason: 'El paso de daño de combate no es válido.' };
    }
    if (!Array.isArray(attackers) || !Array.isArray(blockers) ||
      !Array.isArray(blockerAssignments) || !Array.isArray(blockedAttackerUids) ||
      !Array.isArray(damageAssignments) ||
      (blockerOrder !== undefined &&
        (!blockerOrder || typeof blockerOrder !== 'object' || Array.isArray(blockerOrder))) ||
      [...attackers, ...blockers].some((permanent) =>
        !permanent || typeof permanent.uid !== 'string') ||
      blockerAssignments.some((entry) => !entry ||
        typeof entry.attackerUid !== 'string' || typeof entry.blockerUid !== 'string') ||
      blockedAttackerUids.some((uid) => typeof uid !== 'string') ||
      new Set(blockedAttackerUids).size !== blockedAttackerUids.length) {
      return { legal: false, reason: 'El estado de combate está incompleto.' };
    }

    const attackerMap = byUid(attackers.filter((permanent) =>
      permanent.attacking && controllerId(permanent) === attackerPlayerId));
    const blockerMap = byUid(blockers.filter((permanent) =>
      isCreature(permanent) && controllerId(permanent) === defendingPlayerId));
    const blocked = new Set(blockedAttackerUids);
    const assignmentsByAttacker = new Map();
    const damageByPair = new Map();
    const playerDamageByAttacker = new Map();

    const assignedBlockers = new Set();
    const declaredPairs = new Set();
    for (const assignment of blockerAssignments) {
      const blocker = blockerMap.get(assignment.blockerUid);
      const attacker = attackerMap.get(assignment.attackerUid);
      if ((!attackerMap.has(assignment.attackerUid) && !blocked.has(assignment.attackerUid)) ||
        attacker?.uid === assignment.blockerUid) {
        return { legal: false, reason: 'Una asignación de bloqueo no corresponde a este combate.' };
      }
      if (blocker && (controllerId(blocker) !== defendingPlayerId ||
        this.getPower(blocker) === null || this.getToughness(blocker) === null)) {
        return { legal: false, reason: 'Una asignación de bloqueo no corresponde a este combate.' };
      }
      if (assignedBlockers.has(assignment.blockerUid)) {
        return { legal: false, reason: 'Una criatura solo puede bloquear a un atacante.' };
      }
      assignedBlockers.add(assignment.blockerUid);
      declaredPairs.add(`${assignment.attackerUid}\u0000${assignment.blockerUid}`);
      if (!blocked.has(assignment.attackerUid)) {
        return { legal: false, reason: 'Un atacante con bloqueadoras debe conservar su estado de bloqueado.' };
      }
      if (!assignmentsByAttacker.has(assignment.attackerUid)) {
        assignmentsByAttacker.set(assignment.attackerUid, []);
      }
      assignmentsByAttacker.get(assignment.attackerUid).push(assignment.blockerUid);
    }
    if (blockerOrder && Object.entries(blockerOrder).some(([attackerUid, order]) =>
      (!attackerMap.has(attackerUid) && !blocked.has(attackerUid)) ||
      !Array.isArray(order) || order.some((uid) =>
        typeof uid !== 'string' || !(assignmentsByAttacker.get(attackerUid) || []).includes(uid)) ||
      new Set(order).size !== order.length)) {
      return { legal: false, reason: 'El orden de bloqueadoras no es válido.' };
    }
    for (const assignment of damageAssignments) {
      if (assignment?.playerId !== undefined) {
        const attacker = attackerMap.get(assignment.attackerUid);
        if (!attacker || assignment.playerId !== defendingPlayerId ||
          !blocked.has(assignment.attackerUid) ||
          !hasKeyword(attacker, 'trample|arrollar') ||
          !Number.isInteger(assignment.amount) || assignment.amount < 0 ||
          playerDamageByAttacker.has(assignment.attackerUid)) {
          return { legal: false, reason: 'La asignación de daño al jugador no es válida.' };
        }
        playerDamageByAttacker.set(assignment.attackerUid, assignment.amount);
        continue;
      }
      const key = `${assignment.attackerUid}\u0000${assignment.blockerUid}`;
      if (!attackerMap.has(assignment.attackerUid) ||
        !blockerMap.has(assignment.blockerUid) ||
        !declaredPairs.has(key) ||
        !Number.isInteger(assignment.amount) || assignment.amount < 0 || damageByPair.has(key)) {
        return { legal: false, reason: 'La asignación de daño no es válida.' };
      }
      damageByPair.set(key, assignment.amount);
    }

    const creatureDamage = [];
    const playerDamage = [];
    const lifeGainByPlayer = new Map();
    const recordCreatureDamage = (source, target, amount) => {
      if (amount <= 0 || hasProtectionFrom(target, source)) return;
      const dealt = {
        controllerId: controllerId(target),
        creatureUid: target.uid,
        amount,
        deathtouch: hasKeyword(source, 'deathtouch|toque mortal'),
      };
      creatureDamage.push(dealt);
      if (hasKeyword(source, 'lifelink|vínculo vital')) {
        const sourceControllerId = controllerId(source);
        lifeGainByPlayer.set(sourceControllerId,
          (lifeGainByPlayer.get(sourceControllerId) || 0) + amount);
      }
    };
    for (const attacker of attackerMap.values()) {
      if (!dealsDamageInStep(attacker, damageStep)) {
        if ([...damageByPair.keys()].some((key) => key.startsWith(`${attacker.uid}\u0000`)) ||
          playerDamageByAttacker.has(attacker.uid)) {
          return { legal: false, reason: 'Esta criatura no asigna daño en este paso de combate.' };
        }
        continue;
      }
      const power = Math.max(0, this.getPower(attacker) ?? 0);
      const declaredBlockers = assignmentsByAttacker.get(attacker.uid) || [];
      const currentBlockers = declaredBlockers
        .map((uid) => blockerMap.get(uid))
        .filter(Boolean);
      if (!blocked.has(attacker.uid)) {
        if (declaredBlockers.length || playerDamageByAttacker.has(attacker.uid)) {
          return { legal: false, reason: 'Un atacante con bloqueadoras debe conservar su estado de bloqueado.' };
        }
        if (power > 0) {
          playerDamage.push({ playerId: defendingPlayerId, amount: power, sourceUid: attacker.uid });
          if (hasKeyword(attacker, 'lifelink|vínculo vital')) {
            lifeGainByPlayer.set(attackerPlayerId, (lifeGainByPlayer.get(attackerPlayerId) || 0) + power);
          }
        }
        continue;
      }
      const hasTrample = hasKeyword(attacker, 'trample|arrollar');
      if (!currentBlockers.length) {
        const amount = playerDamageByAttacker.get(attacker.uid);
        if (!hasTrample && amount !== undefined) {
          return { legal: false, reason: 'Un atacante bloqueado sin arrollar no puede dañar al jugador.' };
        }
        if (hasTrample && (amount ?? 0) !== power) {
          return { legal: false, reason: `Debes asignar los ${power} puntos de daño de ${attacker.card.name}.` };
        }
        if (amount > 0) {
          playerDamage.push({ playerId: defendingPlayerId, amount, sourceUid: attacker.uid });
          if (hasKeyword(attacker, 'lifelink|vínculo vital')) {
            lifeGainByPlayer.set(attackerPlayerId, (lifeGainByPlayer.get(attackerPlayerId) || 0) + amount);
          }
        }
        continue;
      }

      const declaredCurrentBlockers = new Set(currentBlockers.map((blocker) => blocker.uid));
      const rawOrder = blockerOrder?.[attacker.uid] || declaredBlockers;
      if (rawOrder.some((uid) => !declaredBlockers.includes(uid))) {
        return { legal: false, reason: 'El orden de bloqueadoras no es válido.' };
      }
      const orderedIds = rawOrder.filter((uid) => declaredCurrentBlockers.has(uid));
      if (orderedIds.length !== currentBlockers.length || new Set(orderedIds).size !== orderedIds.length) {
        return { legal: false, reason: 'El orden de bloqueadoras no es válido.' };
      }

      let assignedTotal = 0;
      let priorDamageIsLethal = true;
      for (const blockerUid of orderedIds) {
        const key = `${attacker.uid}\u0000${blockerUid}`;
        if (!damageByPair.has(key)) return { legal: false, reason: 'Falta asignar daño a una bloqueadora.' };
        const amount = damageByPair.get(key);
        const blocker = blockerMap.get(blockerUid);
        if (amount > 0 && !priorDamageIsLethal) {
          return { legal: false, reason: 'Debes asignar daño letal a las bloqueadoras anteriores primero.' };
        }
        assignedTotal += amount;
        recordCreatureDamage(attacker, blocker, amount);
        const lethal = lethalDamageRequired(blocker, attacker);
        if (amount < lethal) priorDamageIsLethal = false;
      }
      const playerAmount = playerDamageByAttacker.get(attacker.uid) || 0;
      if (!hasTrample && playerDamageByAttacker.has(attacker.uid)) {
        return { legal: false, reason: 'Un atacante bloqueado sin arrollar no puede dañar al jugador.' };
      }
      if (playerAmount > 0 && !priorDamageIsLethal) {
        return { legal: false, reason: 'Debes asignar daño letal a todas las bloqueadoras antes de dañar al jugador.' };
      }
      assignedTotal += playerAmount;
      if (assignedTotal !== power) {
        return { legal: false, reason: `Debes asignar los ${power} puntos de daño de ${attacker.card.name}.` };
      }
      if (playerAmount > 0) {
        playerDamage.push({ playerId: defendingPlayerId, amount: playerAmount, sourceUid: attacker.uid });
        if (hasKeyword(attacker, 'lifelink|vínculo vital')) {
          lifeGainByPlayer.set(attackerPlayerId,
            (lifeGainByPlayer.get(attackerPlayerId) || 0) + playerAmount);
        }
      }
    }

    for (const assignment of blockerAssignments) {
      const blocker = blockerMap.get(assignment.blockerUid);
      const attacker = attackerMap.get(assignment.attackerUid);
      if (!blocker || !attacker || !dealsDamageInStep(blocker, damageStep)) continue;
      const amount = Math.max(0, this.getPower(blocker) ?? 0);
      recordCreatureDamage(blocker, attacker, amount);
    }

    return {
      legal: true,
      result: {
        combatId,
        attackerPlayerId,
        defendingPlayerId,
        playerDamage,
        creatureDamage,
        lifeGain: [...lifeGainByPlayer].map(([playerId, amount]) => ({ playerId, amount })),
        damageStep,
        blockedAttackerUids: [...blocked],
      },
    };
  }

  static applyDamage(state, playerId, result) {
    if (!result || !Array.isArray(result.playerDamage) || !Array.isArray(result.creatureDamage) ||
      (result.lifeGain !== undefined && !Array.isArray(result.lifeGain)) ||
      result.playerDamage.some((damage) => !damage || typeof damage.playerId !== 'string' ||
        !Number.isInteger(damage.amount) || damage.amount < 0) ||
      result.creatureDamage.some((damage) => !damage || typeof damage.controllerId !== 'string' ||
        typeof damage.creatureUid !== 'string' || !Number.isInteger(damage.amount) || damage.amount < 0) ||
      (result.lifeGain || []).some((gain) => !gain || typeof gain.playerId !== 'string' ||
        !Number.isInteger(gain.amount) || gain.amount < 0)) {
      throw new TypeError('El resultado del combate no es válido.');
    }

    for (const damage of result.playerDamage) {
      if (damage.playerId === playerId) state.life -= damage.amount;
    }
    for (const damage of result.creatureDamage) {
      if (damage.controllerId !== playerId || damage.amount === 0) continue;
      const permanent = state.battlefield.find((item) => item.uid === damage.creatureUid);
      if (permanent) {
        permanent.damageMarked = (permanent.damageMarked || 0) + damage.amount;
        if (damage.deathtouch) permanent.deathtouchDamageMarked = true;
      }
    }
    for (const gain of result.lifeGain || []) {
      if (gain.playerId === playerId) state.life += gain.amount;
    }

    const destroyed = [];
    for (let index = state.battlefield.length - 1; index >= 0; index -= 1) {
      const permanent = state.battlefield[index];
      if (!isCreature(permanent)) continue;
      const toughness = this.getToughness(permanent);
      if (toughness === null) continue;
      const hasLethalDamage = (permanent.damageMarked || 0) >= toughness ||
        permanent.deathtouchDamageMarked;
      if (toughness > 0 && (!hasLethalDamage || hasKeyword(permanent, 'indestructible'))) {
        continue;
      }
      state.battlefield.splice(index, 1);
      state.graveyard.push({ uid: permanent.uid, card: permanent.card });
      destroyed.push(permanent.uid);
    }
    return destroyed;
  }
}
