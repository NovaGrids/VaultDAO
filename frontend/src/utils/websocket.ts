/**
 * WebSocket utility for real-time communication
 * Handles connection, reconnection, and message handling
 */

export type WebSocketStatus = 'connecting' | 'connected' | 'disconnected' | 'error';

export interface WebSocketMessage {
  type: string;
  payload: unknown;
  timestamp: number;
  userId?: string;
}

export interface WebSocketConfig {
  url: string;
  reconnectInterval?: number;
  maxReconnectAttempts?: number;
  heartbeatInterval?: number;
  onConnect?: () => void;
  onDisconnect?: () => void;
  onError?: (error: Event) => void;
  onMessage?: (message: WebSocketMessage) => void;
}

export class WebSocketClient {
  private ws: WebSocket | null = null;
  private config: Required<WebSocketConfig>;
  private reconnectAttempts = 0;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  private messageHandlers: Map<string, Set<(payload: unknown) => void>> = new Map();
  private status: WebSocketStatus = 'disconnected';
  private statusListeners: Set<(status: WebSocketStatus) => void> = new Set();

  constructor(config: WebSocketConfig) {
    this.config = {
      reconnectInterval: 3000,
      maxReconnectAttempts: 10,
      heartbeatInterval: 30000,
      onConnect: () => {},
      onDisconnect: () => {},
      onError: () => {},
      onMessage: () => {},
      ...config,
    };
  }

