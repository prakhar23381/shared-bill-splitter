# Shared Bill Splitter

A bill splitter for a shared home: create a home, add members, add a bill that is split to the cent, and let each member pay their share.

**Video walkthrough:** _link to be added_

```bash
pnpm install
pnpm dev          # api on :8787, web on http://localhost:5173
pnpm test         # API tests (visible + extra), run inside the Workers runtime
pnpm test:web     # web unit tests (money parsing, API client failure handling)
pnpm check && pnpm typecheck && pnpm build
```

## Architecture

```
React + TanStack Router + TanStack Query   (web/)
  └─ lib/api.ts: one fetch wrapper → timeout, safe JSON parse, zod-checked responses, ApiError
        │  /api/*  (Vite dev proxy)
Hono on Cloudflare Workers                 (api/)
  ├─ routes/   HTTP only: params, validation, status codes
  ├─ domain/   splitCents(): pure, no I/O
  └─ db/       every SQL statement, typed rows → JSON shapes
        │
Cloudflare D1 (SQLite)                     (api/migrations/0001_init.sql)
  └─ named constraints reject bad data even if the code has a bug
```

**Data flow of a bill:** `POST /api/homes/:homeId/bills` → 404 if the home is missing → zod checks the body (400 bad JSON, 422 bad values) → members are read in the order they were added → 422 if there are none → `splitCents` → bill and shares are written in **one D1 batch** (a transaction: all rows or none) → 201.

**Data flow of a payment:** the page generates an `Idempotency-Key` → `POST /api/bills/:billId/shares/:shareId/pay` → one conditional `UPDATE … WHERE paid_at IS NULL RETURNING` → 200, or, if it did not win, re-read: same key → the stored result again (200), other key → 409, missing → 404 → the page updates that share and refetches balances.

## Decisions

1. **Paying a share is one conditional `UPDATE`, not read-then-write.** D1 has no interactive transactions, so `UPDATE shares SET paid_at = ?, payment_key = ? WHERE id = ? AND bill_id = ? AND paid_at IS NULL RETURNING …` lets SQLite pick exactly one winner when two requests race. A request that did not win re-reads the row: same `Idempotency-Key` → the stored result (same `paidAt`), different key → 409. `api/test/shares-race.test.ts` forces the worst interleaving (both requests read "unpaid" first) and fails for a read-then-write version. The HTTP concurrency tests alone did not catch that bug locally, because the gap between two local D1 calls is too small.
2. **The idempotency key is stored on the share row and scoped per share.** A share can be paid once, so there is exactly one successful key per share. A separate idempotency table would add a write and a join for no benefit here. Trade-off: failed attempts are not remembered. That is safe because a failed payment changes nothing. The web page reuses the same key when the user retries after a timeout or 5xx, so a lost response turns into a 200 replay, not a 409 or a double payment.
3. **Member order is an explicit `position` column with `UNIQUE (home_id, position)`, assigned inside the insert.** The "extra cents go to the first members" rule depends on the order members were added. Timestamps can tie and `rowid` order is an implementation detail. `INSERT … SELECT MAX(position) + 1 … FROM homes WHERE id = ?` also makes "home not found" and "append to the end" one atomic statement.

Smaller choices: status codes are 400 for unreadable JSON or a missing key, 422 for readable but invalid input, 404 is checked before the body (the URL names the resource), and every error is `{ "error": string }`, including unknown routes and 500s. The payment UI is not optimistic: a share only shows as paid after the server confirms.

## API

| Method & path                                                     | Success                       | Errors                                    |
| ----------------------------------------------------------------- | ----------------------------- | ----------------------------------------- |
| `POST /api/homes` `{ name }`                                      | 201 `{ id, name }`            | 400, 422                                  |
| `POST /api/homes/:homeId/members` `{ name }`                      | 201 `{ id, homeId, name }`    | 400, 404, 422                             |
| `POST /api/homes/:homeId/bills` `{ title, totalCents }`           | 201 bill with `shares`        | 400, 404, 422 (amount, title, no members) |
| `POST /api/bills/:billId/shares/:shareId/pay` + `Idempotency-Key` | 200 share                     | 400, 404, 409                             |
| `GET /api/homes/:homeId/balances`                                 | 200 `{ balances }`            | 404                                       |
| `GET /api/homes/:homeId` (extra, for the page)                    | 200 `{ id, name, members }`   | 404                                       |
| `GET /api/homes/:homeId/bills` (extra, for the page)              | 200 `{ bills }`, newest first | 404                                       |

