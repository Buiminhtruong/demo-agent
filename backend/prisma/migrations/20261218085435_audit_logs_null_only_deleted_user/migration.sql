-- Tighten the append-only UPDATE guard (#22237 review).
--
-- Before: any UPDATE that only set actor_user_id / target_user_id to NULL was accepted, so a
-- direct `UPDATE audit_logs SET actor_user_id = NULL` could erase "who" while the user still existed.
-- Now: a column may become NULL only when the user it pointed to no longer exists. That is the case
-- for the FK action ON DELETE SET NULL: the RI trigger runs after the users row is deleted, and the
-- deleted row is no longer visible to the query below.
-- The trigger itself (audit_logs_no_update) is unchanged; only its function is replaced.
CREATE OR REPLACE FUNCTION audit_logs_reject_update() RETURNS trigger AS $$
BEGIN
  IF (NEW.id, NEW.occurred_at, NEW.action, NEW.facility_id, NEW.ip, NEW.device, NEW.details)
       IS NOT DISTINCT FROM
       (OLD.id, OLD.occurred_at, OLD.action, OLD.facility_id, OLD.ip, OLD.device, OLD.details)
     AND (
       NEW.actor_user_id IS NOT DISTINCT FROM OLD.actor_user_id
       OR (NEW.actor_user_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.actor_user_id))
     )
     AND (
       NEW.target_user_id IS NOT DISTINCT FROM OLD.target_user_id
       OR (NEW.target_user_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.target_user_id))
     )
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only: UPDATE is not allowed';
END;
$$ LANGUAGE plpgsql;
