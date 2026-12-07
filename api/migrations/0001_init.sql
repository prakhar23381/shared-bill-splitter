-- 0001_init.sql
-- All money is stored as INTEGER cents. Timestamps are ISO-8601 UTC strings.
-- D1 enforces foreign keys by default (PRAGMA foreign_keys is always ON).
-- Every constraint is named, so a failure message says which rule was broken.

CREATE TABLE homes (
  id          TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL,
  CONSTRAINT homes_pk PRIMARY KEY (id),
  -- A home name is never blank and never huge, even if API validation is bypassed.
  CONSTRAINT homes_name_not_blank CHECK (length(trim(name)) BETWEEN 1 AND 100)
);

CREATE TABLE members (
  id          TEXT    NOT NULL,
  home_id     TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  -- 1-based insertion order inside the home. The bill split depends on this order.
  position    INTEGER NOT NULL,
  created_at  TEXT    NOT NULL,
  CONSTRAINT members_pk PRIMARY KEY (id),
  -- A member always belongs to a home that exists.
  CONSTRAINT members_home_fk FOREIGN KEY (home_id) REFERENCES homes (id),
  CONSTRAINT members_name_not_blank CHECK (length(trim(name)) BETWEEN 1 AND 100),
  CONSTRAINT members_position_positive CHECK (typeof(position) = 'integer' AND position >= 1),
  -- Two members of one home can never share a position, so the order is always well defined.
  CONSTRAINT members_home_position_unique UNIQUE (home_id, position),
  -- Target for the composite foreign key from shares (see shares_member_same_home_fk).
  CONSTRAINT members_id_home_unique UNIQUE (id, home_id)
);

CREATE TABLE bills (
  id           TEXT    NOT NULL,
  home_id      TEXT    NOT NULL,
  title        TEXT    NOT NULL,
  total_cents  INTEGER NOT NULL,
  created_at   TEXT    NOT NULL,
  CONSTRAINT bills_pk PRIMARY KEY (id),
  -- A bill always belongs to a home that exists.
  CONSTRAINT bills_home_fk FOREIGN KEY (home_id) REFERENCES homes (id),
  CONSTRAINT bills_title_not_blank CHECK (length(trim(title)) BETWEEN 1 AND 200),
  -- Blocks 0, negative totals, and REAL/TEXT values that SQLite's type affinity would let in.
  CONSTRAINT bills_total_positive_integer
    CHECK (typeof(total_cents) = 'integer' AND total_cents > 0),
  -- Target for the composite foreign key from shares (see shares_bill_same_home_fk).
  CONSTRAINT bills_id_home_unique UNIQUE (id, home_id)
);

CREATE TABLE shares (
  id            TEXT    NOT NULL,
  bill_id       TEXT    NOT NULL,
  member_id     TEXT    NOT NULL,
  -- Copied from the bill so the two composite foreign keys below can compare homes.
  home_id       TEXT    NOT NULL,
  amount_cents  INTEGER NOT NULL,
  paid_at       TEXT,
  payment_key   TEXT,
  CONSTRAINT shares_pk PRIMARY KEY (id),
  -- A share must belong to a bill AND a member of the SAME home.
  CONSTRAINT shares_bill_same_home_fk
    FOREIGN KEY (bill_id, home_id) REFERENCES bills (id, home_id),
  CONSTRAINT shares_member_same_home_fk
    FOREIGN KEY (member_id, home_id) REFERENCES members (id, home_id),
  -- A member is charged at most once per bill.
  CONSTRAINT shares_bill_member_unique UNIQUE (bill_id, member_id),
  -- 0 is allowed: 2 cents split between 3 members gives 1, 1, 0.
  CONSTRAINT shares_amount_non_negative_integer
    CHECK (typeof(amount_cents) = 'integer' AND amount_cents >= 0),
  -- Paid state is all-or-nothing: no "paid without a key" and no "key without paid_at".
  CONSTRAINT shares_paid_state_consistent
    CHECK ((paid_at IS NULL AND payment_key IS NULL)
        OR (paid_at IS NOT NULL AND payment_key IS NOT NULL))
);

-- Bills of a home, newest first.
CREATE INDEX bills_home_created_idx ON bills (home_id, created_at);
-- Balances: unpaid shares of a member.
CREATE INDEX shares_member_unpaid_idx ON shares (member_id) WHERE paid_at IS NULL;
-- All shares of a home (bills page).
CREATE INDEX shares_home_idx ON shares (home_id);
