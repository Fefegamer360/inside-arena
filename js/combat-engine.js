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
    return power + Math.max(0, Number.isInteger(permanent.counters) ? permanent.counters : 0) +
      temporaryModifierTotal(permanent, 'power');
  }

  static getToughness(permanent) {
    const toughness = numericStat(permanent?.card?.toughness);
    if (toughness === null) return null;
    return toughness + Math.max(0, Number.isInteger(permanent.counters) ? permanent.counters : 0) +
      temporaryModifierTotal(permanent, 'toughness');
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
      if (blocker.attacking || blocker.blocking) {
        return { legal: false, reason: 'Una criatura no puede atacar y bloquear simultáneamente.' };
      }
      if (blocker.uid === attacker.uid) {
        return { legal: false, reason: 'Una criatura no puede bloquearse a sí misma.' };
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

  static defaultDamageAssignments({ attackers, blockers, blockerAssignments, blockerOrder }) {
    const attackerMap = byUid(attackers);
    const blockerMap = byUid(blockers);
    const damageAssignments = [];
    for (const attacker of attackers) {
      const assigned = blockerAssignments
        .filter((entry) => entry.attackerUid === attacker.uid)
        .map((entry) => blockerMap.get(entry.blockerUid))
        .filter(Boolean);
      if (!assigned.length) continue;

      const orderedIds = blockerOrder?.[attacker.uid] || assigned.map((blocker) => blocker.uid);
      const ordered = orderedIds.map((uid) => blockerMap.get(uid)).filter(Boolean);
      let damageLeft = Math.max(0, this.getPower(attacker) ?? 0);
      for (let index = 0; index < ordered.length; index += 1) {
        const blocker = ordered[index];
        const lethal = Math.max(0, (this.getToughness(blocker) ?? 0) - (blocker.damageMarked || 0));
        const remainingTargets = ordered.length - index - 1;
        const minimum = remainingTargets ? lethal : 0;
        const amount = Math.min(damageLeft, Math.max(minimum, index === ordered.length - 1 ? damageLeft : lethal));
        damageAssignments.push({
          attackerUid: attacker.uid,
          blockerUid: blocker.uid,
          amount,
        });
        damageLeft -= amount;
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
  }) {
    if (!combatId || !attackerPlayerId || !defendingPlayerId || attackerPlayerId === defendingPlayerId) {
      return { legal: false, reason: 'La partida no tiene jugadores de combate válidos.' };
    }
    if (!Array.isArray(attackers) || !Array.isArray(blockers) ||
      !Array.isArray(blockerAssignments) || !Array.isArray(blockedAttackerUids) ||
      !Array.isArray(damageAssignments)) {
      return { legal: false, reason: 'El estado de combate está incompleto.' };
    }

    const attackerMap = byUid(attackers.filter((permanent) =>
      permanent.attacking && controllerId(permanent) === attackerPlayerId));
    const blockerMap = byUid(blockers.filter((permanent) =>
      isCreature(permanent) && controllerId(permanent) === defendingPlayerId));
    const blocked = new Set(blockedAttackerUids);
    const assignmentsByAttacker = new Map();
    const damageByPair = new Map();

    const assignedBlockers = new Set();
    const declaredPairs = new Set();
    for (const assignment of blockerAssignments) {
      const blocker = blockerMap.get(assignment.blockerUid);
      if (!attackerMap.has(assignment.attackerUid) ||
        attackerMap.get(assignment.attackerUid).uid === assignment.blockerUid) {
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
      if (!assignmentsByAttacker.has(assignment.attackerUid)) {
        assignmentsByAttacker.set(assignment.attackerUid, []);
      }
      assignmentsByAttacker.get(assignment.attackerUid).push(assignment.blockerUid);
    }
    for (const assignment of damageAssignments) {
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
    for (const attacker of attackerMap.values()) {
      const power = Math.max(0, this.getPower(attacker) ?? 0);
      const declaredBlockers = assignmentsByAttacker.get(attacker.uid) || [];
      const currentBlockers = declaredBlockers
        .map((uid) => blockerMap.get(uid))
        .filter(Boolean);
      if (!blocked.has(attacker.uid)) {
        if (declaredBlockers.length) {
          return { legal: false, reason: 'Un atacante con bloqueadoras debe conservar su estado de bloqueado.' };
        }
        if (power > 0) playerDamage.push({ playerId: defendingPlayerId, amount: power });
        continue;
      }
      if (!currentBlockers.length) continue;

      const orderedIds = (blockerOrder?.[attacker.uid] || declaredBlockers)
        .filter((uid) => blockerMap.has(uid) && declaredBlockers.includes(uid));
      if (orderedIds.length !== currentBlockers.length || new Set(orderedIds).size !== orderedIds.length) {
        return { legal: false, reason: 'El orden de bloqueadoras no es válido.' };
      }

      let assignedTotal = 0;
      for (const blockerUid of orderedIds) {
        const key = `${attacker.uid}\u0000${blockerUid}`;
        if (!damageByPair.has(key)) return { legal: false, reason: 'Falta asignar daño a una bloqueadora.' };
        const amount = damageByPair.get(key);
        assignedTotal += amount;
        if (amount > 0) creatureDamage.push({ controllerId: defendingPlayerId, creatureUid: blockerUid, amount });
      }
      if (assignedTotal !== power) {
        return { legal: false, reason: `Debes asignar los ${power} puntos de daño de ${attacker.card.name}.` };
      }

      let priorDamageIsLethal = true;
      for (let index = 0; index < orderedIds.length; index += 1) {
        const blocker = blockerMap.get(orderedIds[index]);
        const amount = damageByPair.get(`${attacker.uid}\u0000${blocker.uid}`);
        if (amount > 0 && !priorDamageIsLethal) {
          return { legal: false, reason: 'Debes asignar daño letal a las bloqueadoras anteriores primero.' };
        }
        const lethal = Math.max(0, (this.getToughness(blocker) ?? 0) - (blocker.damageMarked || 0));
        if (amount < lethal) priorDamageIsLethal = false;
      }
    }

    for (const assignment of blockerAssignments) {
      const blocker = blockerMap.get(assignment.blockerUid);
      const attacker = attackerMap.get(assignment.attackerUid);
      if (!blocker || !attacker) continue;
      const amount = Math.max(0, this.getPower(blocker) ?? 0);
      if (amount > 0) {
        creatureDamage.push({ controllerId: attackerPlayerId, creatureUid: attacker.uid, amount });
      }
    }

    return {
      legal: true,
      result: {
        combatId,
        attackerPlayerId,
        defendingPlayerId,
        playerDamage,
        creatureDamage,
        blockedAttackerUids: [...blocked],
      },
    };
  }

  static applyDamage(state, playerId, result) {
    if (!result || !Array.isArray(result.playerDamage) || !Array.isArray(result.creatureDamage)) {
      throw new TypeError('El resultado del combate no es válido.');
    }

    for (const damage of result.playerDamage) {
      if (damage.playerId === playerId) state.life -= damage.amount;
    }
    for (const damage of result.creatureDamage) {
      if (damage.controllerId !== playerId) continue;
      const permanent = state.battlefield.find((item) => item.uid === damage.creatureUid);
      if (permanent) permanent.damageMarked = (permanent.damageMarked || 0) + damage.amount;
    }

    const destroyed = [];
    for (let index = state.battlefield.length - 1; index >= 0; index -= 1) {
      const permanent = state.battlefield[index];
      if (!isCreature(permanent)) continue;
      const toughness = this.getToughness(permanent);
      if (toughness === null || (toughness > 0 && (permanent.damageMarked || 0) < toughness)) continue;
      state.battlefield.splice(index, 1);
      state.graveyard.push({ uid: permanent.uid, card: permanent.card });
      destroyed.push(permanent.uid);
    }
    return destroyed;
  }
}