## Database constraints

All in `api/migrations/0001_init.sql`, each named:

| Constraint                                                                | Stops                                                                                        |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `members_home_fk`, `bills_home_fk`                                        | Members or bills of a home that does not exist                                               |
| `shares_bill_same_home_fk`, `shares_member_same_home_fk`                  | A share linking a bill of one home to a member of another (composite FKs on `(id, home_id)`) |
| `bills_total_positive_integer`                                            | Totals that are 0, negative, fractional or text (`typeof(total_cents) = 'integer'`)          |
| `shares_amount_non_negative_integer`                                      | Negative or fractional shares (0 is allowed: 2 cents / 3 members = 1, 1, 0)                  |
| `shares_bill_member_unique`                                               | Charging a member twice for one bill                                                         |
| `members_home_position_unique`                                            | Two members in the same order slot, which would make the cent rule ambiguous                 |
| `shares_paid_state_consistent`                                            | A paid share without the key that paid it, or a key without `paid_at`                        |
| `homes_name_not_blank`, `members_name_not_blank`, `bills_title_not_blank` | Blank or oversized text                                                                      |

What the schema cannot express: "shares add up to the total" is a cross-row rule. It is guaranteed by `splitCents` (floor plus the remainder, integers only), by the single batch write, and by tests. `api/test/schema.test.ts` writes bad rows directly to D1 to prove each constraint fires.

## The required cases

| Case                          | Handling                                                                                                                                          | Tests                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Home with no members          | 422 before any write; balances answer `[]`                                                                                                        | `bills-edge-cases`, `read-endpoints`                          |
| Amount 0, negative, not whole | zod `z.int().positive()` (safe integers only) → 422; DB `CHECK` as backstop; the form parses dollars as text, never `parseFloat * 100`            | `bills.test`, `bills-edge-cases`, `schema.test`, `money.test` |
| Amount does not divide evenly | Remainder cents one each to the earliest members                                                                                                  | `split.test`, `bills-edge-cases`                              |
| Same payment twice            | Stored key → same 200 response, paid once                                                                                                         | `payments.test`, `payments-edge-cases`                        |
| Two payments at once          | Conditional `UPDATE`; loser gets 409 or the replay                                                                                                | `shares-race`, `payments-edge-cases`                          |
| Bill or share does not exist  | 404 "Bill not found" / "Share not found"; a share under the wrong bill is 404                                                                     | `payments-edge-cases`                                         |
| API 500 or slow               | 10 s timeout, non-JSON bodies handled, responses checked by zod, per-section error states with retry, "server is slow" hint, route error boundary | `web/src/lib/api.test.ts`, manual QA                          |

## AI usage

Claude Code was used for planning, code and tests. [`AI_LOG.md`](AI_LOG.md) records what it produced and what I changed or checked by hand.

---

# Original assignment

## SDE Intern Assignment: Shared Bill Splitter

Welcome. In this assignment you build a small bill splitter for a shared home. It has two parts:

1. **Homes and members:** create a home and add members to it.
2. **Bill splitting:** split a bill between the members. Each member pays their own share.

The assignment is small on purpose. We want correct, safe, and clear code. We do not want many features.

## What we look at

- **Your code passes the tests.** The tests decide, not opinion. You get the visible tests. We also run extra tests that you do not see.
- **Your code is safe when things go wrong.** Wrong input, repeated requests, and two requests at the same time must not break your data.
- **Your code is typed.** Use TypeScript. Do not use `any`.
- **You understand your code.** You record a short video and explain it.

Take your time. A careful, correct solution is better than a fast one. We expect 2 to 3 days of real work.

## Stack (required)

- **API:** Hono on Cloudflare Workers
- **Database:** Cloudflare D1 (SQLite). The binding is `DB` in `api/wrangler.jsonc`.
- **Web:** React, Vite, TanStack Router
- **Language:** TypeScript on both sides
- **Tests:** Vitest, running inside the Workers runtime
- **Quality:** Biome. `pnpm check` and `pnpm typecheck` must pass.

You choose the rest (styling, form library, validation library). Pick tools you can explain.

## The task

The assignment has two parts. Do Part 1 first. Part 2 builds on it.

**Database.** Write the schema as SQL migration files in `api/migrations/`. For example `0001_init.sql`. The tests apply every file in this folder. Your schema must have **at least 3 named constraints** that protect the data. For example a foreign key, a `CHECK`, or a `UNIQUE` key. Be ready to explain what each constraint stops.

**Errors.** Every error response is JSON: `{ "error": "message" }`.

