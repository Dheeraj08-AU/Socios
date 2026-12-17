-- Trusted merchant list. Only these count as verified (systemdesign.md section 2).
-- Agents never write to it.

CREATE TABLE merchants (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  created_at timestamptz NOT NULL DEFAULT now(),
  ref        text NOT NULL UNIQUE CHECK (ref ~ '^[a-z0-9][a-z0-9._:-]{0,127}$'),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  category   text NOT NULL CHECK (category ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  provider   text NOT NULL,
  -- Where the money goes at the provider. Never taken from a payment request.
  payee_ref  text NOT NULL,
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled'))
);
CREATE INDEX merchants_name ON merchants (lower(name));

-- Whether the merchant was on the trusted list when the payment was decided.
ALTER TABLE payments ADD COLUMN merchant_verified boolean NOT NULL DEFAULT false;
