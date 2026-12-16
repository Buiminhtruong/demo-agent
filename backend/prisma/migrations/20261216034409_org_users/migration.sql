-- #22225 Dữ liệu tổ chức và nhân viên.

-- Dữ liệu cũ: chỉ có dữ liệu mẫu của #22223 (khu vực R-TEST-01, 2 cơ sở, 4 người; 2 người chưa có cơ sở).
-- Người chưa có cơ sở không đặt được facility_id NOT NULL → xoá; xoá luôn khu vực/cơ sở/người mẫu cũ
-- (seed mới dùng R-01..R-08 và tạo lại F-TEST-01, F-TEST-02, 4 tài khoản test). Chạy `npm run db:seed` sau migration.
DELETE FROM "users"
WHERE "facility_id" IS NULL
   OR "facility_id" IN (
     SELECT f."id" FROM "facilities" f JOIN "regions" r ON r."id" = f."region_id"
     WHERE r."code" = 'R-TEST-01'
   );
DELETE FROM "facilities"
WHERE "region_id" IN (SELECT "id" FROM "regions" WHERE "code" = 'R-TEST-01');
DELETE FROM "regions" WHERE "code" = 'R-TEST-01';

-- CreateEnum
CREATE TYPE "facility_type" AS ENUM ('headquarters', 'area_office', 'care');

-- CreateEnum
CREATE TYPE "facility_status" AS ENUM ('active', 'closed');

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('active', 'locked', 'retired');

-- CreateEnum
CREATE TYPE "employment_type" AS ENUM ('full_time', 'part_time', 'contract');

-- DropForeignKey
ALTER TABLE "facilities" DROP CONSTRAINT "facilities_region_id_fkey";

-- DropForeignKey
ALTER TABLE "users" DROP CONSTRAINT "users_region_id_fkey";

-- DropForeignKey
ALTER TABLE "users" DROP CONSTRAINT "users_facility_id_fkey";

-- AlterTable (updated_at: tạm dùng DEFAULT để điền cho dòng còn lại, rồi bỏ DEFAULT như Prisma @updatedAt)
ALTER TABLE "facilities" ADD COLUMN     "manager_user_id" UUID,
ADD COLUMN     "status" "facility_status" NOT NULL DEFAULT 'active',
ADD COLUMN     "type" "facility_type" NOT NULL DEFAULT 'care',
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "region_id" DROP NOT NULL;
ALTER TABLE "facilities" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "users" DROP COLUMN "region_id",
ADD COLUMN     "display_name" TEXT,
ADD COLUMN     "employment_type" "employment_type" NOT NULL DEFAULT 'full_time',
ADD COLUMN     "lock_date" DATE,
ADD COLUMN     "status" "user_status" NOT NULL DEFAULT 'active',
ADD COLUMN     "title" TEXT,
ALTER COLUMN "facility_id" SET NOT NULL;

-- CreateIndex (nhiều NULL vẫn được)
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- AddForeignKey
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_region_id_fkey" FOREIGN KEY ("region_id") REFERENCES "regions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_manager_user_id_fkey" FOREIGN KEY ("manager_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Quy tắc ở DB (viết tay, Prisma schema không biểu diễn được CHECK):
-- vai trò quản trị (khác staff) bắt buộc email — chặn cả khi sửa thẳng DB / đổi vai trò.
ALTER TABLE "users" ADD CONSTRAINT "users_admin_email_required"
  CHECK ("role" = 'staff' OR "email" IS NOT NULL);
-- cơ sở bắt buộc thuộc khu vực, trừ trụ sở (headquarters).
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_region_required"
  CHECK ("type" = 'headquarters' OR "region_id" IS NOT NULL);
