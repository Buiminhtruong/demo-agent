import { employeeCodeSchema } from './employee-code';

describe('employeeCodeSchema', () => {
  it('trim và đổi chữ hoa', () => {
    expect(employeeCodeSchema.parse(' t-hq-01 ')).toBe('T-HQ-01');
  });

  it('nhận đúng biên 3 và 20 ký tự', () => {
    expect(employeeCodeSchema.parse('ABC')).toBe('ABC');
    expect(employeeCodeSchema.parse('A'.repeat(20))).toBe('A'.repeat(20));
  });

  it('từ chối chuỗi rỗng', () => {
    expect(employeeCodeSchema.safeParse('').success).toBe(false);
  });

  it('từ chối 2 ký tự', () => {
    expect(employeeCodeSchema.safeParse('AB').success).toBe(false);
  });

  it('từ chối 21 ký tự', () => {
    expect(employeeCodeSchema.safeParse('A'.repeat(21)).success).toBe(false);
  });

  it('từ chối ký tự lạ', () => {
    expect(employeeCodeSchema.safeParse('T_HQ').success).toBe(false);
  });
});