  /**
   * Connect to WebSocket server
   */
  connect(): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      console.log('[WS] Already connected');
      return;
    }

    this.setStatus('connecting');
    console.log('[WS] Connecting to', this.config.url);

    try {
      this.ws = new WebSocket(this.config.url);
      this.setupEventHandlers();
    } catch (error) {
      console.error('[WS] Connection failed:', error);
      this.setStatus('error');
      this.scheduleReconnect();
    }
  }

  /**
   * Disconnect from WebSocket server
   */
  disconnect(): void {
    console.log('[WS] Disconnecting');
    
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }

    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    this.setStatus('disconnected');
    this.reconnectAttempts = 0;
  }

  /**
   * Send message to server
   */
  send(type: string, payload: unknown): void {
    if (this.ws?.readyState !== WebSocket.OPEN) {
      console.warn('[WS] Cannot send message, not connected');
      return;
    }

    const message: WebSocketMessage = {
      type,
      payload,
      timestamp: Date.now(),
    };

    try {
      this.ws.send(JSON.stringify(message));
    } catch (error) {
      console.error('[WS] Send failed:', error);
    }
  }

  /**
   * Subscribe to specific message type
   */
  on(type: string, handler: (payload: unknown) => void): () => void {
    if (!this.messageHandlers.has(type)) {
      this.messageHandlers.set(type, new Set());
    }

    this.messageHandlers.get(type)!.add(handler);

    // Return unsubscribe function
    return () => {
      const handlers = this.messageHandlers.get(type);
      if (handlers) {
        handlers.delete(handler);
        if (handlers.size === 0) {
          this.messageHandlers.delete(type);
        }
      }
    };
  }

  /**
   * Subscribe to connection status changes
   */
  onStatusChange(listener: (status: WebSocketStatus) => void): () => void {
    this.statusListeners.add(listener);
    
    // Return unsubscribe function
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /**
   * Get current connection status
   */
  getStatus(): WebSocketStatus {
    return this.status;
  }

  /**
   * Check if connected
   */
  isConnected(): boolean {
    return this.status === 'connected';
  }

  /**
   * Setup WebSocket event handlers
   */
  private setupEventHandlers(): void {
    if (!this.ws) return;

    this.ws.onopen = () => {
      console.log('[WS] Connected');
      this.setStatus('connected');
      this.reconnectAttempts = 0;
      this.config.onConnect();
      this.startHeartbeat();
    };

    this.ws.onclose = () => {
      console.log('[WS] Disconnected');
      this.setStatus('disconnected');
      this.config.onDisconnect();
      this.stopHeartbeat();
      this.scheduleReconnect();
    };

    this.ws.onerror = (error) => {
      console.error('[WS] Error:', error);
      this.setStatus('error');
      this.config.onError(error);
    };

    this.ws.onmessage = (event) => {
      try {
        const message: WebSocketMessage = JSON.parse(event.data);
        this.handleMessage(message);
      } catch (error) {
        console.error('[WS] Failed to parse message:', error);
      }
    };
  }

  /**
   * Handle incoming message
   */
  private handleMessage(message: WebSocketMessage): void {
    // Call global message handler
    this.config.onMessage(message);

    // Call type-specific handlers
    const handlers = this.messageHandlers.get(message.type);
    if (handlers) {
      handlers.forEach((handler) => {
        try {
          handler(message.payload);
        } catch (error) {
          console.error('[WS] Handler error:', error);
        }
      });
    }
  }

  /**
   * Schedule reconnection attempt
   */
  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= this.config.maxReconnectAttempts) {
      console.log('[WS] Max reconnect attempts reached');
      return;
    }

    this.reconnectAttempts++;
    const delay = this.config.reconnectInterval * Math.min(this.reconnectAttempts, 5);

    console.log(`[WS] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);

    this.reconnectTimeout = setTimeout(() => {
      this.connect();
    }, delay);
  }

  /**
   * Start heartbeat to keep connection alive
   */
  private startHeartbeat(): void {
    this.stopHeartbeat();

    this.heartbeatInterval = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.send('ping', {});
      }
    }, this.config.heartbeatInterval);
  }

  /**
   * Stop heartbeat
   */
  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  /**
   * Set connection status and notify listeners
   */
  private setStatus(status: WebSocketStatus): void {
    if (this.status !== status) {
      this.status = status;
      this.statusListeners.forEach((listener) => {
        try {
          listener(status);
        } catch (error) {
          console.error('[WS] Status listener error:', error);
        }
      });
    }
  }
}

/**
 * Create WebSocket client instance
 */
export function createWebSocketClient(config: WebSocketConfig): WebSocketClient {
  return new WebSocketClient(config);
}

if (import.meta.vitest) {
  const { describe, it, expect, beforeEach, afterEach, vi } = import.meta.vitest;

  class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    static instances: MockWebSocket[] = [];

    url: string;
    readyState = MockWebSocket.CONNECTING;
    sent: string[] = [];
    onopen: ((event: Event) => void) | null = null;
    onclose: ((event: CloseEvent) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;

    constructor(url: string) {
      this.url = url;
      MockWebSocket.instances.push(this);
    }

    send(data: string): void {
      this.sent.push(data);
    }

    close(): void {
      this.readyState = MockWebSocket.CLOSED;
      this.onclose?.(new Event('close') as CloseEvent);
    }

    simulateOpen(): void {
      this.readyState = MockWebSocket.OPEN;
      this.onopen?.(new Event('open'));
    }

    simulateClose(): void {
      this.readyState = MockWebSocket.CLOSED;
      this.onclose?.(new Event('close') as CloseEvent);
    }

    simulateMessage(message: WebSocketMessage): void {
      this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
    }
  }

  describe('WebSocketClient', () => {
    const originalWebSocket = globalThis.WebSocket;

    beforeEach(() => {
      vi.useFakeTimers();
      MockWebSocket.instances = [];
      (globalThis as unknown as { WebSocket: typeof MockWebSocket }).WebSocket = MockWebSocket;
    });

    afterEach(() => {
      vi.useRealTimers();
      (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket = originalWebSocket;
    });

    it('applies exponential backoff with a cap of 5x the reconnect interval', () => {
      const client = new WebSocketClient({
        url: 'ws://test',
        reconnectInterval: 1000,
        maxReconnectAttempts: 10,
      });

      client.connect();
      expect(MockWebSocket.instances).toHaveLength(1);

      const expectedDelays = [1000, 2000, 3000, 4000, 5000, 5000];

      for (const delay of expectedDelays) {
        MockWebSocket.instances[MockWebSocket.instances.length - 1].simulateClose();
        const countBefore = MockWebSocket.instances.length;
        vi.advanceTimersByTime(delay - 1);
        expect(MockWebSocket.instances).toHaveLength(countBefore);
        vi.advanceTimersByTime(1);
        expect(MockWebSocket.instances).toHaveLength(countBefore + 1);
      }

      client.disconnect();
    });

    it('stops reconnecting after maxReconnectAttempts', () => {
      const client = new WebSocketClient({
        url: 'ws://test',
        reconnectInterval: 1000,
        maxReconnectAttempts: 3,
      });

      client.connect();

      for (let i = 0; i < 3; i++) {
        MockWebSocket.instances[MockWebSocket.instances.length - 1].simulateClose();
        vi.advanceTimersByTime(1000 * (i + 1));
      }

      expect(MockWebSocket.instances).toHaveLength(4);

      MockWebSocket.instances[MockWebSocket.instances.length - 1].simulateClose();
      vi.advanceTimersByTime(60000);
      expect(MockWebSocket.instances).toHaveLength(4);

      client.disconnect();
    });

    it('notifies status listeners and message handlers', () => {
      const statuses: WebSocketStatus[] = [];
      const received: unknown[] = [];
      const client = new WebSocketClient({ url: 'ws://test' });

      client.onStatusChange((s) => statuses.push(s));
      client.on('chat', (payload) => received.push(payload));

      client.connect();
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();

      expect(statuses).toEqual(['connecting', 'connected']);
      expect(client.isConnected()).toBe(true);

      ws.simulateMessage({ type: 'chat', payload: { text: 'hi' }, timestamp: Date.now() });
      expect(received).toEqual([{ text: 'hi' }]);

      client.disconnect();
      expect(statuses).toEqual(['connecting', 'connected', 'disconnected']);
    });

    it('clears reconnect and heartbeat timers on disconnect', () => {
      const client = new WebSocketClient({
        url: 'ws://test',
        reconnectInterval: 1000,
        heartbeatInterval: 500,
      });

      client.connect();
      const ws = MockWebSocket.instances[0];
      ws.simulateOpen();

      vi.advanceTimersByTime(500);
      expect(ws.sent.some((m) => JSON.parse(m).type === 'ping')).toBe(true);

      ws.simulateClose();
      client.disconnect();

      const countAfterDisconnect = MockWebSocket.instances.length;
      vi.advanceTimersByTime(60000);
      expect(MockWebSocket.instances).toHaveLength(countAfterDisconnect);
    });

    it('delivers each incoming message exactly once across reconnect cycles', () => {
      const received: unknown[] = [];
      const client = new WebSocketClient({ url: 'ws://test', reconnectInterval: 1000 });

      client.on('chat', (payload) => received.push(payload));

      client.connect();
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateMessage({
        type: 'chat',
        payload: 'first',
        timestamp: Date.now(),
      });

      MockWebSocket.instances[0].simulateClose();
      vi.advanceTimersByTime(1000);
      expect(MockWebSocket.instances).toHaveLength(2);

      MockWebSocket.instances[1].simulateOpen();
      MockWebSocket.instances[1].simulateMessage({
        type: 'chat',
        payload: 'second',
        timestamp: Date.now(),
      });

      expect(received).toEqual(['first', 'second']);

      client.disconnect();
    });
  });
}
