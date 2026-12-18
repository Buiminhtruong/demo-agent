import type { Request } from 'express';
import type { AuthenticatedRequest, AuthUser } from '../permissions/current-user';
import type { PermissionsService } from '../permissions/permissions.service';
import { bearerTokenOf, SessionCurrentUserResolver } from './session-current-user.resolver';
import type { SessionsService } from './sessions.service';

const USER: AuthUser = { id: 'u1', role: 'staff', facilityId: 'f1', regionId: 'r1' };

function setup(opts: { sessionUser?: string | null; authUser?: AuthUser | null } = {}) {
  const sessions = {
    findLiveSession: jest.fn(async () => {
      const userId = opts.sessionUser === undefined ? 'u1' : opts.sessionUser;
      return userId ? { id: 's1', userId } : null;
    }),
  };
  const permissions = {
    loadAuthUser: jest.fn(async () => (opts.authUser === undefined ? USER : opts.authUser)),
  };
  const resolver = new SessionCurrentUserResolver(
    sessions as unknown as SessionsService,
    permissions as unknown as PermissionsService,
  );
  const req = (headers: Record<string, string>) => ({ headers }) as unknown as Request;
  return { resolver, sessions, permissions, req };
}

describe('bearerTokenOf', () => {
  it.each([
    ['Bearer abc_DEF-123', 'abc_DEF-123'],
    ['bearer abc', 'abc'],
    ['BEARER abc', 'abc'],
  ])('%s → token', (header, token) => {
    expect(bearerTokenOf(header)).toBe(token);
  });

  it.each([
    [undefined],
    [''],
    ['Bearer'],
    ['Bearer '],
    ['Basic abc'],
    ['Token abc'],
    ['Bearer  abc'],
    ['Bearer abc def'],
    ['Bearer abc='],
    ['Bearer abc\n'],
    [`Bearer ${'a'.repeat(257)}`],
  ])('%j → null', (header) => {
    expect(bearerTokenOf(header as string | undefined)).toBeNull();
  });

  it('an array of headers → null', () => {
    expect(bearerTokenOf(['Bearer a', 'Bearer b'])).toBeNull();
  });
});

describe('SessionCurrentUserResolver', () => {
  it('live session → AuthUser from loadAuthUser, token attached to the request', async () => {
    const t = setup();
    const req = t.req({ authorization: 'Bearer tok' });
    await expect(t.resolver.resolve(req)).resolves.toEqual(USER);
    expect(t.sessions.findLiveSession).toHaveBeenCalledWith('tok');
    expect(t.permissions.loadAuthUser).toHaveBeenCalledWith('u1');
    expect((req as AuthenticatedRequest).sessionToken).toBe('tok');
  });

  it('no Authorization header → null without touching the database', async () => {
    const t = setup();
    await expect(t.resolver.resolve(t.req({}))).resolves.toBeNull();
    expect(t.sessions.findLiveSession).not.toHaveBeenCalled();
  });

  it('ignores self-declared identity headers', async () => {
    const t = setup();
    const req = t.req({ 'x-user-id': 'u1', 'x-e2e-employee-code': 'T-HQ-01' });
    await expect(t.resolver.resolve(req)).resolves.toBeNull();
  });

  it('unknown / revoked / expired session → null', async () => {
    const t = setup({ sessionUser: null });
    await expect(t.resolver.resolve(t.req({ authorization: 'Bearer tok' }))).resolves.toBeNull();
    expect(t.permissions.loadAuthUser).not.toHaveBeenCalled();
  });

  it('session of a user who is now locked / retired → null, token not attached', async () => {
    const t = setup({ authUser: null });
    const req = t.req({ authorization: 'Bearer tok' });
    await expect(t.resolver.resolve(req)).resolves.toBeNull();
    expect((req as AuthenticatedRequest).sessionToken).toBeUndefined();
  });

  describe('resolveToken (shared with the realtime handshake)', () => {
    it('live session of an active user → user and session id', async () => {
      const t = setup();
      await expect(t.resolver.resolveToken('tok')).resolves.toEqual({
        user: USER,
        sessionId: 's1',
      });
      expect(t.sessions.findLiveSession).toHaveBeenCalledWith('tok');
      expect(t.permissions.loadAuthUser).toHaveBeenCalledWith('u1');
    });

    it('dead session → null without loading the user', async () => {
      const t = setup({ sessionUser: null });
      await expect(t.resolver.resolveToken('tok')).resolves.toBeNull();
      expect(t.permissions.loadAuthUser).not.toHaveBeenCalled();
    });

    it('user now locked / retired → null', async () => {
      const t = setup({ authUser: null });
      await expect(t.resolver.resolveToken('tok')).resolves.toBeNull();
    });
  });
});
