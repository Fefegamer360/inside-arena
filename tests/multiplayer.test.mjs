import assert from 'node:assert/strict';
import test from 'node:test';
import { Multiplayer } from '../js/multiplayer.js';

class FakeConnection {
  constructor(peer, id) {
    this.peer = peer;
    this.id = id;
    this.open = true;
    this.handlers = new Map();
  }

  on(event, handler) {
    this.handlers.set(event, handler);
  }

  close() {
    this.open = false;
    this.handlers.get('close')?.();
  }
}

function createMultiplayer(peerId) {
  const multiplayer = Object.create(Multiplayer.prototype);
  multiplayer.peer = { id: peerId };
  multiplayer.connections = new Map();
  multiplayer.outgoingConnections = new WeakSet();
  multiplayer.remoteStates = new Map();
  multiplayer.onOpponentDisconnected = () => assert.fail('A replaced connection is still current');
  multiplayer.onTurnControl = () => assert.fail('A replaced connection cleared turn control');
  multiplayer.log = () => {};
  return multiplayer;
}

test('simultaneous connections settle on the same connection at both peers', () => {
  const lowerId = createMultiplayer('peer-a');
  const higherId = createMultiplayer('peer-b');
  const aToBAtA = new FakeConnection('peer-b', 'a-to-b');
  const aToBAtB = new FakeConnection('peer-a', 'a-to-b');
  const bToAAtA = new FakeConnection('peer-b', 'b-to-a');
  const bToAAtB = new FakeConnection('peer-a', 'b-to-a');

  lowerId.setupConnection(bToAAtA);
  lowerId.outgoingConnections.add(aToBAtA);
  lowerId.setupConnection(aToBAtA);

  higherId.setupConnection(aToBAtB);
  higherId.outgoingConnections.add(bToAAtB);
  higherId.setupConnection(bToAAtB);

  assert.equal(lowerId.connections.get('peer-b'), aToBAtA);
  assert.equal(higherId.connections.get('peer-a'), aToBAtB);
  assert.equal(bToAAtA.open, false);
  assert.equal(bToAAtB.open, false);
});
