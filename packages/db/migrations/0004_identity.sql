-- Sign-in sessions and passkey challenges (Module 4, specs/api.md "Sign-in").

-- A person's signed-in browser. Only a hash of the cookie value is stored.
CREATE TABLE sessions (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  person_id  uuid NOT NULL REFERENCES persons (id),
  token_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX sessions_person ON sessions (person_id) WHERE revoked_at IS NULL;

-- One WebAuthn challenge per sign-in, registration or confirmed action. Each is used at most once.
CREATE TABLE passkey_challenges (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  challenge  text NOT NULL UNIQUE CHECK (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  -- What the assertion is for, for example 'login' or 'permission.grant'.
  purpose    text NOT NULL CHECK (purpose ~ '^[a-z][a-z_.]{0,63}$'),
  -- Who must answer it. NULL for registration and sign-in, where the passkey identifies the person.
  person_id  uuid REFERENCES persons (id),
  -- Hash of exactly what is being approved, for example a payment intent.
  binding    bytea,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX passkey_challenges_expiry ON passkey_challenges (expires_at) WHERE used_at IS NULL;

ALTER TABLE passkeys ADD COLUMN transports text[] NOT NULL DEFAULT '{}';
ALTER TABLE passkeys ADD COLUMN last_used_at timestamptz;

-- An agent has at most one usable token: issuing a new one revokes the old one.
CREATE INDEX agent_tokens_active ON agent_tokens (agent_id) WHERE revoked_at IS NULL;
