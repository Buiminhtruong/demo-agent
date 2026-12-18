-- Audit log retention guard (#22237): audit rows are kept 5 years (AUDIT_RETENTION_YEARS in shared).
--
-- * DELETE of a row younger than 5 years is rejected. The retention job only removes rows older
--   than 5 years, so it needs no bypass.
-- * TRUNCATE of audit_logs is rejected (this includes TRUNCATE ... CASCADE from users).
-- * UPDATE stays rejected by audit_logs_no_update (migration 20261217083114), with or without
--   the bypass below.
--
-- Maintenance bypass (TEST DATA CLEANUP ONLY): inside a transaction,
--   SET LOCAL app.audit_maintenance = 'on';
-- lets that transaction DELETE or TRUNCATE audit rows. SET LOCAL ends with the transaction, and
-- outside a transaction block it has no effect. Only the e2e cleanup helper
-- (backend/test/audit-maintenance.ts) may use it. The application code must NEVER set it.

CREATE FUNCTION audit_logs_maintenance_on() RETURNS boolean AS $$
  SELECT coalesce(current_setting('app.audit_maintenance', true), '') = 'on';
$$ LANGUAGE sql STABLE;

CREATE FUNCTION audit_logs_reject_young_delete() RETURNS trigger AS $$
BEGIN
  IF OLD.occurred_at <= now() - interval '5 years' OR audit_logs_maintenance_on() THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_logs rows younger than 5 years cannot be deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_young_delete
  BEFORE DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_reject_young_delete();

CREATE FUNCTION audit_logs_reject_truncate() RETURNS trigger AS $$
BEGIN
  IF audit_logs_maintenance_on() THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only: TRUNCATE is not allowed';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_reject_truncate();
