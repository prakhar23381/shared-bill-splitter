# PLAN.md — Shared Bill Splitter

Implementation plan for `DoCoDeGo-Engineering/sde-intern-task-002`.

Stack (fixed by the brief): **Hono on Cloudflare Workers**, **D1 (SQLite)**, **React + Vite + TanStack Router**, **TypeScript** throughout, **Vitest inside workerd**, **Biome**.

The grader runs:

```bash
pnpm install && pnpm check && pnpm typecheck && pnpm test
```

The work is graded on **hidden tests** that probe the 7 "cases you must handle". The plan is built around those cases. Correctness under bad input, retries and concurrency comes first. Features come second.

---

## Table of contents

1. [Ground rules and non-negotiables](#1-ground-rules-and-non-negotiables)
2. [What the starter gives us](#2-what-the-starter-gives-us)
3. [Architecture overview](#3-architecture-overview)
4. [Data model and migration](#4-data-model-and-migration)
5. [API design: full contract](#5-api-design-full-contract)
6. [API implementation: file by file](#6-api-implementation-file-by-file)
7. [Core algorithms](#7-core-algorithms)
8. [Concurrency and idempotency: the hard part](#8-concurrency-and-idempotency-the-hard-part)
9. [Validation and error policy](#9-validation-and-error-policy)
10. [Web app plan](#10-web-app-plan)
11. [Testing strategy](#11-testing-strategy)
12. [The 7 required cases: where each is handled and tested](#12-the-7-required-cases-where-each-is-handled-and-tested)
13. [Tooling, typing and quality gates](#13-tooling-typing-and-quality-gates)
14. [Milestones and commit plan](#14-milestones-and-commit-plan)
15. [README "Decisions" section (draft)](#15-readme-decisions-section-draft)
16. [Video script (≤ 3 min)](#16-video-script--3-min)
17. [Risks, open questions and non-goals](#17-risks-open-questions-and-non-goals)
18. [Final submission checklist](#18-final-submission-checklist)
19. [Submission form: the 4 shareables](#19-submission-form-the-4-shareables)

---

## 1. Ground rules and non-negotiables

| Rule                                                          | Consequence for the plan                                                                                                                                   |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do **not** edit `api/test/*.test.ts` or `api/test/helpers.ts` | Our own tests go in **new** files (e.g. `api/test/edge-cases.test.ts`, `api/test/split.test.ts`).                                                          |
| No `any`                                                      | Use `unknown` + narrowing / zod. Biome's `noExplicitAny` stays on. Typed D1 row interfaces.                                                                |
| Every error is JSON `{ "error": "message" }`                  | Global `onError` and `notFound` handlers in Hono. Every thrown error goes through one `HttpError` path.                                                    |
| Money is integer cents                                        | `Number.isSafeInteger` validation, `INTEGER` columns with `typeof()` CHECKs, no float math anywhere, including the web form that turns "12.34" into cents. |
| ≥ 3 named constraints                                         | We will have ~10, each named with `CONSTRAINT <name>` and each explained (see §4.3).                                                                       |
| `pnpm check` + `pnpm typecheck` pass                          | Run both before every commit. Commit `routeTree.gen.ts` changes.                                                                                           |
| Understand every line                                         | Keep dependencies few, avoid clever abstractions, comment the _why_ on the tricky parts (pay, split, ordering).                                            |

---

## 2. What the starter gives us

```
.
├── package.json            # root scripts: dev, build, typecheck, test, check
├── pnpm-workspace.yaml     # api + web; allowBuilds esbuild/workerd
├── biome.json              # single quotes, no semicolons, trailing commas, lineWidth 100
├── api/
│   ├── migrations/.gitkeep # ← our SQL goes here (0001_init.sql)
│   ├── src/index.ts        # Hono app with only GET /api/health
│   ├── test/
│   │   ├── apply-migrations.ts   # applies every migration before tests
│   │   ├── helpers.ts            # call(), createHome(), createBill()  (DO NOT EDIT)
│   │   ├── homes.test.ts         # Part 1 visible tests
│   │   ├── bills.test.ts         # Part 2 split + validation tests
│   │   └── payments.test.ts      # pay + idempotency + balances tests
│   ├── vitest.config.ts    # @cloudflare/vitest-plugin, reads D1 migrations
│   ├── wrangler.jsonc      # D1 binding "DB", migrations_dir "migrations"
│   └── tsconfig.json       # strict, noUncheckedIndexedAccess, verbatimModuleSyntax
└── web/
    ├── vite.config.ts      # TanStack Router plugin, proxies /api → :8787
    └── src/
        ├── main.tsx        # RouterProvider
        ├── routeTree.gen.ts # generated, committed
        └── routes/__root.tsx, index.tsx
```

Things to note from the visible tests:

- `helpers.call()` always sends `content-type: application/json`. The pay call sends **no body**.
- IDs are compared as `expect.any(String)`, so string IDs are fine. We use `crypto.randomUUID()`.
- The `'does-not-exist'` IDs must give **404**, not 400. Do not validate ID format in a way that turns that into 400/422.
- `bills.test.ts` checks `[0, -100, 10.5, '1000', null]` → **422**. Type errors on `totalCents` are 422, not 400.
- `payments.test.ts` expects the replay to return the **same `paidAt`**. It must be the stored value, not "now".
- Balances must be ordered by **member insertion order** and include members who owe `0`.
- Tests share one D1 database within a run (each test creates its own home), so nothing may depend on global table state.
- `tsconfig` has `noUncheckedIndexedAccess`, so `array[i]` is `T | undefined`. Plan for that in the split code.

---

## 3. Architecture overview

```
┌──────────────────────────── Browser ────────────────────────────┐
│ React 19 + TanStack Router + TanStack Query                     │
│  routes/index.tsx           → create home / open a recent home  │
│  routes/homes.$homeId.tsx   → bills, shares, pay, balances      │
│  lib/api.ts  fetch wrapper: timeout, JSON-safe parse, ApiError  │
│  lib/schemas.ts  zod schemas that check every API response      │
└───────────────┬─────────────────────────────────────────────────┘
                │  /api/*  (Vite dev proxy → localhost:8787)
┌───────────────▼──────────── Cloudflare Worker ──────────────────┐
│ Hono app (src/index.ts)                                         │
│   middleware: request-id, error mapper (onError), notFound      │
│   routes/homes.ts     POST /homes, POST /homes/:id/members,     │
│                       GET /homes/:id, GET /homes/:id/balances   │
│   routes/bills.ts     POST /homes/:id/bills, GET /homes/:id/bills│
│   routes/payments.ts  POST /bills/:billId/shares/:shareId/pay   │
│   domain/split.ts     pure split function (unit-tested)         │
│   lib/validation.ts   zod schemas + parseJsonBody()             │
│   lib/errors.ts       HttpError + helpers                       │
│   db/*.ts             typed queries, row → DTO mappers          │
└───────────────┬─────────────────────────────────────────────────┘
                │  env.DB (D1 binding)
┌───────────────▼─────────────────────────────────────────────────┐
│ D1 / SQLite: homes, members, bills, shares                      │
│ Named constraints protect the data even if the code has a bug  │
└─────────────────────────────────────────────────────────────────┘
```

**Layering rule:** route handlers do HTTP work: parse, validate, map to a status code. `domain/` is pure logic with no I/O. `db/` is the only place that writes SQL. This keeps the split function testable without a database and keeps SQL in one place.

**Key design principle: the database is the last line of defense.** The code validates input. The schema rejects bad data anyway (CHECK, FK, UNIQUE). For concurrency we never "read, then decide, then write". We use **one conditional write** and let SQLite's single-writer serialization decide the winner.

---

## 4. Data model and migration

### 4.1 Entities

| Table     | Purpose                       | Notes                                                      |
| --------- | ----------------------------- | ---------------------------------------------------------- |
| `homes`   | A shared home                 | `id` TEXT UUID                                             |
| `members` | People in a home              | `position` = insertion order inside the home (1, 2, 3…)    |
| `bills`   | A bill for a home             | `total_cents` INTEGER > 0                                  |
| `shares`  | One member's part of one bill | `amount_cents` ≥ 0, `paid_at` + `payment_key` set together |

The idempotency key lives **on the share** (`payment_key`). A share can be paid at most once. So "the key that paid it" is exactly one value. A separate `payments` / `idempotency_keys` table would add a join and a second write with no gain at this size. (Trade-off discussed in §8.5.)

### 4.2 `api/migrations/0001_init.sql`

```sql
-- 0001_init.sql
-- All money is stored as INTEGER cents. Timestamps are ISO-8601 UTC strings.
-- D1 enforces foreign keys by default (PRAGMA foreign_keys is always ON).

CREATE TABLE homes (
  id          TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL,
  CONSTRAINT homes_pk PRIMARY KEY (id),
  CONSTRAINT homes_name_not_blank CHECK (length(trim(name)) BETWEEN 1 AND 100)
);

CREATE TABLE members (
  id          TEXT    NOT NULL,
  home_id     TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  position    INTEGER NOT NULL,      -- 1-based insertion order inside the home
  created_at  TEXT    NOT NULL,
  CONSTRAINT members_pk PRIMARY KEY (id),
  CONSTRAINT members_home_fk FOREIGN KEY (home_id) REFERENCES homes (id),
  CONSTRAINT members_name_not_blank CHECK (length(trim(name)) BETWEEN 1 AND 100),
  CONSTRAINT members_position_positive CHECK (typeof(position) = 'integer' AND position >= 1),
  -- Two members of one home can never share a position, so the order is always well defined.
  CONSTRAINT members_home_position_unique UNIQUE (home_id, position),
  -- Target for the composite FK from shares (see shares_member_same_home_fk).
  CONSTRAINT members_id_home_unique UNIQUE (id, home_id)
);

CREATE TABLE bills (
  id           TEXT    NOT NULL,
  home_id      TEXT    NOT NULL,
  title        TEXT    NOT NULL,
  total_cents  INTEGER NOT NULL,
  created_at   TEXT    NOT NULL,
  CONSTRAINT bills_pk PRIMARY KEY (id),
  CONSTRAINT bills_home_fk FOREIGN KEY (home_id) REFERENCES homes (id),
  CONSTRAINT bills_title_not_blank CHECK (length(trim(title)) BETWEEN 1 AND 200),
  -- Blocks 0, negative amounts, and REAL/TEXT values that SQLite's type affinity would let in.
  CONSTRAINT bills_total_positive_integer
    CHECK (typeof(total_cents) = 'integer' AND total_cents > 0),
  CONSTRAINT bills_id_home_unique UNIQUE (id, home_id)
);

CREATE TABLE shares (
  id            TEXT    NOT NULL,
  bill_id       TEXT    NOT NULL,
  member_id     TEXT    NOT NULL,
  home_id       TEXT    NOT NULL,   -- denormalised so the composite FKs below can work
  amount_cents  INTEGER NOT NULL,
  paid_at       TEXT,
  payment_key   TEXT,
  CONSTRAINT shares_pk PRIMARY KEY (id),
  -- A share must belong to a bill AND a member of the SAME home.
  CONSTRAINT shares_bill_same_home_fk
    FOREIGN KEY (bill_id, home_id) REFERENCES bills (id, home_id),
  CONSTRAINT shares_member_same_home_fk
    FOREIGN KEY (member_id, home_id) REFERENCES members (id, home_id),
  -- A member gets at most one share per bill.
  CONSTRAINT shares_bill_member_unique UNIQUE (bill_id, member_id),
  -- 0 is allowed: 2 cents split between 3 members gives 1, 1, 0.
  CONSTRAINT shares_amount_non_negative_integer
    CHECK (typeof(amount_cents) = 'integer' AND amount_cents >= 0),
  -- Paid state is all-or-nothing: no "paid without a key" and no "key without paid_at".
  CONSTRAINT shares_paid_state_consistent
    CHECK ((paid_at IS NULL AND payment_key IS NULL)
        OR (paid_at IS NOT NULL AND payment_key IS NOT NULL))
);

-- Read paths
CREATE INDEX bills_home_created_idx ON bills (home_id, created_at);
CREATE INDEX shares_member_unpaid_idx ON shares (member_id) WHERE paid_at IS NULL;
-- shares(bill_id, ...) is already covered by shares_bill_member_unique.
```

> **Verify early (Day 1, first hour):** D1/workerd's SQLite supports named table constraints, composite FKs to a `UNIQUE (id, home_id)` target, `RETURNING`, and partial indexes. All are standard SQLite ≥ 3.35. If the composite FKs cause trouble, fall back to plain FKs `shares.bill_id → bills.id` and `shares.member_id → members.id` and drop `home_id` from `shares`.

### 4.3 What each constraint stops (for the video and README)

| Constraint                                                | Stops                                                                                                                                                                             |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `members_home_fk`, `bills_home_fk`                        | A member or bill pointing to a home that does not exist.                                                                                                                          |
| `shares_bill_same_home_fk` / `shares_member_same_home_fk` | A share linking a bill of home A to a member of home B. This is the cross-home data leak a single-column FK cannot catch.                                                         |
| `bills_total_positive_integer`                            | Zero/negative totals, and `10.5` or `'1000'` sneaking in through SQLite type affinity.                                                                                            |
| `shares_amount_non_negative_integer`                      | Negative or fractional shares.                                                                                                                                                    |
| `shares_bill_member_unique`                               | Charging one member twice for the same bill.                                                                                                                                      |
| `members_home_position_unique`                            | Two members with the same order slot. That would make the "extra cents go to the first members" rule ambiguous. It also catches a race between two concurrent "add member" calls. |
| `shares_paid_state_consistent`                            | Half-paid rows, for example `paid_at` set without the key that paid it. Idempotency depends on the key being present.                                                             |
| `*_name_not_blank` / `bills_title_not_blank`              | Empty / whitespace-only / huge names, even if the API validation is bypassed.                                                                                                     |

**What the schema cannot enforce:** "shares sum to `total_cents`" is a cross-row invariant. SQLite has no deferred cross-row CHECK. It is enforced by (a) the pure split function, (b) inserting bill + shares in **one atomic `batch`**, and (c) property tests. A trigger could enforce it, but it would fire per row mid-batch, so we skip it on purpose. Mention this as an honest limitation.

### 4.4 Row and DTO types (`api/src/db/types.ts`)

```ts
export interface HomeRow {
  id: string
  name: string
  created_at: string
}
export interface MemberRow {
  id: string
  home_id: string
  name: string
  position: number
  created_at: string
}
export interface BillRow {
  id: string
  home_id: string
  title: string
  total_cents: number
  created_at: string
}
export interface ShareRow {
  id: string
  bill_id: string
  member_id: string
  home_id: string
  amount_cents: number
  paid_at: string | null
  payment_key: string | null
}

// Public DTOs (camelCase, exactly the shapes the brief specifies)
export interface HomeDto {
  id: string
  name: string
}
export interface MemberDto {
  id: string
  homeId: string
  name: string
}
export interface ShareDto {
  id: string
  memberId: string
  amountCents: number
  paidAt: string | null
}
export interface BillDto {
  id: string
  homeId: string
  title: string
  totalCents: number
  shares: ShareDto[]
}
export interface BalanceDto {
  memberId: string
  name: string
  outstandingCents: number
}
```

Mappers (`toShareDto(row)` etc.) live next to the types. They never expose `payment_key`, because the key is a client secret.

---

## 5. API design: full contract

All paths are under `/api`. All bodies are JSON. All errors are `{ "error": string }`.

### 5.1 Required endpoints (from the brief)

| Method & path                                 | Request                  | Success                                                    | Errors                                                                                |
| --------------------------------------------- | ------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `POST /api/homes`                             | `{ name }`               | `201 { id, name }`                                         | `400` bad JSON · `422` invalid name                                                   |
| `POST /api/homes/:homeId/members`             | `{ name }`               | `201 { id, homeId, name }`                                 | `400` · `404` home · `422` name                                                       |
| `POST /api/homes/:homeId/bills`               | `{ title, totalCents }`  | `201 { id, homeId, title, totalCents, shares[] }`          | `400` · `404` home · `422` total / title / **no members**                             |
| `POST /api/bills/:billId/shares/:shareId/pay` | header `Idempotency-Key` | `200 { id, memberId, amountCents, paidAt }`                | `400` key missing/invalid · `404` bill or share · `409` already paid with another key |
| `GET /api/homes/:homeId/balances`             | –                        | `200 { balances: [{ memberId, name, outstandingCents }] }` | `404` home                                                                            |

### 5.2 Extra read endpoints (needed by the web page)

The page must "show the bills of a home and the shares of each bill", and the brief gives no read endpoint for that. We add:

| Method & path                  | Success                                                                          | Errors |
| ------------------------------ | -------------------------------------------------------------------------------- | ------ |
| `GET /api/homes/:homeId`       | `200 { id, name, members: [{ id, homeId, name }] }` (members in insertion order) | `404`  |
| `GET /api/homes/:homeId/bills` | `200 { bills: BillDto[] }`, newest first, shares in member order                 | `404`  |
| `GET /api/health`              | already exists                                                                   | –      |

These are read-only and additive, so no hidden test of the required contract can be affected.

### 5.3 Status code policy (decided once, applied everywhere)

| Code  | When                                                                                                                   |
| ----- | ---------------------------------------------------------------------------------------------------------------------- |
| `400` | Body is not valid JSON. `Idempotency-Key` missing, empty, or too long.                                                 |
| `404` | A resource named in the **URL** does not exist (home, bill, share, or share not under that bill). Also unknown routes. |
| `409` | State conflict: share already paid with a different key.                                                               |
| `422` | JSON parses, but the content is invalid (wrong type, out of range, blank). Also "home has no members".                 |
| `500` | Anything unexpected. Generic message, details only in logs.                                                            |

**Check order per request:** route params → resource exists (404) → body parse (400) → body validation (422) → business rules (422/409).
Rationale: the URL names the resource, so a missing resource is reported first. This matches the visible tests, which send valid bodies to missing homes. For **pay**, the header check (400) runs before the lookup. It is cheap and the brief lists it first. This order is written down in the README so it reads as a decision, not an accident.

> Alternative considered: validate the body before the DB lookup (saves a query on bad input). Both satisfy the visible tests. We pick URL-first because it is the more common REST convention. Revisit only if a hidden-test hint suggests otherwise.

---

## 6. API implementation: file by file

```
api/src/
├── index.ts               # builds the app, mounts routers, onError, notFound
├── app-types.ts           # AppEnv = { Bindings: Env; Variables: { requestId: string } }
├── lib/
│   ├── errors.ts          # HttpError class, notFound(), unprocessable(), conflict(), badRequest()
│   ├── validation.ts      # zod schemas + parseJsonBody(c, schema)
│   ├── ids.ts             # newId() = crypto.randomUUID()
│   └── time.ts            # nowIso() — one place, easy to fake in tests if needed
├── domain/
│   └── split.ts           # splitCents(total, memberIds) → pure
├── db/
│   ├── types.ts           # Row + DTO types, mappers
│   ├── homes.ts           # insertHome, getHome, homeExists
│   ├── members.ts         # insertMember (atomic position), listMembers
│   ├── bills.ts           # insertBillWithShares (batch), listBillsWithShares
│   ├── shares.ts          # payShare (conditional update), getShareInBill
│   └── balances.ts        # getBalances
└── routes/
    ├── homes.ts           # /homes, /homes/:homeId, /homes/:homeId/members, /homes/:homeId/balances
    ├── bills.ts           # /homes/:homeId/bills (GET + POST)
    └── payments.ts        # /bills/:billId/shares/:shareId/pay
```

### 6.1 `index.ts`

```ts
const app = new Hono<AppEnv>().basePath('/api')
app.get('/health', (c) => c.json({ status: 'ok' }))
app.route('/', homesRoutes)
app.route('/', billsRoutes)
app.route('/', paymentsRoutes)

app.notFound((c) => c.json({ error: 'Not found' }, 404))
app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status)
  console.error(err) // shows up in Workers observability
  return c.json({ error: 'Internal server error' }, 500)
})
export default app
```

- `HttpError` carries a narrow status type (`400 | 404 | 409 | 422`) so `c.json(..., err.status)` type-checks against Hono's `ContentfulStatusCode`.
- Hono's own `HTTPException` could be used. A small custom class keeps the message → JSON mapping explicit and easy to explain.
- Never leak SQLite error text to clients.

### 6.2 `lib/validation.ts`

Use **zod (v4)**. It is one dependency, the inferred types replace hand-written ones, and the error messages are readable.

```ts
const name = z.string().trim().min(1).max(100)
export const createHomeBody = z.object({ name })
export const createMemberBody = z.object({ name })
export const createBillBody = z.object({
  title: z.string().trim().min(1).max(200),
  totalCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
})

export async function parseJsonBody<S extends z.ZodType>(
  c: Context,
  schema: S,
): Promise<z.infer<S>> {
  let raw: unknown
  try {
    raw = await c.req.json()
  } catch {
    throw badRequest('Request body must be valid JSON')
  }
  const result = schema.safeParse(raw)
  if (!result.success) throw unprocessable(formatIssue(result.error))
  return result.data
}
```

Notes:

- `z.number()` rejects `'1000'` and `null` → 422 ✔. `.int()` rejects `10.5` ✔. `.positive()` rejects `0` and `-100` ✔. Also reject `NaN`/`Infinity`. They cannot come from JSON, but zod rejects them anyway.
- Use `.int()` + `.max(MAX_SAFE_INTEGER)` (or `z.int()` in v4, which is safe-integer by definition) so `1e20` is rejected. It is an "integer" per `Number.isInteger` but loses precision.
- Do **not** use `@hono/zod-validator`. It answers 400 by default, and we want an explicit 400-vs-422 split. One helper is clearer than a custom hook.
- `formatIssue` turns the first zod issue into a human message such as `"totalCents must be a positive whole number"`. Keep messages stable. The web shows them.

### 6.3 Handler sketches

**POST /homes**

```ts
const body = await parseJsonBody(c, createHomeBody)
const home = await insertHome(c.env.DB, { id: newId(), name: body.name, createdAt: nowIso() })
return c.json(toHomeDto(home), 201)
```

**POST /homes/:homeId/members**, with atomic position assignment and existence check in **one statement**:

```sql
INSERT INTO members (id, home_id, name, position, created_at)
SELECT ?1, h.id, ?2,
       COALESCE((SELECT MAX(position) FROM members WHERE home_id = h.id), 0) + 1,
       ?3
FROM homes h
WHERE h.id = ?4
RETURNING id, home_id, name, position, created_at;
```

- No row returned → the home does not exist → `404`. There is no separate "check then insert" step that could race.
- SQLite runs one write at a time, so `MAX(position)+1` cannot be read stale inside one statement. `members_home_position_unique` is the safety net. If it ever fires (`UNIQUE constraint failed`), retry once, then 500.
- Order of checks: the brief says 404 for a missing home. With a valid name that is what happens. For an invalid name **and** a missing home we return 404 (URL first), so do a cheap `homeExists` before body parsing, **or** parse the body first and accept 422. Pick one and test it (§5.3 → URL first: call `homeExists` first, then insert-select still guards the race).

**POST /homes/:homeId/bills**

1. `homeExists(homeId)` → else `404`.
2. `parseJsonBody(createBillBody)` → `400`/`422`.
3. `members = listMembers(homeId)` ordered by `position`. If empty → `422 "Home has no members"`.
4. `amounts = splitCents(totalCents, members.length)` (pure, §7.1).
5. Build `billId`, one `shareId` per member, then run **one `DB.batch([...])`**: insert bill, then insert each share. D1 runs a batch as **one transaction**. If any statement fails, nothing is written, so there is never a bill with missing shares.
6. Return `201` with the DTO built from the values we just wrote, in member order. No re-read is needed, which saves a round trip.

**GET /homes/:homeId/balances**

```sql
SELECT m.id AS member_id, m.name,
       COALESCE(SUM(CASE WHEN s.paid_at IS NULL THEN s.amount_cents END), 0) AS outstanding_cents
FROM members m
LEFT JOIN shares s ON s.member_id = m.id
WHERE m.home_id = ?1
GROUP BY m.id
ORDER BY m.position;
```

- `LEFT JOIN` + `COALESCE` → members with no shares, or all shares paid, get `0`. They are still listed.
- `404` comes from a `homeExists` check first. A home with no members returns `200 { balances: [] }`.
- Aggregate in SQL, not JS: one query, and SQLite does the integer sum.

**GET /homes/:homeId/bills**: two queries (bills, then all shares for those bills, `ORDER BY` bill then member position, joined through `members`). Group in JS with a `Map<billId, ShareDto[]>`. Avoid N+1. Use `WHERE s.home_id = ?` so a single query fetches all shares of the home.

**POST /bills/:billId/shares/:shareId/pay**: see §8.

---

## 7. Core algorithms

### 7.1 Split (`domain/split.ts`)

```ts
/**
 * Splits totalCents into `count` integer parts that add up to totalCents exactly.
 * The remainder goes one cent at a time to the earliest members:
 * 1000 / 3 → [334, 333, 333].
 */
export function splitCents(totalCents: number, count: number): number[] {
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) throw new RangeError('totalCents')
  if (!Number.isSafeInteger(count) || count <= 0) throw new RangeError('count')
  const base = Math.floor(totalCents / count)
  const remainder = totalCents % count // 0 ≤ remainder < count
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0))
}
```

Properties to unit-test:

- `sum(result) === totalCents` for many `(total, count)` pairs (loop or small random sample with a fixed seed).
- `max - min ≤ 1`.
- Non-increasing (earlier members get ≥ later members).
- `total < count` → some zeros, e.g. `splitCents(2, 3) = [1, 1, 0]`. This is why the schema allows `amount_cents = 0`.
- `count = 1` → `[total]`.

Why floor + remainder instead of `Math.round(total / n)`: rounding can over- or under-shoot the total. Floor plus handing out the remainder is exact by construction. All values stay well inside safe-integer range, so there are no float issues.

### 7.2 Member ordering

The "order the members were added" rule is backed by `members.position` (1, 2, 3 per home), not by `created_at`. Two inserts in the same millisecond would tie on `created_at`, and `rowid` order is an implementation detail. A `position` column with a `UNIQUE (home_id, position)` constraint makes the order explicit and enforced.

### 7.3 Outstanding balance

`outstanding = Σ amount_cents of the member's shares where paid_at IS NULL`, over all bills in the home. Computed on read, never stored, so it cannot drift from the shares.

---

## 8. Concurrency and idempotency: the hard part

### 8.1 Requirements restated

1. Missing `Idempotency-Key` → `400`.
2. Unknown bill, unknown share, or share not under that bill → `404`.
3. First successful pay → `200` with `paidAt`.
4. Same key again for the same share → `200` with the **identical** response (same `paidAt`). Must not pay twice.
5. Different key on an already paid share → `409`.
6. Two concurrent pays of the same share → exactly **one** succeeds. The other gets `409` (different key) or the same `200` replay (same key).

### 8.2 Why not "SELECT then UPDATE"

```
A: SELECT paid_at → NULL         B: SELECT paid_at → NULL
A: UPDATE SET paid_at = t1       B: UPDATE SET paid_at = t2   ← double pay, B overwrote A
```

D1 has **no interactive transactions** (no `BEGIN … SELECT … UPDATE … COMMIT` across awaits). A read-then-write is not protected, so the decision must be made **inside a single SQL statement**.

### 8.3 The algorithm: compare-and-set in one statement

```ts
// 1. Header
const key = c.req.header('Idempotency-Key')?.trim()
if (!key) throw badRequest('Idempotency-Key header is required')
if (key.length > 255) throw badRequest('Idempotency-Key is too long')

// 2. Atomic claim: only succeeds if the share exists under that bill AND is unpaid.
const paidAt = nowIso()
const claimed = await db.prepare(`
  UPDATE shares
     SET paid_at = ?1, payment_key = ?2
   WHERE id = ?3 AND bill_id = ?4 AND paid_at IS NULL
  RETURNING id, member_id, amount_cents, paid_at
`).bind(paidAt, key, shareId, billId).first<PaidShareRow>()

if (claimed) return c.json(toShareDto(claimed), 200)        // we won

// 3. We did not win: find out why with a plain read.
const share = await db.prepare(`
  SELECT id, member_id, amount_cents, paid_at, payment_key
    FROM shares WHERE id = ?1 AND bill_id = ?2
`).bind(shareId, billId).first<ShareRow>()

if (!share) {
  // Better message: tell the caller which one is missing.
  const billFound = await billExists(db, billId)
  throw notFound(billFound ? 'Share not found' : 'Bill not found')
}
if (share.payment_key === key) return c.json(toShareDto(share), 200)   // idempotent replay
throw conflict('Share is already paid')                                 // paid with another key
```

Why this is correct:

- SQLite runs one write at a time. Of two concurrent `UPDATE … WHERE paid_at IS NULL`, the first sets `paid_at`. The second's `WHERE` then matches **0 rows**. Exactly one winner, with no locks or transactions in our code.
- The loser reads the row **after** the winner committed, because its update had already run. So `share.paid_at` is set, and we compare keys: same key → replay `200` with the winner's stored `paidAt`. Different key → `409`.
- The replay returns the **stored** `paid_at`, never a fresh `nowIso()`, so `second.body.paidAt === first.body.paidAt` ✔.
- `shares_paid_state_consistent` guarantees no row is ever paid without a key, so the key comparison is always meaningful.
- The `bill_id = ?` in both statements makes a share under the wrong bill a 404. It cannot be paid through a different bill's URL.

Request-level behaviour table (all must be tested):

| Scenario                                | Result                                          |
| --------------------------------------- | ----------------------------------------------- |
| No header / blank header                | 400                                             |
| Bill missing                            | 404 "Bill not found"                            |
| Share missing / belongs to another bill | 404 "Share not found"                           |
| First pay                               | 200, `paidAt` set                               |
| Same key, sequential replay             | 200, identical body                             |
| Different key after paid                | 409                                             |
| 2 concurrent, different keys            | one 200 + one 409                               |
| 2 concurrent, same key                  | both 200, same `paidAt`                         |
| N (e.g. 10) concurrent, different keys  | exactly one 200, nine 409, balance reduced once |

### 8.4 Key scope decision

The key is scoped **per share**. Reusing a key on a _different_ share is treated as a new, independent payment. The brief only defines key semantics "for the same share". The client generates a fresh UUID per payment attempt anyway, and per-share scoping keeps the model to one column. Write this down as a decision. A stricter global-uniqueness option (a `UNIQUE (payment_key)` index plus a `422`/`409` on cross-share reuse) is listed as an alternative in §17.

### 8.5 Trade-off to present in the video

**Key on the share row vs. a separate idempotency table.**

- Chosen: column on `shares`. One atomic statement claims the share and records the key. Simple, no extra writes, easy to reason about.
- Cost: it only remembers the key that _succeeded_. A failed request's key is not remembered. That is fine here, because a failed pay changes nothing, so retrying it is safe anyway. It also cannot replay a stored _error_ response (Stripe-style). We don't need that, since our only non-200 outcomes are deterministic (404 stays 404, 409 stays 409).

### 8.6 Other "repeated request" concerns

- `POST /homes`, `/members`, `/bills` are **not** idempotent per the brief. Double-submit is prevented on the client (disabled buttons while pending). Server-side idempotency for these is listed as a non-goal.
- Adding a member while a bill is being created: the bill splits between the members that existed when we read them (snapshot). The batch is still atomic and internally consistent (sum = total). Documented as accepted behaviour.

---

## 9. Validation and error policy

| Input                                                | Rule                              | Error                                                     |
| ---------------------------------------------------- | --------------------------------- | --------------------------------------------------------- |
| Body not JSON / empty body on a JSON endpoint        | –                                 | 400 `Request body must be valid JSON`                     |
| Body is JSON but not an object (`[]`, `"x"`, `null`) | zod object                        | 422                                                       |
| `name` (home/member)                                 | string, trimmed, 1–100 chars      | 422                                                       |
| `title`                                              | string, trimmed, 1–200 chars      | 422                                                       |
| `totalCents`                                         | JS number, safe integer, > 0      | 422 `totalCents must be a positive whole number of cents` |
| Extra unknown fields                                 | ignored (zod strips)              | –                                                         |
| `Idempotency-Key`                                    | non-empty after trim, ≤ 255 chars | 400                                                       |
| Path IDs                                             | any string; unknown → 404         | 404                                                       |

- Names are stored **trimmed**. Duplicate member names in a home are **allowed**, since two people can share a name. The ID tells them apart.
- Unknown route → JSON 404. Wrong method on a known path → Hono gives 404 by default, which is acceptable and also JSON.
- All `HttpError` messages are short, user-facing English. The web shows them as-is.

---

## 10. Web app plan

### 10.1 Dependencies (each one explainable)

| Package                      | Why                                                                                                                                                      |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@tanstack/react-query`      | Loading/error/refetch state, cache updates after a pay, retry policy. It is what "clear loading/empty/error states" needs without hand-written reducers. |
| `zod`                        | Check every API response at runtime. A malformed or HTML 500 response becomes a handled error instead of a crash on `undefined.map`.                     |
| Plain CSS (`src/styles.css`) | No build plugin and nothing extra to explain. CSS variables for colors and spacing.                                                                      |

No form library. The forms have 1–2 fields, so controlled inputs are enough.

### 10.2 Routes

| Route file                 | URL              | Purpose                                                                                                           |
| -------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| `routes/__root.tsx`        | –                | Layout shell, header, `errorComponent`, `notFoundComponent`                                                       |
| `routes/index.tsx`         | `/`              | Create a home. List "recent homes" from `localStorage`, since there is no list-homes endpoint.                    |
| `routes/homes.$homeId.tsx` | `/homes/:homeId` | **The required page**: members, add-member form, add-bill form, bills with shares and pay buttons, balances panel |

`main.tsx` wraps `RouterProvider` in `QueryClientProvider`. The router gets `defaultErrorComponent` and `defaultPendingComponent`.

### 10.3 `lib/api.ts`: the one fetch wrapper

```ts
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 10_000)
  try {
    const res = await fetch(`/api${path}`, {
      ...init,
      signal: controller.signal,
      headers: { 'content-type': 'application/json', ...init.headers },
    })
    const text = await res.text()
    const json = safeJsonParse(text) // unknown | undefined, never throws
    if (!res.ok)
      throw new ApiError(res.status, errorMessageFrom(json) ?? `Request failed (${res.status})`)
    const parsed = schema.safeParse(json)
    if (!parsed.success) throw new ApiError(res.status, 'Unexpected response from server')
    return parsed.data
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (err instanceof DOMException && err.name === 'AbortError')
      throw new ApiError(0, 'The server took too long to answer')
    throw new ApiError(0, 'Could not reach the server')
  } finally {
    clearTimeout(timer)
  }
}
```

All crash paths are covered: network down, timeout, 500 with HTML body, 500 with JSON, 200 with an unexpected shape. Each becomes an `ApiError` with a readable message.

### 10.4 Query layer (`lib/queries.ts`)

- Keys: `['home', homeId]`, `['bills', homeId]`, `['balances', homeId]`.
- `useHome`, `useBills`, `useBalances` → `useQuery` with `retry: (count, err) => err.status >= 500 && count < 2`. Never retry 4xx.
- Mutations: `useCreateHome`, `useAddMember`, `useCreateBill`, `usePayShare`. On success → `invalidateQueries` for bills + balances, or `setQueryData` to patch the share in place for pay.

### 10.5 Pay flow (the part the brief cares most about)

**No optimistic update.** The share stays visibly unpaid until the server confirms. This is the literal requirement: "keeps the share unpaid and shows an error if the payment fails".

State per share row (`ShareRow` component):

```
idle ──click Pay──▶ paying (button disabled, spinner, "Paying…")
paying ──200──▶ paid (show paidAt, button gone)
paying ──409──▶ error "Already paid by someone else" + refetch bills → row turns paid
paying ──404──▶ error "This bill or share no longer exists" + refetch
paying ──5xx / timeout / network──▶ error "Payment failed. Try again." (still unpaid, Retry button)
```

**Idempotency key handling on the client:**

- Generate `crypto.randomUUID()` **once per payment attempt** and store it in a `useRef<Map<shareId, key>>`.
- **Retry after a 5xx/timeout reuses the same key.** If the first request actually reached the server and succeeded, but the response was lost or timed out, the retry gets a `200` replay instead of a `409`. This is the reason idempotency keys exist, and a good point for the video.
- Clear the key after a definitive answer (200/404/409).
- The button is disabled while the mutation is pending. Double-clicks never send two requests.

### 10.6 Loading / empty / error states (checklist)

| Area                  | Loading                                                                | Empty                                               | Error                                                                      |
| --------------------- | ---------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------- |
| Home (name + members) | skeleton header                                                        | "No members yet. Add one to start splitting bills." | `ErrorState` with message + Retry; 404 → "Home not found" + link home      |
| Bills list            | 3 skeleton cards; after ~1.5 s add "Still loading… the server is slow" | "No bills yet."                                     | `ErrorState` + Retry (the rest of the page still works)                    |
| Balances              | skeleton rows                                                          | "No members"                                        | inline error + Retry                                                       |
| Add bill form         | button "Adding…"                                                       | –                                                   | inline error under form (e.g. 422 "Home has no members"), form values kept |
| Pay                   | per-row "Paying…"                                                      | –                                                   | per-row error, share stays unpaid                                          |

Each section fails **independently**. A failing balances query must not blank the bills list. `aria-live="polite"` on status messages and `aria-busy` on loading regions.

### 10.7 Crash safety

- Route-level `errorComponent` plus one React error boundary around the page body, as a last resort with a "Reload" button.
- All API data passes zod before rendering, so there is no `undefined.map`.
- Money formatting uses integer math only:

```ts
export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`
}
```

- Money **input** ("12.34") → cents by **string parsing**, never `parseFloat(x) * 100` (`0.29 * 100 = 28.999…`):

```ts
// accepts "12", "12.3", "12.34"; rejects "", "-1", "1.234", "abc"
export function parseDollarsToCents(input: string): number | null {
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(input.trim())
  if (!m) return null
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
  return cents > 0 && Number.isSafeInteger(cents) ? cents : null
}
```

### 10.8 Components

```
web/src/
├── main.tsx                  # QueryClientProvider + RouterProvider
├── styles.css
├── lib/ api.ts  schemas.ts  queries.ts  money.ts  recentHomes.ts
├── components/
│   ├── ErrorState.tsx        # message + Retry
│   ├── EmptyState.tsx
│   ├── Skeleton.tsx
│   ├── SlowHint.tsx          # shows text after N ms of pending
│   ├── MemberList.tsx + AddMemberForm.tsx
│   ├── AddBillForm.tsx
│   ├── BillCard.tsx          # title, total, list of ShareRow
│   ├── ShareRow.tsx          # member name, amount, paid badge / Pay button, row error
│   └── BalancesPanel.tsx
└── routes/ __root.tsx  index.tsx  homes.$homeId.tsx
```

`ShareRow` shows the **member name**, not the ID, by joining `memberId` against the home's members (already loaded). If the member is unknown, fall back to "Unknown member" rather than crashing.

### 10.9 Demonstrating case 7 (500 / slow) for the video

- **Slow:** Chrome DevTools → Network → "Slow 3G". Loading skeletons and the "server is slow" hint appear.
- **Down / 500:** stop the API process while the web dev server runs. The Vite proxy answers 500/502 with non-JSON. The page shows error states and stays usable.
- **Optional dev-only chaos:** a Hono middleware active only when `env.CHAOS === '1'` (set in `api/.dev.vars`, which is git-ignored) that delays or 500s a configurable share of requests. It is never on in tests or prod. Only add it if time allows, and keep it under 20 lines.

---

## 11. Testing strategy

### 11.1 Visible tests (must pass, unmodified)

`homes.test.ts` (3), `bills.test.ts` (8 + 5 parametrised), `payments.test.ts` (9). Run `pnpm test` after every API milestone.

### 11.2 Our extra API tests (new files only)

`api/test/split.test.ts`: pure unit tests of `splitCents` (§7.1 properties, including `[1,1,0]`, large totals, `count=1`, guards throwing).

`api/test/edge-cases.test.ts`: what the hidden tests most likely probe:

**Homes & members**
- Blank / whitespace / missing / non-string / 101-char name → 422. Invalid JSON → 400.
- Name is trimmed in the response.
- Members added concurrently (`Promise.all` of 5) → all 201, distinct positions, balances list all 5.
- Member on a missing home with an invalid body → 404 (pins the check order).

**Bills**
- `totalCents`: `0`, `-1`, `10.5`, `'1000'`, `null`, `true`, `[]`, `1e20`, missing → 422.
- Missing/blank title → 422. Invalid JSON → 400.
- `1` cent across 3 members → `[1, 0, 0]`. `2` → `[1, 1, 0]`.
- Shares are in member insertion order and each `memberId` belongs to the home.
- No members → 422 **and no bill row is written** (check `GET /homes/:id/bills` is empty).
- Missing home → 404 even with an invalid body.

**Pay**
- Blank `Idempotency-Key: "   "` → 400.
- Share of bill A paid via bill B's URL → 404, and the share stays unpaid.
- **Concurrent, different keys:** `Promise.all` of 2 (and of 10) → exactly one 200, rest 409. Balance reduced exactly once.
- **Concurrent, same key:** `Promise.all` of 2 → both 200 with an identical `paidAt`.
- Replay after 409: the original key still replays 200.
- Paying share 1 does not affect share 2 (other member's balance unchanged).
- Response never includes `payment_key` / `paymentKey`.

**Balances**
- Home with members and no bills → all zero, in order.
- Home with no members → `200 { balances: [] }`.
- Fully paid member → `0`, still listed.
- Bills of **another** home do not leak into this home's balances.

**Errors**
- Unknown route → 404 with JSON `{ error }`.
- Every error response in the suite has `typeof body.error === 'string'`. Add a small local `expectError(res, status)` helper inside our own test file, **not** in `helpers.ts`.

**Schema-level (via `env.DB` directly)**
- Insert a bill with `total_cents = 0` → throws (CHECK).
- Insert a share pointing at a member of another home → throws (composite FK).
- Insert a share with `paid_at` but no `payment_key` → throws.

  These prove the constraints actually work, which is good material for the video.

> Concurrency note (checked on Day 2): `Promise.all` does interleave requests in workerd tests, but the gap between two local D1 statements is so small that a naive SELECT-then-UPDATE **still passed** every HTTP concurrency test. It only failed once a 20 ms pause was added between the read and the write. In production that gap is a network round trip, so the race is real. The HTTP tests (`payments-edge-cases.test.ts`) therefore only check outcomes. The proof of atomicity is `api/test/shares-race.test.ts`: it forces the worst order by hand (both requests read "unpaid", then both claim) and fails for any read-then-write design. Verified by temporarily swapping in a broken `claimShare`.

### 11.3 Web tests (stretch, only if time allows)

`pnpm test` only runs the API package, so web tests are not graded. If time allows: Vitest + Testing Library + MSW in `web/`, with a `test:web` script. Cover: ShareRow stays unpaid on 500; retry reuses the idempotency key; page renders the error state on non-JSON 500; `parseDollarsToCents` table test.

### 11.4 Manual QA script (before recording)

1. Create home → empty states visible.
2. Try to add a bill → 422 "no members" shown inline.
3. Add 3 members, add a $10.00 bill → shares $3.34 / $3.33 / $3.33.
4. Pay one → row turns paid, balances update.
5. Open the same page in two tabs, pay the same share in both → one succeeds, the other shows "already paid" and refreshes.
6. Throttle to Slow 3G → skeleton + slow hint.
7. Kill the API → error states, no white screen. Restart → Retry works.

---

## 12. The 7 required cases: where each is handled and tested

| #   | Case                             | Server handling                                                                               | Client handling                                                                                           | Tests                                                                       |
| --- | -------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1   | Home with no members             | `422 "Home has no members"` before any write; balances → `[]`                                 | Empty state + inline form error                                                                           | visible `rejects a home with no members`; extra: no bill row written        |
| 2   | Amount 0 / negative / not whole  | zod `.int().positive()` + safe-int → 422; DB `CHECK typeof='integer' AND > 0` as backstop     | `parseDollarsToCents` blocks it before sending; server message shown if it gets through                   | visible `it.each`; extra: `true`, `[]`, `1e20`, missing; raw-SQL CHECK test |
| 3   | Uneven division                  | `splitCents` floor + remainder to earliest by `position`                                      | Shows exact cents                                                                                         | visible `334/333/333` + sum; extra: `[1,0,0]`, property loop                |
| 4   | Same payment sent twice          | key stored on share; replay returns stored row → identical 200                                | Retry reuses the same key                                                                                 | visible replay test; extra: replay after a 409                              |
| 5   | Concurrent pay of the same share | single conditional `UPDATE … WHERE paid_at IS NULL RETURNING`; loser re-reads → 409 or replay | 409 → "already paid" + refetch                                                                            | extra: 2-way and 10-way `Promise.all` (different + same key)                |
| 6   | Bill/share does not exist        | `WHERE id=? AND bill_id=?`; then distinguish bill vs share for the message → 404              | 404 → message + refetch                                                                                   | visible both 404s; extra: share under the wrong bill                        |
| 7   | API 500 / slow                   | `onError` → JSON 500, no leaked internals                                                     | Timeout (10 s), slow hint, zod-checked responses, error boundaries, per-section errors, no optimistic pay | manual QA; optional web tests                                               |

---

## 13. Tooling, typing and quality gates

- **TypeScript:** both packages are already `strict` + `noUncheckedIndexedAccess`. Never use `any`, `as any`, or `// @ts-ignore`. Use `unknown` + zod/narrowing. D1 calls are typed via generics: `.first<ShareRow>()`, `.all<MemberRow>()`.
- **Env types:** `api/worker-configuration.d.ts` is generated by `wrangler types` on `postinstall`. We do not change `wrangler.jsonc` unless the optional `CHAOS` var is added. In that case, run `pnpm --filter bill-splitter-api cf-typegen`.
- **Hono typing:** `new Hono<AppEnv>()` so `c.env.DB` is a typed `D1Database`.
- **Biome:** run `pnpm check:fix` then `pnpm check`. Import order is enforced (organizeImports). Keep the style: single quotes, no semicolons.
- **Install deps:**

  ```bash
  pnpm --filter bill-splitter-api add zod
  pnpm --filter bill-splitter-web add zod @tanstack/react-query
  ```

  Re-run `pnpm approve-builds` only if pnpm asks.
- **Pre-commit routine (manual):** `pnpm check && pnpm typecheck && pnpm test && pnpm build`.
- **Optional CI:** `.github/workflows/ci.yml` running the exact grader command on push. It is cheap and shows that a fresh clone passes. It catches a missing `routeTree.gen.ts` or lockfile drift.

---

## 14. Milestones and commit plan

Roughly 2–3 days. Small commits, each one green on `check` + `typecheck`.

### Day 1: foundation and Part 1

| #   | Commit                                                        | Done when                                                            |
| --- | ------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1   | `chore: add PLAN.md`                                          | –                                                                    |
| 2   | `feat(db): initial schema with named constraints`             | `0001_init.sql`; schema smoke test (raw-SQL CHECK/FK tests) passes   |
| 3   | `feat(api): error handling, JSON 404/500, validation helpers` | `HttpError`, `onError`, `notFound`, `parseJsonBody`; health still OK |
| 4   | `feat(api): create home and add members`                      | `homes.test.ts` green                                                |
| 5   | `test(api): homes and members edge cases`                     | blank names, bad JSON, concurrent member adds                        |

### Day 2: Part 2 API

| #   | Commit                                                   | Done when                                                   |
| --- | -------------------------------------------------------- | ----------------------------------------------------------- |
| 6   | `feat(domain): splitCents with unit tests`               | `split.test.ts` green                                       |
| 7   | `feat(api): create bill with atomic batch insert`        | `bills.test.ts` green                                       |
| 8   | `feat(api): pay share with idempotency and CAS update`   | pay tests green                                             |
| 9   | `feat(api): balances`                                    | `payments.test.ts` fully green → **all visible tests pass** |
| 10  | `test(api): concurrency, idempotency and 404 edge cases` | §11.2 suite green                                           |
| 11  | `feat(api): read endpoints for the web page`             | `GET /homes/:id`, `GET /homes/:id/bills` + tests            |

### Day 3: web, docs, video

| #   | Commit                                                  | Done when                          |
| --- | ------------------------------------------------------- | ---------------------------------- |
| 12  | `feat(web): api client, schemas, query client`          | typecheck green                    |
| 13  | `feat(web): home page (create + recent homes)`          | manual check                       |
| 14  | `feat(web): bills page with members, bills, balances`   | loading/empty/error states visible |
| 15  | `feat(web): pay share with per-row state and key reuse` | manual QA §11.4 passes             |
| 16  | `style(web): basic styling and accessibility`           | –                                  |
| 17  | `docs: README decisions, API summary, how to demo`      | –                                  |
| 18  | (optional) `ci: run check, typecheck and test`          | green on GitHub                    |

**Buffer:** keep half a day for surprises: D1 composite FK quirks, TS 7 / Vitest 5 / workerd version issues, and the video re-take.

---

## 15. README "Decisions" section (draft)

> ### Decisions
>
> 1. **Paying a share is one conditional `UPDATE`, not read-then-write.** D1 has no interactive transactions, so `UPDATE shares SET paid_at, payment_key WHERE id = ? AND bill_id = ? AND paid_at IS NULL RETURNING …` lets SQLite pick exactly one winner. A request that loses re-reads the row: same `Idempotency-Key` → returns the stored result (200), different key → 409. Double payment is impossible even under concurrent requests.
> 2. **The idempotency key is stored on the share row and scoped per share.** A share can only be paid once, so there is exactly one successful key per share. A separate idempotency table would add a write and a join with no benefit here. The cost: failed attempts are not remembered. That is safe because a failed pay changes nothing. The web client reuses the same key when it retries after a timeout, so a "lost response" never turns into a 409.
> 3. **Member order is an explicit `position` column with `UNIQUE (home_id, position)`, assigned inside the insert statement.** The remainder-cents rule depends on insertion order. Timestamps can tie and `rowid` order is an implementation detail, so the order is stored and enforced by the schema.
>
> _(Also documented: 400 vs 422 policy; 404 checked before body validation; composite FKs so a share cannot mix homes; no optimistic UI for payments.)_

Also add to the README: an **API summary** table, a **constraints** table (§4.3), **how to run**, and an **AI usage** note (which tools, where), matching the form.

---

## 16. Video script (target 2:00, hard cap < 3:00)

The form field is titled "2-Minute Code Walkthrough", but its description says "under 3 minutes". **Aim for about 2:00** so both readings are satisfied. The grader asks for exactly three things: **architecture**, **data flow**, **one technical trade-off**. Cover only those, in that order, and skip a feature tour.

| Time      | Show                                                  | Say (≈ 290 words total at a calm pace)                                                                                                                                                                                                                                                                                                        |
| --------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:10 | Running app                                           | "A bill splitter: homes, members, bills split to the cent, each member pays their share."                                                                                                                                                                                                                                                     |
| 0:10–0:40 | Architecture diagram (§3)                             | **Architecture.** React + TanStack Router/Query → Vite proxy → Hono Worker → D1. Worker layers: routes (HTTP), domain (pure split), db (all SQL). The schema is the last line of defense: name 3 constraints and what each stops.                                                                                                             |
| 0:40–1:10 | Create-bill data flow, then `split.ts`                | **Data flow.** POST bill → 404 if the home is missing → zod: 422 if the amount is invalid → read members by `position` → 422 if there are none → `splitCents` floor + remainder (1000/3 → 334/333/333) → bill + shares in one atomic `batch` → 201. Then pay → balances computed on read.                                                     |
| 1:10–1:45 | `payments.ts` + `shares-race.test.ts` passing         | **Trade-off.** Compare-and-set `UPDATE … WHERE paid_at IS NULL RETURNING` instead of SELECT-then-UPDATE, because D1 has no interactive transactions. The key is stored on the share row instead of in an idempotency table: simpler and one write, but failed attempts aren't remembered, which is safe because a failed pay changes nothing. |
| 1:45–2:00 | Browser with the API killed / Slow 3G, then click Pay | The share stays unpaid, an error is shown, retry reuses the key, and the page doesn't crash.                                                                                                                                                                                                                                                  |

Rules for recording: write the script out and rehearse twice with a timer. Have the diagram and files open in tabs beforehand, with no live typing. Zoom the editor to ≥ 16 px. Record at 1080p. After uploading, **open the link in a private window** to confirm anyone can view it (Loom: "Anyone with the link"; YouTube: Unlisted, not Private).

---

## 17. Risks, open questions and non-goals

### Risks

| Risk                                                                      | Mitigation                                                                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Hidden tests expect a different 400/422 split (e.g. 400 for a blank name) | Follow the brief's only explicit example (bad amount → 422) and apply it consistently. Document it.                            |
| Hidden tests expect body validation before the 404 check                  | Low likelihood. The check order lives in each handler and is easy to swap. Pinned by our own test so the change is deliberate. |
| Composite FK / named-constraint syntax rejected by D1                     | Verified on Day 1, commit 2. Fallback: simple FKs (§4.2 note).                                                                 |
| Bleeding-edge toolchain (TS 7, Vitest 5, Vite 8, Biome 2.6) quirks        | Don't upgrade anything. Use the lockfile as-is.                                                                                |
| Large homes → many statements in one batch                                | D1 batches handle hundreds of statements. Optionally cap members per home (e.g. 100) with a 422 and document it.               |
| `routeTree.gen.ts` out of date → web typecheck fails on a fresh clone     | Run `pnpm dev`/`pnpm build` after adding routes and commit the regenerated file.                                               |

### Open questions (decide, document, move on)

- **Key reused on a different share:** chosen = independent (per-share scope). Alternative = global `UNIQUE(payment_key)` → 422.
- **Bills list order:** chosen = newest first (`created_at DESC, rowid DESC`).
- **Members added after a bill:** they owe nothing for older bills. Bills are snapshots.

### Non-goals (explicitly out of scope)

Auth/users, editing or deleting homes/members/bills, unpaying a share, custom/unequal splits, currencies other than USD-style cents, idempotency on create endpoints, pagination, deployment to a real Cloudflare account.

---

## 18. Final submission checklist

- [ ] Repo created from the template, **public**.
- [ ] `pnpm install && pnpm check && pnpm typecheck && pnpm test` passes on a **fresh clone**.
- [ ] `pnpm build` passes.
- [ ] Visible tests and `helpers.ts` are byte-identical to the originals (`git diff origin-template -- api/test/helpers.ts api/test/*.test.ts` is empty, except new files).
- [ ] `grep -rnE ':\s*any\b|as any|<any>' api/src web/src` finds nothing (no `any` types).
- [ ] ≥ 3 named constraints in `api/migrations/0001_init.sql`, each explained in the README.
- [ ] Every error path returns `{ "error": string }` (covered by tests).
- [ ] All 7 cases handled and covered (§12).
- [ ] README has **Decisions** (3), API summary, constraints table, run instructions, AI usage note.
- [ ] Video ≈ 2:00 (hard cap < 3:00) shows architecture, data flow, one trade-off. Link checked in a private window.
- [ ] I can explain every line, especially `pay`, `splitCents`, the member insert, and each constraint.
- [ ] `AI_LOG.md` is up to date, and the AI answer (§19.3) matches it and the README.
- [ ] Self-audit answer (§19.4) names files/lines that exist in the final code, and the tests it cites pass.
- [ ] All 4 form fields filled (§19).

---

## 19. Submission form: the 4 shareables

The final Google Form asks for four things. Each one is planned here so none of them is left to the last hour.

| #   | Field                                            | Source                           | Ready when                              |
| --- | ------------------------------------------------ | -------------------------------- | --------------------------------------- |
| 1   | GitHub repository URL                            | Public repo from the template    | §18 checklist green on a fresh clone    |
| 2   | Code walkthrough video (Loom / unlisted YouTube) | §16 script                       | Link opens in a private window          |
| 3   | AI Assistance & Code Audit                       | `AI_LOG.md` kept during the work | §19.3 answer written from the log       |
| 4   | Edge-Case & Robustness Self-Audit                | §8, §10, §12 + tests             | §19.4 answer cites real files and tests |

### 19.1 Repository URL

- Public, created via **Use this template**, with a clear README: overview, how to run, API summary, constraints table, **Decisions** (§15), AI usage, and a link to the video.
- Paste the URL of the **repo root** (not a branch or file). Check it while logged out.

### 19.2 Video

See §16. Put the same link at the top of the README.

### 19.3 AI Assistance & Code Audit

The form asks which parts were AI-generated **and** what you changed or handled yourself. The answer has to be true, and it will be checked against the live call. So:

- **Keep `AI_LOG.md` from day 1** (commit it or keep it local). One line per AI-assisted change: date · tool · file/area · what it produced · what you changed or verified.

  ```
  <date> · <tool> · <file or area> · <what the AI produced> · <what you changed, decided or verified>
  (example shape only — write real entries, never invented ones)
  ```
- Mention AI use in commit messages or PR descriptions where it applies, so the history and the answer agree.
- **Answer structure** (fill in from the log; don't invent anything):
  1. _Tools used:_ e.g. Claude Code (planning, scaffolding), … (whatever was actually used).
  2. _What was generated:_ list the files and areas honestly (e.g. "initial PLAN.md", "first draft of the React components", "test boilerplate").
  3. _What I did or changed myself:_ concrete edge cases you designed, verified or fixed, e.g. the concurrency approach and its test, the 400/422 policy, client key reuse on retry, integer-only money parsing, the constraint choices. Only list ones that are true.
  4. _How I verified it:_ every visible + extra test run, manual QA (§11.4), and the fact that you can explain each line.
- Keep it to **120–200 words**. Specific beats long.

### 19.4 Edge-Case & Robustness Self-Audit (pick TWO)

Pick one **server-side** and one **client-side** failure mode. Between them they show both halves of the stack. For each one: _the failure → what the code does → why it doesn't crash or corrupt data → the test or demo that proves it._ Point to real files. Update the drafts below to match the final code.

**Draft 1: Two concurrent payments of the same share (race / double payment)**

> _Failure:_ two members (or a double-click, or a retry) send `POST /api/bills/:billId/shares/:shareId/pay` at the same moment. A read-then-write would let both see "unpaid" and both mark it paid.
> _Handling:_ `api/src/routes/payments.ts` claims the share with one statement, `UPDATE shares SET paid_at=?, payment_key=? WHERE id=? AND bill_id=? AND paid_at IS NULL RETURNING …`. SQLite applies writes one at a time, so exactly one request updates a row. The other updates 0 rows, then re-reads the share: if its `Idempotency-Key` matches the stored one it gets the same 200 (same `paidAt`), otherwise a JSON 409. The `shares_paid_state_consistent` CHECK guarantees a paid row always has its key.
> _Proof:_ `api/test/shares-race.test.ts` forces the worst interleaving (both requests read the share as unpaid, then both claim it) and checks that only the first claim succeeds. I confirmed that test fails if the guard is removed. `api/test/payments-edge-cases.test.ts` also fires 10 concurrent pays with different keys (exactly one 200, nine 409, balance drops once) and 5 with the same key (all 200, identical `paidAt`).

**Draft 2: The API times out or returns a 500 / non-JSON body**

> _Failure:_ the Worker is slow, down, or returns a 500 (possibly an HTML proxy error page). Naive code would hang forever, throw on `JSON.parse`, or crash rendering `undefined.map`.
> _Handling:_ `web/src/lib/api.ts` wraps every call with an `AbortController` timeout (10 s), reads the body as text and parses it without throwing, then validates success bodies with zod. Every failure (network, timeout, 5xx, bad shape) becomes a typed `ApiError` with a readable message. TanStack Query retries only 5xx. Each page section shows its own error state with a Retry button, and a route error boundary is the last resort. For payments there is no optimistic update: the share stays unpaid and shows the error. Retry reuses the same `Idempotency-Key`, so if the first request actually succeeded server-side, the retry gets a 200 replay instead of a double charge or a 409.
> _Proof:_ `web/src/lib/api.test.ts` (HTML 500, JSON 404, wrong-shape 200, network failure, timeout). In a browser run, a pay that got an HTML 500 stayed unpaid with an error, and the retry sent the same `Idempotency-Key` and succeeded. Shown in the video with Slow 3G and with the API stopped.

Backup options if you'd rather pick different ones: **unexpected null / wrong-type payload** (`totalCents: null`, `'1000'`, `10.5`, `1e20` → zod → JSON 422; DB `CHECK typeof(total_cents)='integer'` as backstop), or **home with no members** (422 before any write; the atomic batch means no orphan bill).

Note on "rate limits" (the form's example): the app has no rate limiting, and that is out of scope. Don't claim it. If asked, say it would be added at the Cloudflare layer (WAF rate-limiting rules / Workers Rate Limiting binding) and answer `429` with `{ "error": … }`.

Keep each answer to **80–130 words**.
