import type { RealtimeTopic } from "./subscriptions/topics.js";

export type RealtimeMessageType =
  | "hello"
  | "event"
  | "subscribed"
  | "unsubscribed"
  | "error";

export interface RealtimeEnvelope<TPayload = unknown> {
  readonly type: RealtimeMessageType;
  readonly topic?: RealtimeTopic;
  readonly payload?: TPayload;
  readonly ts: string;
}

export interface RealtimeConnection {
  readonly id: string;
  send(message: RealtimeEnvelope): void;
  close?(code?: number, reason?: string): void;
}

export interface RealtimeConnectionLifecycleHooks {
  onConnected?(connectionId: string): void;
  onDisconnected?(connectionId: string): void;
  onSubscribed?(connectionId: string, topic: RealtimeTopic): void;
  onUnsubscribed?(connectionId: string, topic: RealtimeTopic): void;
}

export interface RealtimeServerOptions extends RealtimeConnectionLifecycleHooks {
  /**
   * Maximum number of topics a single client may subscribe to simultaneously.
   * Attempts beyond this limit receive an error envelope and are rejected.
   * Default: 100.
   */
  maxSubscriptionsPerClient?: number;
  /**
   * Largest inbound WebSocket message, in bytes. Larger frames are rejected by
   * `ws` and the connection is closed with code 1009 (Message Too Big).
   * Default: 64 KiB.
   */
  maxPayloadBytes?: number;
  /** API key clients must present, as resolved by `loadEnv()`. */
  apiKey?: string;
  /**
   * Runtime environment. In "production" connections are rejected when no
   * `apiKey` is configured. Default: `process.env.NODE_ENV`.
   */
  nodeEnv?: string;
}
