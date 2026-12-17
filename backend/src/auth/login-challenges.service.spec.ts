import type { PrismaService } from '../common/prisma/prisma.service';
import {
  canEverResend,
  codeExpiryOf,
  isChallengeUsable,
  LoginChallengesService,
  resendAvailableAtOf,
  type ChallengeState,
} from './login-challenges.service';
import { mfaCodeMatches } from './mfa-code';
import { hashToken } from './sessions.service';

const NOW = new Date('2026-12-17T03:00:00.000Z');
const at = (ms: number) => new Date(NOW.getTime() + ms);

const state = (over: Partial<ChallengeState> = {}): ChallengeState => ({
  attempts: 0,
  resendCount: 0,
  lastSentAt: NOW,
  expiresAt: codeExpiryOf(NOW),
  consumedAt: null,
  ...over,
});

describe('challenge timing (fixed clock)', () => {
  it('a code expires 10 minutes after it was sent; resend opens 60 seconds after', () => {
    expect(codeExpiryOf(NOW)).toEqual(at(10 * 60_000));
    expect(resendAvailableAtOf(NOW)).toEqual(at(60_000));
  });

  it('usable until one millisecond before the expiry, not at the expiry', () => {
    expect(isChallengeUsable(state(), at(10 * 60_000 - 1))).toBe(true);
    expect(isChallengeUsable(state(), at(10 * 60_000))).toBe(false);
  });

  it('not usable once consumed or after 5 attempts (4 is still fine)', () => {
    expect(isChallengeUsable(state({ consumedAt: NOW }), NOW)).toBe(false);
    expect(isChallengeUsable(state({ attempts: 4 }), NOW)).toBe(true);
    expect(isChallengeUsable(state({ attempts: 5 }), NOW)).toBe(false);
  });

  it('resend allowed up to 5 times per challenge', () => {
    expect(canEverResend(state({ resendCount: 4 }), NOW)).toBe(true);
    expect(canEverResend(state({ resendCount: 5 }), NOW)).toBe(false);
    expect(canEverResend(state({ consumedAt: NOW }), NOW)).toBe(false);
  });
});

describe('LoginChallengesService', () => {
  function setup() {
    const loginChallenge = {
      create: jest.fn(async () => ({ id: 'ch-1' })),
      updateMany: jest.fn(async () => ({ count: 1 })),
      deleteMany: jest.fn(async () => ({ count: 1 })),
      findUnique: jest.fn(async () => null),
    };
    const $queryRaw = jest.fn(async () => []);
    const service = new LoginChallengesService({
      loginChallenge,
      $queryRaw,
    } as unknown as PrismaService);
    return { service, loginChallenge, $queryRaw };
  }

  it('create stores hashes only: the challengeId and the code never appear in the row', async () => {
    const t = setup();
    const created = await t.service.create('u1', { device: 'Pixel', ip: '203.0.113.9' }, NOW);
    expect(created).toEqual({
      id: 'ch-1',
      challengeId: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      code: expect.stringMatching(/^[0-9]{6}$/),
      expiresAt: at(10 * 60_000),
      resendAvailableAt: at(60_000),
    });
    const { data } = (
      t.loginChallenge.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }]
    )[0];
    expect(data).toMatchObject({
      tokenHash: hashToken(created.challengeId),
      userId: 'u1',
      lastSentAt: NOW,
      expiresAt: at(10 * 60_000),
      device: 'Pixel',
      ip: '203.0.113.9',
    });
    expect(mfaCodeMatches(created.code, data.codeSalt as string, data.codeHash as string)).toBe(
      true,
    );
    const stored = JSON.stringify(data);
    expect(stored).not.toContain(created.challengeId);
    expect(stored).not.toContain(`"${created.code}"`);
  });

  it('reserveAttempt / findForResend skip the database for empty or oversized ids', async () => {
    const t = setup();
    expect(await t.service.reserveAttempt('', NOW)).toBeNull();
    expect(await t.service.reserveAttempt('x'.repeat(129), NOW)).toBeNull();
    expect(await t.service.findForResend('')).toBeNull();
    expect(t.$queryRaw).not.toHaveBeenCalled();
    expect(t.loginChallenge.findUnique).not.toHaveBeenCalled();
  });

  it('reserveAttempt maps the returned row', async () => {
    const t = setup();
    t.$queryRaw.mockResolvedValueOnce([
      { id: 'ch-1', user_id: 'u1', code_hash: 'h', code_salt: 's', attempts: 2 },
    ] as never);
    expect(await t.service.reserveAttempt('tok', NOW)).toEqual({
      id: 'ch-1',
      userId: 'u1',
      codeHash: 'h',
      codeSalt: 's',
      attempts: 2,
    });
  });

  it('consume is conditional on the compared code, unused and unexpired', async () => {
    const t = setup();
    expect(await t.service.consume('ch-1', 'hash', NOW)).toBe(true);
    expect(t.loginChallenge.updateMany).toHaveBeenCalledWith({
      where: { id: 'ch-1', codeHash: 'hash', consumedAt: null, expiresAt: { gt: NOW } },
      data: { consumedAt: NOW },
    });
    t.loginChallenge.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await t.service.consume('ch-1', 'hash', NOW)).toBe(false);
  });

  it('rotateCode re-checks cooldown and limits in the write; new code, attempts 0, new expiry', async () => {
    const t = setup();
    const sentAt = at(-61_000);
    const sent = await t.service.rotateCode('ch-1', sentAt, NOW);
    expect(sent).toEqual({
      code: expect.stringMatching(/^[0-9]{6}$/),
      expiresAt: at(10 * 60_000),
      resendAvailableAt: at(60_000),
    });
    const [args] = t.loginChallenge.updateMany.mock.calls[0] as unknown as [
      { where: Record<string, unknown>; data: Record<string, unknown> },
    ];
    expect(args.where).toEqual({
      id: 'ch-1',
      lastSentAt: sentAt,
      consumedAt: null,
      expiresAt: { gt: NOW },
      attempts: { lt: 5 },
      resendCount: { lt: 5 },
      AND: [{ lastSentAt: { lte: at(-60_000) } }],
    });
    expect(args.data).toMatchObject({
      attempts: 0,
      resendCount: { increment: 1 },
      lastSentAt: NOW,
    });
    expect(
      mfaCodeMatches(sent!.code, args.data.codeSalt as string, args.data.codeHash as string),
    ).toBe(true);

    t.loginChallenge.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await t.service.rotateCode('ch-1', sentAt, NOW)).toBeNull();
  });
});
