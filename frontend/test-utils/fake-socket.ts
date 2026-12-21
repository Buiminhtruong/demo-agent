/**
 * In-memory stand-in for a socket.io-client Socket (no network in tests). The test plays the
 * server: `serverEmit` delivers an event, `serverDisconnect` / `connectError` end the connection.
 */
type Handler = (...args: unknown[]) => void;

export interface FakeSocketOptions {
  auth?: ((cb: (data: Record<string, unknown>) => void) => void) | Record<string, unknown>;
  [key: string]: unknown;
}

export class FakeSocket {
  connected = false;
  /** false after a refused handshake or a server disconnect: no automatic reconnection. */
  active = true;
  /** `auth` sent with each connection attempt, in order. */
  readonly handshakes: Record<string, unknown>[] = [];
  readonly sent: unknown[][] = [];
  private readonly handlers = new Map<string, Set<Handler>>();
  private readonly anyHandlers = new Set<Handler>();

  constructor(
    readonly url: string,
    readonly opts: FakeSocketOptions,
  ) {
    this.attempt();
  }

  on(event: string, handler: Handler): this {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(handler);
    return this;
  }

  off(event: string, handler: Handler): this {
    this.handlers.get(event)?.delete(handler);
    return this;
  }

  onAny(handler: Handler): this {
    this.anyHandlers.add(handler);
    return this;
  }

  emit(...args: unknown[]): this {
    this.sent.push(args);
    return this;
  }

  connect(): this {
    this.active = true;
    this.attempt();
    return this;
  }

  disconnect(): this {
    this.active = false;
    if (this.connected) {
      this.connected = false;
      this.fire('disconnect', 'io client disconnect');
    }
    return this;
  }

  close(): this {
    return this.disconnect();
  }

  removeAllListeners(): this {
    this.handlers.clear();
    this.anyHandlers.clear();
    return this;
  }

  // --- test controls (the "server") ---

  /** Accepts the pending connection attempt. */
  accept(): void {
    this.connected = true;
    this.fire('connect');
  }

  serverEmit(event: string, payload: unknown): void {
    this.anyHandlers.forEach((h) => h(event, payload));
    this.fire(event, payload);
  }

  /** The network drops: socket.io would reconnect by itself (a new handshake). */
  drop(): void {
    this.connected = false;
    this.fire('disconnect', 'transport close');
    this.attempt();
  }

  /** The server closes the connection (no automatic reconnection). */
  serverDisconnect(): void {
    this.connected = false;
    this.active = false;
    this.fire('disconnect', 'io server disconnect');
  }

  /** Handshake refused by the server with `{ code }`. */
  connectError(code: string | undefined, active = false): void {
    this.active = active;
    const err = Object.assign(new Error(code ?? 'xhr poll error'), code ? { data: { code } } : {});
    this.fire('connect_error', err);
  }

  get lastHandshake(): Record<string, unknown> | undefined {
    return this.handshakes.at(-1);
  }

  private attempt(): void {
    const auth = this.opts.auth;
    if (typeof auth === 'function') auth((data) => this.handshakes.push(data));
    else this.handshakes.push(auth ?? {});
  }

  private fire(event: string, ...args: unknown[]): void {
    this.handlers.get(event)?.forEach((h) => h(...args));
  }
}

/** All sockets the fake `io` created, newest last. */
export const fakeSockets: FakeSocket[] = [];

export function fakeIo(url: string, opts: FakeSocketOptions = {}): FakeSocket {
  const socket = new FakeSocket(url, opts);
  fakeSockets.push(socket);
  return socket;
}

export function lastFakeSocket(): FakeSocket {
  const s = fakeSockets.at(-1);
  if (!s) throw new Error('No socket was created');
  return s;
}

export function resetFakeSockets(): void {
  fakeSockets.splice(0);
}
