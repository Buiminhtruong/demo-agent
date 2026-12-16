import { EmploymentType, FacilityStatus, FacilityType, UserStatus } from '@prisma/client';
import {
  EMPLOYMENT_TYPES,
  FACILITY_STATUSES,
  FACILITY_TYPES,
  USER_STATUSES,
} from '@shisetsu/shared';

describe('enum tổ chức của Prisma', () => {
  it('trùng đúng các hằng số trong @shisetsu/shared', () => {
    expect(Object.values(FacilityType)).toEqual([...FACILITY_TYPES]);
    expect(Object.values(FacilityStatus)).toEqual([...FACILITY_STATUSES]);
    expect(Object.values(UserStatus)).toEqual([...USER_STATUSES]);
    expect(Object.values(EmploymentType)).toEqual([...EMPLOYMENT_TYPES]);
  });
});
