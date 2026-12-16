import { z } from 'zod';

export const employeeCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(
    z
      .string()
      .min(3)
      .max(20)
      .regex(/^[A-Z0-9-]+$/),
  );
