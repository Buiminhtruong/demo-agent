import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { PrismaClient } from '@prisma/client';
import { io, type Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { SessionsService } from '../src/auth/sessions.service';
import { APP_CONFIG, type AppConfig } from '../src/common/config/app-config';
import { REALTIME_RECHECK_MS } from '../src/realtime/realtime.gateway';

export interface RunningApp {
  app: INestApplication;
  url: string;
}

/** Starts the full app on a free port, with the Socket.IO Redis adapter like main.ts. */
export async function startApp(
  options: {
    recheckMs?: number;
    override?: (b: ReturnType<typeof Test.createTestingModule>) => void;
  } = {},
): Promise<RunningApp> {
  const builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.recheckMs !== undefined) {
    builder.overrideProvider(REALTIME_RECHECK_MS).useValue(options.recheckMs);
  }
  options.override?.(builder);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app, app.get<AppConfig>(APP_CONFIG));
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as { port: number };
  return { app, url: `http://127.0.0.1:${address.port}` };
}

/** A fresh live session token of an employee (no login flow: realtime only needs a session). */
export async function sessionTokenOf(
  app: INestApplication,
  prisma: PrismaClient,
  employeeCode: string,
): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({ where: { employeeCode } });
  const { token } = await app.get(SessionsService).create(user.id, { device: 'e2e', ip: null });
  return token;
}

export interface ConnectError {
  message: string;
  data?: { code?: string };
}

/** Connects (websocket only, no automatic reconnection); rejects with the connect_error. */
export function connect(url: string, auth: Record<string, unknown> | undefined): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(url, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      ...(auth ? { auth } : {}),
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err: Error & { data?: { code?: string } }) => {
      socket.close();
      reject({ message: err.message, data: err.data } satisfies ConnectError);
    });
  });
}

/** Resolves with the first `event` payload, or rejects after `ms`. */
export function nextEvent<T = unknown>(socket: Socket, event: string, ms = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No ${event} within ${ms} ms`)), ms);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

/** Resolves with the disconnect reason, or rejects after `ms`. */
export function disconnected(socket: Socket, ms = 1000): Promise<string> {
  if (!socket.connected) return Promise.resolve('already disconnected');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Still connected after ${ms} ms`)), ms);
    socket.once('disconnect', (reason) => {
      clearTimeout(timer);
      resolve(reason);
    });
  });
}

/** Collects every payload of `event` received by the socket. */
export function collect<T = unknown>(socket: Socket, event: string): T[] {
  const list: T[] = [];
  socket.on(event, (payload: T) => list.push(payload));
  return list;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Active staff without a lock date, excluding the shared test accounts. `skip` keeps a test file
 * that changes accounts (lock, password) off the ones other realtime files use.
 */
export async function freeStaffCodes(
  prisma: PrismaClient,
  count: number,
  skip = 0,
): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: {
      role: 'staff',
      status: 'active',
      lockDate: null,
      passwordChangeRequired: false,
      employeeCode: { startsWith: 'S-' },
    },
    orderBy: { employeeCode: 'desc' },
    skip,
    take: count,
    select: { employeeCode: true },
  });
  if (users.length < count) throw new Error('Not enough seed staff for the realtime tests');
  return users.map((u) => u.employeeCode);
}
