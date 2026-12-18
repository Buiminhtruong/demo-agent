import { newPasswordSchema, TEMP_PASSWORD_LENGTH } from '@shisetsu/shared';
import { generateTemporaryPassword, TEMP_PASSWORD_ALPHABET } from './temporary-password';

const SAMPLES = Array.from({ length: 500 }, () => generateTemporaryPassword());

describe('generateTemporaryPassword', () => {
  it('has 12 characters', () => {
    expect(TEMP_PASSWORD_LENGTH).toBe(12);
    for (const p of SAMPLES) expect(p).toHaveLength(12);
  });

  it('always has a lower case letter, an upper case letter and a digit', () => {
    for (const p of SAMPLES) {
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[0-9]/);
    }
  });

  it('never uses look-alike characters (0 O o 1 l I)', () => {
    for (const p of SAMPLES) expect(p).not.toMatch(/[0Oo1lI]/);
    expect(TEMP_PASSWORD_ALPHABET).not.toMatch(/[0Oo1lI]/);
  });

  it('only uses the readable alphabet', () => {
    const allowed = new Set(TEMP_PASSWORD_ALPHABET);
    for (const p of SAMPLES) for (const c of p) expect(allowed.has(c)).toBe(true);
  });

  it('passes the new password policy', () => {
    for (const p of SAMPLES) expect(newPasswordSchema.safeParse(p).success).toBe(true);
  });

  it('is not repeated', () => {
    expect(new Set(SAMPLES).size).toBe(SAMPLES.length);
  });

  it('does not always put the required kinds first', () => {
    const firstIsLower = SAMPLES.filter((p) => /[a-z]/.test(p[0])).length;
    expect(firstIsLower).toBeLessThan(SAMPLES.length);
  });
});
