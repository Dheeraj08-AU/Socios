-- HIAB initial schema (specs/data-model.md). Requires PostgreSQL 18 or newer for uuidv7().
-- Applied migrations are checksummed: never edit this file once it has been applied, add a new one.

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;

CREATE TABLE persons (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  email_enc      bytea NOT NULL,
  -- Keyed hash of the normalised email, so uniqueness works without readable email.
  email_hash     bytea NOT NULL UNIQUE,
  display_name_enc bytea NOT NULL,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  memory_enabled boolean NOT NULL DEFAULT false
);

CREATE TABLE passkeys (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  person_id     uuid NOT NULL REFERENCES persons (id),
  credential_id text NOT NULL UNIQUE,
  public_key    bytea NOT NULL,
  counter       bigint NOT NULL DEFAULT 0 CHECK (counter >= 0)
);
CREATE INDEX passkeys_person ON passkeys (person_id);

CREATE TABLE agents (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id  uuid NOT NULL REFERENCES persons (id),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  -- Lets other tables prove that an agent belongs to the same person (FR-001).
  UNIQUE (id, person_id)
);
CREATE INDEX agents_person ON agents (person_id);

CREATE TABLE agent_tokens (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  agent_id   uuid NOT NULL REFERENCES agents (id),
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX agent_tokens_agent ON agent_tokens (agent_id);

CREATE TABLE permissions (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id  uuid NOT NULL,
  agent_id   uuid NOT NULL,
  -- "expired" is derived from the current version's valid_to.
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  FOREIGN KEY (agent_id, person_id) REFERENCES agents (id, person_id),
  UNIQUE (id, person_id)
);
CREATE INDEX permissions_agent ON permissions (agent_id, status);

CREATE TABLE permission_versions (
  id                 uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  permission_id      uuid NOT NULL REFERENCES permissions (id),
  version            integer NOT NULL CHECK (version > 0),
  currency           text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  per_payment_max    bigint NOT NULL CHECK (per_payment_max BETWEEN 1 AND 9007199254740991),
  period             text CHECK (period IN ('day', 'week', 'month')),
  period_limit       bigint CHECK (period_limit BETWEEN 1 AND 9007199254740991),
  timezone           text NOT NULL,
  valid_from         timestamptz NOT NULL,
  valid_to           timestamptz NOT NULL,
  merchant_mode      text NOT NULL DEFAULT 'any' CHECK (merchant_mode IN ('allow', 'block', 'any')),
  merchants          text[] NOT NULL DEFAULT '{}',
  category_mode      text NOT NULL DEFAULT 'any' CHECK (category_mode IN ('allow', 'block', 'any')),
  categories         text[] NOT NULL DEFAULT '{}',
  -- Payments above this amount need approval. 0 means every payment does.
  approval_threshold bigint NOT NULL CHECK (approval_threshold BETWEEN 0 AND 9007199254740991),
  strict_metadata    boolean NOT NULL DEFAULT false,
  UNIQUE (permission_id, version),
  CHECK (valid_to > valid_from),
  CHECK ((period IS NULL) = (period_limit IS NULL))
);
CREATE TRIGGER permission_versions_immutable BEFORE UPDATE OR DELETE ON permission_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE budget_periods (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  permission_id uuid NOT NULL REFERENCES permissions (id),
  period_start  timestamptz NOT NULL,
  period_end    timestamptz NOT NULL,
  -- NULL means the permission has no cumulative budget.
  limit_amount  bigint CHECK (limit_amount BETWEEN 1 AND 9007199254740991),
  reserved      bigint NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  settled       bigint NOT NULL DEFAULT 0 CHECK (settled >= 0),
  UNIQUE (permission_id, period_start),
  CHECK (period_end > period_start)
);

-- reserved + settled must not grow past the limit. A plain CHECK would also stop a
-- person lowering their limit below what is already spent, so only growth is refused.
CREATE FUNCTION enforce_budget_limit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  used_before bigint := 0;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    used_before := OLD.reserved + OLD.settled;
  END IF;
  IF NEW.limit_amount IS NOT NULL
     AND NEW.reserved + NEW.settled > NEW.limit_amount
     AND NEW.reserved + NEW.settled > used_before THEN
    RAISE EXCEPTION 'budget limit exceeded' USING ERRCODE = 'check_violation',
      CONSTRAINT = 'budget_periods_within_limit';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER budget_periods_within_limit BEFORE INSERT OR UPDATE ON budget_periods
  FOR EACH ROW EXECUTE FUNCTION enforce_budget_limit();

CREATE TABLE payments (
  id                    uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  person_id             uuid NOT NULL,
  agent_id              uuid NOT NULL,
  -- NULL when a request is denied because no permission applies.
  permission_version_id uuid REFERENCES permission_versions (id),
  idempotency_key       text NOT NULL,
  request_hash          bytea NOT NULL,
  merchant_ref          text NOT NULL,
  merchant_name         text NOT NULL,
  category              text,
  amount                bigint NOT NULL CHECK (amount BETWEEN 1 AND 9007199254740991),
  currency              text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  purpose               text NOT NULL,
  state                 text NOT NULL CHECK (state IN (
    'DENIED', 'PENDING_APPROVAL', 'AUTHORIZED', 'CANCELLED', 'SUBMITTING', 'SUCCEEDED',
    'FAILED', 'UNKNOWN', 'NEEDS_REVIEW', 'REFUND_PENDING', 'REFUNDED')),
  reasons               jsonb NOT NULL DEFAULT '[]',
  provider              text,
  provider_ref          text,
  FOREIGN KEY (agent_id, person_id) REFERENCES agents (id, person_id),
  UNIQUE (agent_id, idempotency_key)
);
CREATE INDEX payments_person_created ON payments (person_id, created_at DESC);
CREATE INDEX payments_open_state ON payments (state)
  WHERE state IN ('PENDING_APPROVAL', 'AUTHORIZED', 'SUBMITTING', 'UNKNOWN', 'NEEDS_REVIEW', 'REFUND_PENDING');

CREATE TABLE payment_events (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  payment_id uuid NOT NULL REFERENCES payments (id),
  from_state text,
  to_state   text NOT NULL,
  source     text NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX payment_events_payment ON payment_events (payment_id, id);
CREATE TRIGGER payment_events_append_only BEFORE UPDATE OR DELETE ON payment_events
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER payment_events_no_truncate BEFORE TRUNCATE ON payment_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

CREATE TABLE reservations (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  budget_period_id uuid NOT NULL REFERENCES budget_periods (id),
  payment_id       uuid NOT NULL UNIQUE REFERENCES payments (id),
  amount           bigint NOT NULL CHECK (amount BETWEEN 1 AND 9007199254740991),
  state            text NOT NULL DEFAULT 'RESERVED' CHECK (state IN ('RESERVED', 'SETTLED', 'RELEASED'))
);
CREATE INDEX reservations_period ON reservations (budget_period_id);

CREATE TABLE approvals (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at    timestamptz NOT NULL DEFAULT now(),
  payment_id    uuid NOT NULL REFERENCES payments (id),
  intent_hash   bytea NOT NULL,
  state         text NOT NULL DEFAULT 'PENDING'
                CHECK (state IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED')),
  expires_at    timestamptz NOT NULL,
  resolved_at   timestamptz,
  assertion_ref text,
  CHECK ((state = 'PENDING') = (resolved_at IS NULL))
);
CREATE UNIQUE INDEX approvals_one_pending ON approvals (payment_id) WHERE state = 'PENDING';
CREATE INDEX approvals_due ON approvals (expires_at) WHERE state = 'PENDING';

CREATE TABLE stop_states (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id  uuid NOT NULL REFERENCES persons (id),
  -- NULL means the stop covers every agent of the person.
  agent_id   uuid,
  stopped    boolean NOT NULL DEFAULT false,
  version    integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  FOREIGN KEY (agent_id, person_id) REFERENCES agents (id, person_id),
  UNIQUE NULLS NOT DISTINCT (person_id, agent_id)
);

CREATE TABLE evidence (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  payment_id  uuid NOT NULL REFERENCES payments (id),
  jti         uuid NOT NULL UNIQUE,
  key_id      text NOT NULL,
  jws_enc     bytea NOT NULL,
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at  timestamptz
);
CREATE INDEX evidence_payment ON evidence (payment_id);

CREATE TABLE audit_log (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Order of the hash chain within one person.
  seq        bigint GENERATED ALWAYS AS IDENTITY,
  person_id  uuid NOT NULL REFERENCES persons (id),
  actor      text NOT NULL,
  action     text NOT NULL,
  subject    text NOT NULL,
  data_enc   bytea,
  prev_hash  bytea,
  hash       bytea NOT NULL UNIQUE
);
CREATE INDEX audit_log_person ON audit_log (person_id, seq);
CREATE INDEX audit_log_subject ON audit_log (subject, seq);
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

CREATE TABLE outbox (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  kind            text NOT NULL,
  person_id       uuid NOT NULL REFERENCES persons (id),
  payload         jsonb NOT NULL,
  dedupe_key      text NOT NULL UNIQUE,
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  done_at         timestamptz
);
CREATE INDEX outbox_due ON outbox (next_attempt_at) WHERE done_at IS NULL;

-- Tables below are written by C (specs/data-model.md). A owns their migrations.

CREATE TABLE recurring (
  id                  uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  person_id           uuid NOT NULL,
  agent_id            uuid NOT NULL,
  merchant_ref        text NOT NULL,
  amount              bigint CHECK (amount BETWEEN 1 AND 9007199254740991),
  currency            text CHECK (currency ~ '^[A-Z]{3}$'),
  frequency           text,
  next_charge_at      timestamptz,
  provider_ref_enc    bytea,
  status              text NOT NULL,
  cancellation_status text NOT NULL DEFAULT 'none'
                      CHECK (cancellation_status IN ('none', 'requested', 'confirmed', 'manual_action_needed')),
  FOREIGN KEY (agent_id, person_id) REFERENCES agents (id, person_id),
  CHECK ((amount IS NULL) = (currency IS NULL))
);
CREATE INDEX recurring_person ON recurring (person_id);

CREATE TABLE cases (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  person_id        uuid NOT NULL REFERENCES persons (id),
  payment_id       uuid REFERENCES payments (id),
  kind             text NOT NULL,
  state            text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'investigating', 'resolved')),
  provider_txn_enc bytea
);
CREATE INDEX cases_person ON cases (person_id, state);

CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id  uuid NOT NULL REFERENCES persons (id),
  case_id    uuid REFERENCES cases (id),
  channel    text NOT NULL,
  title      text NOT NULL,
  body       text NOT NULL,
  link       text NOT NULL,
  state      text NOT NULL,
  attempts   integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  read_at    timestamptz
);
CREATE INDEX notifications_person ON notifications (person_id, created_at DESC);

CREATE TABLE push_subscriptions (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  person_id    uuid NOT NULL REFERENCES persons (id),
  endpoint_enc bytea NOT NULL,
  keys_enc     bytea NOT NULL
);
CREATE INDEX push_subscriptions_person ON push_subscriptions (person_id);
