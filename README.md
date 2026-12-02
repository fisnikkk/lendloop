# LendLoop

**Borrow what you need. Lend what you don't.**

A neighborhood tool-lending board. Neighbors list tools, ask to borrow them for a few days, and get notifications and overdue reminders that run in n8n.

|                        |                                                                          |
| ---------------------- | ------------------------------------------------------------------------ |
| Frontend               | Next.js 16 (App Router), React 19, TypeScript, Tailwind                  |
| Sign-in                | Clerk                                                                    |
| Data and backend logic | Convex                                                                   |
| Automation             | n8n 2.49 (three workflows, exported in [`n8n/workflows`](n8n/workflows)) |
| Tests                  | Vitest + `convex-test` (36 tests, no account needed to run them)         |

## Contents

1. [Run it locally](#run-it-locally)
2. [Environment variables](#environment-variables)
3. [What is in the app](#what-is-in-the-app)
4. [Architecture](#architecture)
5. [Roles and rules](#roles-and-rules)
6. [Automation with n8n](#automation-with-n8n)
7. [Security and data-minimization decisions](#security-and-data-minimization-decisions)
8. [Tests](#tests)
9. [What I would change for production](#what-i-would-change-for-production)
10. [Known limits](#known-limits)

## Run it locally

You need Node 24 or newer and a free Clerk account. Docker is optional (step 4).

### 1. Install

```bash
npm install
cp .env.example .env.local
```

### 2. Clerk

1. Create an application in the [Clerk dashboard](https://dashboard.clerk.com).
2. Copy its publishable key and secret key into `.env.local`.
3. Activate Clerk's **Convex integration** and copy the app's **Frontend API URL** (it looks like `https://verb-noun-00.clerk.accounts.dev`). The [Convex + Clerk guide](https://docs.convex.dev/auth/clerk) shows where. You need the URL in step 3.

4. Add three claims to the session token. Clerk's Convex integration only adds `aud`, so without this step every user is called "Neighbor" and has no email. In **Sessions → Customize session token**, make the claims:

   ```json
   {
     "aud": "convex",
     "given_name": "{{user.first_name}}",
     "email": "{{user.primary_email_address}}",
     "email_verified": "{{user.email_verified}}"
   }
   ```

   These are the only personal details the app reads: the first name (shown to neighbors), and the email with its verified flag (where reminders go, and how step 5 finds you). Clerk renews the token every 60 seconds, so a user who signed in before this change gets the new claims within a minute.

### 3. Convex

```bash
npm run dev
```

The first run asks where the backend should live. **Choose a local deployment** for the simplest setup: n8n and Convex then talk to each other on your machine. (With a cloud deployment, n8n must be reachable from the internet, for example n8n Cloud or a tunnel.)

Leave it running, and in a second terminal set the backend's settings. Generate the two secrets with `openssl rand -hex 32`:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
npx convex env set N8N_WEBHOOK_URL http://localhost:5678/webhook/lendloop/loan-event
npx convex env set LENDLOOP_WEBHOOK_SECRET <secret A>
npx convex env set LENDLOOP_CALLBACK_SECRET <secret B>
```

The app is now at <http://localhost:3000>.

### 4. n8n

First put the two secrets where n8n can read them:

```bash
cd n8n
cp .env.example .env        # paste secret A and secret B, same values as in Convex
```

**Option A: with Node.** This is how the workflows were developed and tested. Set `LENDLOOP_CONVEX_SITE_URL=http://127.0.0.1:3211` in `n8n/.env`, then from the `n8n` folder:

```bash
set -a; source .env; set +a
export N8N_BLOCK_ENV_ACCESS_IN_NODE=false NODE_FUNCTION_ALLOW_BUILTIN=crypto
npx n8n@2.49.9 import:workflow --separate --input=./workflows
npx n8n@2.49.9 publish:workflow --id=lendloopErrors0001
npx n8n@2.49.9 publish:workflow --id=lendloopNotify0001
npx n8n@2.49.9 publish:workflow --id=lendloopRemind0001
npx n8n@2.49.9 start
```

**Option B: with Docker.** The same image version and settings, in [`n8n/docker-compose.yml`](n8n/docker-compose.yml). Keep `LENDLOOP_CONVEX_SITE_URL=http://host.docker.internal:3211` in `n8n/.env`.

```bash
docker compose up -d
docker compose exec n8n n8n import:workflow --separate --input=/workflows
docker compose exec n8n n8n publish:workflow --id=lendloopErrors0001
docker compose exec n8n n8n publish:workflow --id=lendloopNotify0001
docker compose exec n8n n8n publish:workflow --id=lendloopRemind0001
docker compose restart n8n
```

On Linux a container cannot reach a Convex backend that listens only on this machine's loopback address, so use Option A there, or a cloud Convex deployment.

Either way, n8n's editor is at <http://localhost:5678> (it asks you to create a local owner account the first time) and the three workflows are there, published.

### 5. Make yourself an admin

Sign in to the app once, then:

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
```

If your sign-in has no verified email, pass `"userId"` with your id from the `users` table instead of `"email"`. There is deliberately no screen or public function for this. See [Roles and rules](#roles-and-rules).

### 6. Try the automation

- **Request notification.** With a second account, ask to borrow a tool. A few seconds later the request shows what was sent, for example: _Notification sent today: "Ben asked to borrow your Cordless drill"_. That line is the record of the mock message: n8n reports the subject back and deliberately keeps no copy of successful runs.
- **Overdue reminders.** Open "LendLoop - Overdue reminders" in n8n and run it from the _Run now (manual test)_ trigger. It only finds loans whose end date has passed, so to see one, approve a loan and set its `endDate` to a past day in the Convex dashboard. The loan then shows _Reminder sent today: "Please return the …"_. Run it again: nothing is sent twice.
- **Failure handling.** Stop n8n and make a request. Within seconds _Admin → Automation problems_ shows the delivery as failed and waiting for a retry. Start n8n again and the next retry delivers it.

## Environment variables

Secrets live in three places and never in the repo. `.env.example` and `n8n/.env.example` list every name.

| Where                          | Name                                                                         | What it is                                      |
| ------------------------------ | ---------------------------------------------------------------------------- | ----------------------------------------------- |
| `.env.local` (Next.js)         | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`                      | Clerk keys                                      |
| `.env.local` (Next.js)         | `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL` | Written by `npx convex dev`                     |
| Convex deployment              | `CLERK_JWT_ISSUER_DOMAIN`                                                    | Clerk issuer URL, used to verify sign-in tokens |
| Convex deployment              | `N8N_WEBHOOK_URL`                                                            | Production URL of the n8n webhook               |
| Convex deployment + `n8n/.env` | `LENDLOOP_WEBHOOK_SECRET`                                                    | Signs Convex → n8n requests                     |
| Convex deployment + `n8n/.env` | `LENDLOOP_CALLBACK_SECRET`                                                   | Signs n8n → Convex requests                     |
| `n8n/.env`                     | `LENDLOOP_CONVEX_SITE_URL`                                                   | Where n8n reaches Convex's HTTP endpoints       |

The backend's settings are declared once, with types, in [`convex/convex.config.ts`](convex/convex.config.ts).

## What is in the app

- **Public page** (`/`): the tagline, a "Sign in to lend or borrow" button, and a read-only list of tools that are available today, showing name and category only.
- **Board** (`/board`): every listed tool with its availability (available, on loan until a date, overdue), filterable by category. Ask to borrow a tool for a date range.
- **My listings** (`/listings`): add, edit and delete your tools (name, category, condition, short description).
- **My requests** (`/requests`): what you asked to borrow, its status, and what automation did for it.
- **Incoming requests** (`/incoming`): requests for your tools. Approve, decline, mark a loan returned.
- **Admin** (`/admin`): all loans, Trusted Lender badges, and failed automation runs. Admins also get a "Remove listing" button on the Board.

## Architecture

```
 Browser ── Clerk sign-in ──▶ Next.js (pages only, no API routes)
    │
    │  Convex client, carrying the Clerk token
    ▼
 Convex ─────────────────────────────────────────────────────────────
   queries / mutations     every one checks who is calling (convex/lib/auth.ts)
   tables                  users, tools, loans,
                           notificationEvents (outbox),
                           automationActivity (idempotency + "what happened"),
                           automationErrors
        │                                              ▲
        │ signed POST, with retries                    │ signed GET / POST
        ▼                                              │
 n8n ─────────────────────────────────────────────────────────────────
   Request notification    webhook → verify → claim → send → report result
   Overdue reminders       daily → fetch overdue → claim → send → report result
   Error handler           any failed run → report to Convex
```

The Next.js app has no server code of its own. Pages are client components that talk to Convex, and Convex is the only place that reads or writes data. That keeps every permission decision in one layer.

```
app/                 pages (public page, board, listings, requests, incoming, admin)
components/, lib/    shared interface pieces and small helpers
convex/
  schema.ts          tables and indexes
  lib/auth.ts        requireUser / requireAdmin: every permission check
  lib/signing.ts     HMAC signing and verification (both directions)
  lib/outbox.ts      queues a loan event in the same transaction as the change
  tools.ts, loans.ts, users.ts     the app's functions
  notifications.ts   Convex → n8n delivery, with retries
  automation.ts      what n8n may do in Convex (internal functions)
  http.ts            the signed HTTP endpoints n8n calls
  *.test.ts          tests
n8n/
  workflows/         the three exported workflows
  docker-compose.yml, .env.example
```

## Roles and rules

Two roles, `user` and `admin`. The role is a field on the user's row in Convex.

| Action                               | User            | Admin           | Enforced in                                       |
| ------------------------------------ | --------------- | --------------- | ------------------------------------------------- |
| See the public list (name, category) | signed out too  | signed out too  | `tools.listPublic`                                |
| Create a listing                     | yes             | yes             | `tools.create`                                    |
| Edit a listing                       | own only        | own only        | `tools.update`                                    |
| Remove a listing                     | own only        | **any**         | `tools.remove`                                    |
| Ask to borrow                        | others' tools   | others' tools   | `loans.request`                                   |
| Approve or decline a request         | on own tools    | on own tools    | `loans.decide`                                    |
| Cancel a request                     | own, while open | own, while open | `loans.cancel`                                    |
| Mark a loan returned                 | on own tools    | on own tools    | `loans.markReturned`                              |
| See all loans                        | no              | **yes**         | `loans.listAll`                                   |
| Mark a Trusted Lender                | no              | **yes**         | `users.setTrustedLender`                          |
| See failed automation runs           | no              | **yes**         | `automation.listErrors`                           |
| Change a role                        | no              | no              | `users.setRole` (internal: CLI or dashboard only) |

How it is enforced:

- **Every function derives the caller from the verified token.** No function accepts a user id to decide what the caller may do.
- **Checks live in Convex, not in the UI.** The interface hides buttons as a courtesy; the functions refuse on their own. `convex/access.test.ts` calls each function as the wrong person and expects a refusal.
- **Admin is not a superuser.** The brief gives admins three powers (remove any listing, view all loans, mark Trusted Lender), and that is all they get. An admin cannot edit someone's listing or answer someone's request.
- **Roles cannot be changed from a browser.** `setRole` is an internal function, so it is not part of the public API at all. Signing in again never touches the role.
- **Rules that are not about roles are enforced too**: no borrowing your own tool, no double-booking approved days, no dates in the past, a 30-day cap, one open request per person per tool, length limits on text.

## Automation with n8n

Three workflows, exported from a running n8n 2.49.9 into [`n8n/workflows`](n8n/workflows).

### 1. Request notification (`request-notification.json`)

When a request is created or its status changes (approved, declined, cancelled, returned), Convex calls the n8n webhook.

1. The mutation that changes the loan also writes a row to `notificationEvents` in the same transaction (an outbox), and schedules delivery. If the change rolls back, so does the event.
2. A Convex action POSTs the event to n8n, signed.
3. n8n verifies the signature and timestamp. A bad one gets a `401`, and the run is marked failed so it is visible.
4. n8n **claims** the message in Convex under the key `notification:<eventId>`. If Convex delivers the same event twice, the second run finds the claim and stops.
5. n8n sends the notification. This step is a mock: the message is built in one node, and its subject line is reported back to Convex so the app can show what was "sent". Swapping in the Send Email, Slack or Discord node is a one-node change.
6. n8n reports `sent` or `failed` back to Convex under the same key.

### 2. Overdue reminders (`overdue-reminders.json`)

Every day at 09:00 (and on demand from a manual trigger, for testing):

1. n8n calls `GET /automation/overdue-loans`, signed. Convex returns approved loans whose end date has passed and that have not had today's reminder.
2. For each loan n8n claims `reminder:<loanId>:<date>`, sends the reminder (mock, as above), and reports the result.

### 3. Error handler (`error-handler.json`)

Set as the error workflow of the other two. When a run fails, it posts the workflow name and error message to Convex, where admins see it under _Automation problems_.

### Signing, in both directions

```
signature = hex( HMAC-SHA256( secret, timestamp + "." + target + "." + body ) )
headers:    x-lendloop-timestamp, x-lendloop-signature
```

- `timestamp` is checked to be within 5 minutes, so a captured request cannot be replayed later.
- `target` is the endpoint (`/automation/claim`, or `loan-event` for the webhook), so a signature for one endpoint is useless on another.
- `body` is the exact bytes sent. n8n verifies against the raw request body, not a re-serialized copy.
- Each direction has its own secret. Leaking one does not let an attacker forge the other direction.
- Comparison is constant-time on both sides. A missing secret means every request is refused, never accepted.

### No duplicates

One rule covers notifications and reminders: **claim, then send, then report**, all under one idempotency key.

| Situation                                          | What happens                                                  |
| -------------------------------------------------- | ------------------------------------------------------------- |
| The same event or the same day's run arrives twice | The second claim is refused. Nothing is sent.                 |
| The result is reported twice                       | The second write changes nothing. `sent` is final.            |
| The message was sent but the report was lost       | The claim is still there, so it is not sent again.            |
| The send failed                                    | n8n reports `failed`. The next attempt may claim it again.    |
| n8n died between claim and send                    | The claim goes stale after 30 minutes and may be taken again. |

The trade-off is deliberate: in the "sent but report lost" case the app shows the reminder as "being sent" instead of "sent". I chose that over the alternative, which is telling someone twice.

### Nothing fails silently

- **Convex → n8n**: five attempts with growing waits (1, 5, 15, 60 minutes). Admins see the problem from the first failed attempt, and after the last one the event is marked `failed` for good. A missing webhook URL or secret is reported the same way.
- **Inside n8n**: the HTTP nodes retry three times. Any failed run triggers the error workflow, which reports to Convex.
- **If Convex itself is unreachable**, the failed runs remain in n8n's execution list. The workflows keep data for failed runs for that reason.

### Bonus: activity on each loan

`automationActivity` is also what the app shows. My requests, Incoming requests and Admin show lines such as _Reminder sent 2 days ago: "Please return the Cordless drill"_ under each loan.

## Security and data-minimization decisions

**Access**

- All authorization is in Convex functions and is covered by tests (see [Roles and rules](#roles-and-rules)).
- The public query returns `id`, `name` and `category`, and a test asserts those are the only keys.
- Other people's email addresses and user ids never reach a browser. The board shows a first name and the Trusted Lender badge. The admin's lender list has no emails either.
- Only an email address that Clerk has verified is stored, since it is where reminders go.
- Input is validated on the server: types by Convex validators, lengths and date rules in the functions.
- Listings are soft-deleted, so loan history keeps its tool name and nothing dangles.

**The n8n boundary**

- n8n can do four things in Convex: list overdue loans, claim a message, report a result, report an error. Those are internal functions behind signed endpoints. It cannot read users, tools or anything else.
- Payloads carry only what one message needs. A loan event has the recipient's first name and email, the other person's first name, the tool name, the dates and the status. No ids of people, no descriptions, no contact details of the other party. Tests assert the exact keys.
- The first node after verification copies those fields and drops the raw request.
- Successful runs are not kept in n8n, because their data contains names and emails: the workflows are set to save failed runs only, so a successful run disappears from the execution list at once and is deleted for good on n8n's next pruning pass. Failed runs are kept for a week so they can be debugged. What the app keeps is the subject line, which has first names and the tool name and no contact details.
- The error report contains the workflow name and error message, not the data the run was handling.
- Secrets are in the Convex deployment's settings and n8n's environment. The exported workflow files contain none; they refer to `$env.…` by name.
- A rejected request gets `{"error":"unauthorized"}` and nothing else. The reason goes to the server log.

## Tests

```bash
npm test          # 36 tests, about a second, no accounts or services needed
npm run lint
npm run typecheck
```

- `convex/access.test.ts`: each rule in the table above, called as the right and the wrong person.
- `convex/automation.test.ts`: the signed webhook call and its exact payload; retries and the final failure record; rejected signatures (missing, wrong secret, wrong endpoint, stale, no secret configured); and the duplicate-protection table above, case by case.

The workflows were also exercised against a real n8n 2.49.9 and a local Convex backend: a real borrow request end to end, a duplicate delivery, a wrong secret, a stale timestamp, a forced send failure, a second reminder run on the same day, and a retry after a failed reminder. The exported files were then imported into a clean n8n and run again.

## What I would change for production

- **Real delivery.** Replace the two mock nodes with an email provider, and handle bounces and unsubscribes.
- **Secrets.** Move them from n8n's environment to n8n's external secrets (or a vault), and rotate them on a schedule. The verifier would accept the current and the previous secret during a rotation.
- **n8n hardening.** `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` lets every workflow on the instance read its environment. That is acceptable on a single-purpose instance and not on a shared one; there I would move signing into a small custom node. Also: Postgres instead of SQLite, queue mode, SSO, and the webhook behind a gateway with an IP allowlist and rate limit.
- **Replay protection.** Add a nonce store on top of the 5-minute window. Today a replay inside the window is harmless because every write is idempotent, but that is a property I would rather not depend on.
- **Rate limits** on the mutations (requests per person per hour) with Convex's rate-limiter component.
- **Time zones.** Days are compared in UTC with one day of tolerance. A real deployment would store a time zone per neighborhood and send reminders at 09:00 local time.
- **Roles.** Manage admins in the identity provider (Clerk organizations or roles) and keep an audit log of admin actions: who removed which listing, who granted which badge.
- **Privacy.** A way to delete an account and its data, retention limits on `automationActivity` and `automationErrors`, and a data-processing agreement with whoever delivers the email.
- **Scale.** The list queries read up to 200 rows and look up availability per tool. With real volume I would paginate and keep an "out until" date on the tool, updated when a loan changes.
- **Monitoring.** Alert on rows in `automationErrors` and on events stuck in `pending`, instead of waiting for an admin to open the page.
- **CI.** Run lint, typecheck and tests on every push, and add browser tests for the signed-in pages.

## Known limits

- Notifications and reminders are mocked: they are built and their subject line is recorded, not emailed.
- An admin is created from the command line; there is no screen for it, on purpose.
- Returning a tool is confirmed by its owner. A borrower cannot mark their own loan returned.
- Manual test runs in n8n do not trigger the error workflow. That is how n8n works; scheduled and webhook runs do.
- One open request per person per tool.
