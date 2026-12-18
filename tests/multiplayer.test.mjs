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
  multiplayer.connectionTimeouts = new Map();
  multiplayer.openConnections = new WeakSet();
  multiplayer.connectionTimeoutMs = 15_000;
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

test('a connection attempt that times out is removed so the player can retry', async () => {
  const multiplayer = createMultiplayer('peer-a');
  multiplayer.connectionTimeoutMs = 5;
  const firstAttempt = new FakeConnection('peer-b', 'first-attempt');
  firstAttempt.open = false;
  const retry = new FakeConnection('peer-b', 'retry');
  retry.open = false;
  const attempts = [firstAttempt, retry];
  multiplayer.peer.connect = () => attempts.shift();

  multiplayer.connectToPeer('peer-b');
  assert.equal(multiplayer.connections.get('peer-b'), firstAttempt);
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(multiplayer.connections.has('peer-b'), false);
  assert.equal(firstAttempt.open, false);

  multiplayer.connectToPeer('peer-b');
  assert.equal(multiplayer.connections.get('peer-b'), retry);
  retry.close();
  assert.equal(multiplayer.connections.has('peer-b'), false);
});

test('a failed pending connection is removed immediately and permits another attempt', () => {
  const multiplayer = createMultiplayer('peer-a');
  const failed = new FakeConnection('peer-b', 'failed');
  failed.open = false;
  const retry = new FakeConnection('peer-b', 'retry');
  retry.open = false;
  const attempts = [failed, retry];
  multiplayer.peer.connect = () => attempts.shift();

  multiplayer.connectToPeer('peer-b');
  failed.handlers.get('error')({ message: 'peer unavailable' });
  assert.equal(multiplayer.connections.has('peer-b'), false);

  multiplayer.connectToPeer('peer-b');
  assert.equal(multiplayer.connections.get('peer-b'), retry);
  retry.close();
});

test('closing one peer does not reset turn control while another peer remains connected', () => {
  const multiplayer = createMultiplayer('peer-a');
  const first = new FakeConnection('peer-b', 'first');
  const second = new FakeConnection('peer-c', 'second');
  multiplayer.turnControl = { turnOrder: ['peer-a', 'peer-b', 'peer-c'], activePlayerId: 'peer-a', turnNumber: 1 };
  multiplayer.onOpponentDisconnected = () => {};
  multiplayer.connections.set('peer-b', first);
  multiplayer.connections.set('peer-c', second);

  multiplayer.removeConnection(first);
  assert.equal(multiplayer.connections.get('peer-c'), second);
  assert.equal(multiplayer.turnControl.activePlayerId, 'peer-a');
});
