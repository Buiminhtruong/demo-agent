import { Role } from '@prisma/client';
import { ROLES } from '@shisetsu/shared';

describe('enum Role của Prisma', () => {
  it('trùng đúng 4 vai trò trong @shisetsu/shared', () => {
    expect(Object.values(Role)).toEqual([...ROLES]);
  });
});
