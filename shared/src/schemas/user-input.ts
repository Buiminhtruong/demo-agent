import { z } from 'zod';
import { EMPLOYMENT_TYPES, isAdminRole } from '../constants/org';
import { ROLES } from '../constants/roles';
import { employeeCodeSchema } from './employee-code';

/** Chuỗi rỗng / chỉ khoảng trắng / null = không có giá trị (vd ô trống trong CSV). */
function blankToUndefined(v: unknown): unknown {
  if (v === null) return undefined;
  if (typeof v === 'string' && v.trim() === '') return undefined;
  return v;
}

const optionalText = (max: number) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max).optional());

/** Dữ liệu nhập một nhân viên (dùng cho tạo nhân viên, CSV sau này). */
export const userInputSchema = z
  .object({
    employeeCode: employeeCodeSchema,
    name: z.string().trim().min(1).max(100),
    displayName: optionalText(100),
    email: z.preprocess(
      blankToUndefined,
      z.string().trim().toLowerCase().pipe(z.email().max(254)).optional(),
    ),
    role: z.enum(ROLES),
    facilityCode: z.string().trim().min(1).max(20),
    title: optionalText(100),
    employmentType: z.enum(EMPLOYMENT_TYPES).default('full_time'),
    lockDate: z.preprocess(blankToUndefined, z.iso.date().optional()),
  })
  .superRefine((v, ctx) => {
    if (isAdminRole(v.role) && !v.email) {
      ctx.addIssue({ code: 'custom', path: ['email'], message: 'ADMIN_EMAIL_REQUIRED' });
    }
  });

export type UserInput = z.output<typeof userInputSchema>;
