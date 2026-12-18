import { ROLES, type Role } from '@shisetsu/shared';
import {
  generateMfaCode,
  hashMfaCode,
  isTwoFactorRequired,
  mfaCodeMatches,
  newCodeSalt,
} from './mfa-code';

describe('generateMfaCode', () => {
  it('asks for an integer in [0, 1_000_000) and pads to 6 digits', () => {
    const random = jest.fn(() => 42);
    expect(generateMfaCode(random)).toBe('000042');
    expect(random).toHaveBeenCalledWith(0, 1_000_000);
    expect(generateMfaCode(() => 0)).toBe('000000');
    expect(generateMfaCode(() => 999_999)).toBe('999999');
  });

  it('uses the CSPRNG by default and always returns 6 digits', () => {
    const codes = Array.from({ length: 200 }, () => generateMfaCode());
    expect(codes.every((c) => /^[0-9]{6}$/.test(c))).toBe(true);
    expect(new Set(codes).size).toBeGreaterThan(150);
  });
});

describe('code hashing', () => {
  it('salts are random 32-byte hex strings', () => {
    const a = newCodeSalt();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(newCodeSalt()).not.toBe(a);
  });

  it('the same code hashes differently under different salts and never contains the code', () => {
    const code = '123456';
    const h1 = hashMfaCode(code, newCodeSalt());
    const h2 = hashMfaCode(code, newCodeSalt());
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).not.toBe(h2);
    expect(h1).not.toContain(code);
  });

  it('matches only the right code under the right salt', () => {
    const salt = newCodeSalt();
    const hash = hashMfaCode('012345', salt);
    expect(mfaCodeMatches('012345', salt, hash)).toBe(true);
    expect(mfaCodeMatches('012346', salt, hash)).toBe(false);
    expect(mfaCodeMatches('12345', salt, hash)).toBe(false);
    expect(mfaCodeMatches('012345', newCodeSalt(), hash)).toBe(false);
  });

  it('a malformed stored hash never matches', () => {
    const salt = newCodeSalt();
    expect(mfaCodeMatches('012345', salt, '')).toBe(false);
    expect(mfaCodeMatches('012345', salt, 'zz'.repeat(32))).toBe(false);
    expect(mfaCodeMatches('012345', salt, hashMfaCode('012345', salt).slice(0, 62))).toBe(false);
  });
});

describe('isTwoFactorRequired (4 roles × switches × personal setting)', () => {
  const admins: Role[] = ['hq_admin', 'area_admin', 'facility_manager'];
  const cases: [boolean, boolean, boolean][] = [];
  for (const adminRequired of [true, false])
    for (const staffRequired of [true, false])
      for (const enabled of [true, false]) cases.push([adminRequired, staffRequired, enabled]);

  it('covers every role', () => {
    expect([...admins, 'staff']).toEqual(expect.arrayContaining([...ROLES]));
  });

  describe.each(admins)('%s', (role) => {
    it.each(cases)('admin=%s staff=%s personal=%s', (adminRequired, staffRequired, enabled) => {
      expect(isTwoFactorRequired(role, enabled, { adminRequired, staffRequired })).toBe(
        adminRequired || staffRequired || enabled,
      );
    });
  });

  describe('staff', () => {
    it.each(cases)('admin=%s staff=%s personal=%s', (adminRequired, staffRequired, enabled) => {
      expect(isTwoFactorRequired('staff', enabled, { adminRequired, staffRequired })).toBe(
        staffRequired || enabled,
      );
    });
  });
});
