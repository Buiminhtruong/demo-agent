-- #22225 fix: vai trò quản trị không được có email trống / chỉ khoảng trắng (chặn cả khi sửa thẳng DB).
ALTER TABLE "users" DROP CONSTRAINT "users_admin_email_required";
ALTER TABLE "users" ADD CONSTRAINT "users_admin_email_required"
  CHECK ("role" = 'staff' OR ("email" IS NOT NULL AND btrim("email") <> ''));
