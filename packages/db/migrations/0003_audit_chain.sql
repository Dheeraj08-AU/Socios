-- Audit log hash chain (Module 3, specs/security.md "Audit log").

-- Each entry names the hash of the one before it. Two entries naming the same predecessor would
-- fork the chain, so the database refuses the second. NULLS NOT DISTINCT allows one first entry
-- per person.
CREATE UNIQUE INDEX audit_log_chain ON audit_log (person_id, prev_hash) NULLS NOT DISTINCT;

-- The log stays append-only, with one exception: data_enc may be rewritten so a master key can be
-- rotated and the old one revoked (rewrapField). The hash covers the decrypted data, so a rewrite
-- that changes the content is caught by verification.
CREATE FUNCTION audit_log_rewrap_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.id, NEW.created_at, NEW.seq, NEW.person_id, NEW.actor, NEW.action, NEW.subject, NEW.prev_hash, NEW.hash)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.created_at, OLD.seq, OLD.person_id, OLD.actor, OLD.action, OLD.subject, OLD.prev_hash, OLD.hash)
     AND (NEW.data_enc IS NULL) = (OLD.data_enc IS NULL) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_log is append-only; only data_enc may be rewritten, for key rotation'
    USING ERRCODE = 'restrict_violation';
END $$;

DROP TRIGGER audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_rewrap_only();