## Part 1: Homes and members

Create a home and add members to it. The order in which members are added matters in Part 2.

#### `POST /api/homes`

- Request: `{ "name": string }`
- Success: `201` `{ id, name }`

#### `POST /api/homes/:homeId/members`

- Request: `{ "name": string }`
- Success: `201` `{ id, homeId, name }`
- Errors: `404` home not found

Visible tests: `api/test/homes.test.ts`.

## Part 2: Bill splitting

Add a bill to a home, split it between the members, and let each member pay their share.

All amounts are whole **cents** (integers). `100` cents is 1 dollar. Never use decimals for money.

#### `POST /api/homes/:homeId/bills`

- Request: `{ "title": string, "totalCents": number }`
- Success: `201` `{ id, homeId, title, totalCents, shares: [{ id, memberId, amountCents, paidAt: null }] }`
- Errors: `404` home not found. `422` total is not a positive whole number, or the home has no members.

#### `POST /api/bills/:billId/shares/:shareId/pay`

- Request: header `Idempotency-Key`
- Success: `200` `{ id, memberId, amountCents, paidAt }`
- Errors: `400` key missing. `404` bill or share not found. `409` share already paid with a different key.

#### `GET /api/homes/:homeId/balances`

- Success: `200` `{ balances: [{ memberId, name, outstandingCents }] }`
- Errors: `404` home not found

**Rules**

- **Split.** A bill is split between all members of the home. The shares always add up to `totalCents`. If the amount does not divide evenly, the extra cents go to the members one by one, in the order the members were added to the home. Example: 1000 cents between 3 members gives `334`, `333`, `333`.
- **Pay.** Paying marks one share as paid and sets `paidAt`. If the same `Idempotency-Key` is sent again for the same share, answer `200` with the same result. Do not pay twice. If two requests pay the same share at the same time, only one may succeed.
- **Balances.** `outstandingCents` is the sum of the member's unpaid shares, across all bills of the home. List the members in the order they were added.

Visible tests: `api/test/bills.test.ts` and `api/test/payments.test.ts`.

#### Web page

Build one page that:

- shows the bills of a home and the shares of each bill,
- lets a member pay a share,
- shows clear **loading**, **empty**, and **error** states,
- keeps the share unpaid and shows an error if the payment fails.

The page must not crash when the API answers with an error or is slow.

## Cases you must handle

You must handle these cases and talk about them in your video:

1. A home with no members.
2. An amount that is zero, negative, or not a whole number.
3. An amount that does not divide evenly.
4. The same payment request sent twice.
5. Two members paying the same share at the same time.
6. A bill or share that does not exist.
7. The API answers with a 500 error or is slow. The web page must not crash.

## Run it

This is a pnpm workspace. Install once at the root.

```bash
pnpm install
pnpm dev          # api on :8787 and web on :5173
```

Open http://localhost:5173. The starter page shows a title. `/api/health` returns `{ "status": "ok" }`.

```bash
pnpm test         # run the visible tests in api/test
pnpm check        # Biome: format and lint. Must pass.
pnpm check:fix    # fix what Biome can fix
pnpm typecheck    # tsc on both packages. Must pass.
pnpm build        # production build of the web app
```

`pnpm dev` applies your migrations to a local database before it starts the API.

If pnpm says some build scripts were ignored, run `pnpm approve-builds` and allow `esbuild` and `workerd`.

When you change `api/wrangler.jsonc`, refresh the `Env` types:

```bash
pnpm --filter bill-splitter-api cf-typegen
```

## Rules for the tests

- The visible tests are in `api/test`. They start with a failing result. Your job is to make them pass.
- Do **not** change the visible tests or `api/test/helpers.ts`. We compare them with the original.
- We run extra tests after you submit. They test the cases in "Cases you must handle" more closely.

## AI policy

You can use AI tools. Tell us which ones and where in your answers on the form.
You must understand every line you submit. We check this with your video and in a live call. "The AI wrote it" is not an answer.

## How to submit

1. Click **Use this template**, then **Create a new repository**. Make the repository **public**.
2. Build your solution in your new repository. Small, clear commits are welcome.
3. Update this README with a short section called **Decisions**. Write 3 decisions you made and why.
4. Record a video of **3 minutes or less** (Loom or unlisted YouTube). Show the architecture, the data flow, and one trade-off you made. Make sure anyone with the link can view it.
5. Paste the repository link and the video link in the application form.

We will run `pnpm install && pnpm check && pnpm typecheck && pnpm test` on your repository.
