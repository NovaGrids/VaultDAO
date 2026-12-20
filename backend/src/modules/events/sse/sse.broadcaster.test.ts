import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { EventSseBroadcaster } from './sse.broadcaster';

interface MockResponse extends EventEmitter {
  writableEnded: boolean;
  chunks: string[];
  write: (chunk: string) => boolean;
  end: () => void;
  flushHeaders?: () => void;
}

function createMockResponse(options: { throwOnWrite?: boolean; slow?: boolean } = {}): MockResponse {
  const res = new EventEmitter() as MockResponse;
  res.writableEnded = false;
  res.chunks = [];
  res.write = (chunk: string) => {
    if (options.throwOnWrite) {
      throw new Error('write failed');
    }
    res.chunks.push(chunk);
    return true;
  };
  res.end = () => {
    res.writableEnded = true;
  };
  return res;
}

describe('EventSseBroadcaster', () => {
  let broadcaster: EventSseBroadcaster;

  beforeEach(() => {
    broadcaster = new EventSseBroadcaster();
  });

  afterEach(() => {
    broadcaster.stop();
    mock.timers.reset();
  });

  it('fans out broadcast events to every connected client', () => {
    const clientA = createMockResponse();
    const clientB = createMockResponse();
    const clientC = createMockResponse();

    broadcaster.addClient(clientA as any);
    broadcaster.addClient(clientB as any);
    broadcaster.addClient(clientC as any);

    broadcaster.broadcast('event-1', { hello: 'world' });

    for (const client of [clientA, clientB, clientC]) {
      assert.equal(client.chunks.length, 1);
      assert.match(client.chunks[0], /event: event-1/);
      assert.match(client.chunks[0], /"hello":"world"/);
    }
  });

  it('filters events by topic when a topic is provided', () => {
    const clientA = createMockResponse();
    const clientB = createMockResponse();

    broadcaster.addClient(clientA as any, 'topic-a');
    broadcaster.addClient(clientB as any, 'topic-b');

    broadcaster.broadcast('event-1', { value: 1 }, 'topic-a');

    assert.equal(clientA.chunks.length, 1);
    assert.match(clientA.chunks[0], /event: event-1/);
    assert.equal(clientB.chunks.length, 0);
  });

  it('removes disconnected clients on close and does not leak memory', () => {
    const clientA = createMockResponse();
    const clientB = createMockResponse();

    broadcaster.addClient(clientA as any);
    broadcaster.addClient(clientB as any);

    assert.equal(broadcaster.getClientCount(), 2);

    clientA.emit('close');

    assert.equal(broadcaster.getClientCount(), 1);

    broadcaster.broadcast('event-2', { value: 2 });

    assert.equal(clientA.chunks.length, 0);
    assert.equal(clientB.chunks.length, 1);
  });

  it('sends heartbeat frames on an interval using fake timers', () => {
    mock.timers.enable({ apis: ['setInterval'] });

    const client = createMockResponse();
    broadcaster.addClient(client as any);

    mock.timers.tick(15_000);

    assert.ok(client.chunks.length >= 1);
    assert.match(client.chunks[0], /heartbeat|:\s*keep-alive|:\s*\n/);
  });

  it('does not let a slow or throwing client block others', () => {
    const healthy = createMockResponse();
    const throwing = createMockResponse({ throwOnWrite: true });

    broadcaster.addClient(throwing as any);
    broadcaster.addClient(healthy as any);

    assert.doesNotThrow(() => {
      broadcaster.broadcast('event-3', { value: 3 });
    });

    assert.equal(healthy.chunks.length, 1);
    assert.match(healthy.chunks[0], /event: event-3/);
  });

  it('cleans up all clients and timers on stop()', () => {
    mock.timers.enable({ apis: ['setInterval'] });

    const clientA = createMockResponse();
    const clientB = createMockResponse();

    broadcaster.addClient(clientA as any);
    broadcaster.addClient(clientB as any);

    assert.equal(broadcaster.getClientCount(), 2);

    broadcaster.stop();

    assert.equal(broadcaster.getClientCount(), 0);

    broadcaster.broadcast('event-4', { value: 4 });
    assert.equal(clientA.chunks.length, 0);
    assert.equal(clientB.chunks.length, 0);

    mock.timers.tick(30_000);
    assert.equal(clientA.chunks.length, 0);
    assert.equal(clientB.chunks.length, 0);
  });
});