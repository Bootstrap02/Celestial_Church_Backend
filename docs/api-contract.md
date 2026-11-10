# API contract (v1)

Base path `/api/v1`. Every response: `{ success, message, data }`; errors: `{ success:false, message, error:{ code, details? } }`.
The frontend dummy API (`VITE_USE_MOCK_API=true`) mirrors these paths, shapes and error codes.

## Auth

| Method | Path                  | Auth   | Notes                                                                                                                            |
| ------ | --------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------- |
| POST   | /auth/login           | public | `{email,password}` -> `{user, accessToken, refreshToken}`. 401 `INVALID_CREDENTIALS`, 403 `ACCOUNT_DISABLED`, 429 `RATE_LIMITED` |
| POST   | /auth/refresh         | public | `{refreshToken}`; single-use, rotates. Reusing a spent token revokes all sessions. 401 `INVALID_TOKEN`                           |
| POST   | /auth/logout          | token  | `{refreshToken?}` ends that device's session                                                                                     |
| GET    | /auth/me              | token  | current user with role-derived `permissions`                                                                                     |
| POST   | /auth/forgot-password | public | always 200 (same answer for unknown emails)                                                                                      |
| POST   | /auth/reset-password  | public | `{token,password}`; single use, 30 min. 400 `INVALID_RESET_TOKEN`                                                                |
| POST   | /auth/change-password | token  | `{currentPassword,newPassword}`; other devices signed out                                                                        |

## Admin records (permission-checked on the server, derived from role on every request)

| Resource   | Permission                                         |
| ---------- | -------------------------------------------------- |
| /people    | `person:read` / `person:write`                     |
| /shepherds | `shepherd:read` / `shepherd:write`                 |
| /users     | `user:read` / `user:write` + role assignment rules |

Role assignment: highest-authority -> all but highest-authority; super-admin -> field roles, user-admin, financial-admin; user-admin -> field roles; others none. Nobody changes their own role or status.

## Change requests (edits and removals need approval)

Creating records is direct (user admins create shepherds, people and field-officer logins; Super Admins/Pastor create other admins).
Editing or removing needs approval: `PATCH`/`DELETE` on /people, /shepherds, /users require `person:update`, `shepherd:update`, `user:update` (Super Admin, Pastor only).
User admins hold `change:request` instead.

| Method                                                                                                   | Path                         | Notes                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET                                                                                                      | /change-requests?status=     | approvers see their queue; requesters see their own                                                                                                    |
| POST                                                                                                     | /change-requests             | `{resource, resourceId, action: update\|delete, payload?, reason}` -> 201 pending. Passwords are refused. Finance types return 409 `NOT_AVAILABLE_YET` |
| POST                                                                                                     | /change-requests/:id/approve | needs `change:approve`; not your own request (403 `SELF_APPROVAL`); applies the change; response shows `failureReason` if applying failed              |
| POST                                                                                                     | /change-requests/:id/reject  | same rules, optional `note`                                                                                                                            |
| POST                                                                                                     | /change-requests/:id/cancel  | requester only, while pending                                                                                                                          |
| Multiple roles: users carry `roles` (list); `role` is the first. Permissions are the union of all roles. |

## Church structure (`/organisation`)

Levels, bottom to top: parish, archdiocese, superintendency, general-superintendency, region. A parish has exactly one archdiocese.

| Method | Path                                 | Permission                                                                                                 |
| ------ | ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| GET    | /organisation/units                  | `organisation:read` (user admins)                                                                          |
| POST   | /organisation/units                  | `organisation:write`                                                                                       |
| PATCH  | /organisation/units/:id              | `organisation:update` (Super Admin/Pastor; user admins use a change request, resource `organisation-unit`) |
| GET    | /organisation/units/:id/appointments | `organisation:read`                                                                                        |
| POST   | /organisation/appointments           | `organisation:write`; one current holder per post (409 `POST_ALREADY_HELD`)                                |
| POST   | /organisation/appointments/:id/end   | `organisation:write`; history is kept                                                                      |
| GET    | /organisation/my-parishes            | any signed-in officer: parishes under them                                                                 |

## Finance (`/finance`) - amounts are integer kobo, rates are basis points (500 = 5%)

| Method   | Path                                | Permission / notes                                                                                                                                               |
| -------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET/POST | /finance/rules                      | `rule:read` / `rule:propose`. Financial admin's rule is `pending`; Accountant General's own is approved at once (pending church confirmation)                    |
| POST     | /finance/rules/:id/approve, /reject | `finance:approve`; not your own proposal                                                                                                                         |
| GET      | /finance/parishes                   | `payment:write`, for the entry form                                                                                                                              |
| POST     | /finance/payments                   | `payment:write`. `{parishId, amountKobo, paidAt, reference?, note?}`. Shares computed from the rule and the officers in post on `paidAt`; stored with a snapshot |
| POST     | /finance/payments/:id/reverse       | `finance:edit` (Accountant General, Pastor). New opposite record, never an edit                                                                                  |
| GET      | /finance/payments                   | finance staff see all; officers see only parishes under them and only their own share line                                                                       |
| GET      | /finance/earnings/me                | `earning:read`; monthly totals. Parish priests earn nothing                                                                                                      |

## Unpaid months (backlog)

A parish owes a payment for every month from its `billingStartPeriod`. Nothing is stored for a missed month; it is worked out from payments.

- Any payment settles the OLDEST unpaid month first (`coversPeriod`), or a chosen unpaid month. Shares are worked out as usual.
- Earnings are credited in the month the money arrives (`period`), not the month it settles. (Pending church confirmation.)
- No fixed monthly amount exists yet, so any amount settles a month. (Pending church confirmation.)
- Earnings never carry over: payouts are whatever was earned that month.
  | Method                                                               | Path                          | Notes                                                                                                      |
  | -------------------------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
  | GET                                                                  | /finance/parishes/:id/invoice | `{unpaid:[{period,status:overdue\|due}], hasBacklog, nextToSettle}`; officers only for parishes under them |
  | GET                                                                  | /finance/arrears              | parishes with unpaid months, within the viewer's reach                                                     |
  | Errors: 400 `PERIOD_NOT_OWED` when the chosen month is already paid. |

## Monthly payouts (`/payouts`) - approving sends NO money

Each person is paid what they earned in the month (money received that month, reversals netted off). No carry-over; vacant levels and the central remainder are never paid.

| Method                                        | Path                                     | Permission / notes                                                                                                                                                                                                                                                                                                |
| --------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET                                           | /payouts                                 | `payout:read` (financial admin, Accountant General)                                                                                                                                                                                                                                                               |
| POST                                          | /payouts                                 | `payout:prepare`; `{period:'2026-10'}`; only finished months (409 `PERIOD_NOT_CLOSED`); one live list per month (409 `PAYOUT_EXISTS`)                                                                                                                                                                             |
| POST                                          | /payouts/:id/approve, /reject            | `payout:approve` (Accountant General, Pastor). Approval re-checks the payments: 409 `PAYOUT_STALE` with `details` if anything changed, so reject and prepare again                                                                                                                                                |
| Sending: only `approved` batches can be sent. |
| Method                                        | Path                                     | Permission / notes                                                                                                                                                                                                                                                                                                |
| ---                                           | ---                                      | ---                                                                                                                                                                                                                                                                                                               |
| POST                                          | /payouts/:id/send                        | `payout:send` (Accountant General, Pastor). One transfer per person to their CONFIRMED bank details. Blocked (409 `PAYOUT_SEND_BLOCKED`) unless approved and `PAYSTACK_PAYOUTS_ENABLED=true`. Safe to repeat: paid people are skipped, only failed transfers retry (new `-rN` reference). Mock mode sends nothing |
| GET                                           | /payouts/:id/transfers                   | `payout:read`; per-person status `pending/success/failed/reversed`, `isReal` is false for mock/test                                                                                                                                                                                                               |
| POST                                          | /payouts/bank-accounts/:personId/confirm | `payout:approve`; bank details must be confirmed once (and again after any change) before a payout reaches them                                                                                                                                                                                                   |

### Payout timetable, failed transfers and parish record

The server prepares, audits and sends on a fixed monthly timetable (Nigerian time). **A list that the Accountant General has not audited and approved is never sent**, by the scheduler or by hand; approval is re-checked from the database before every group.

- 1st: the list for the month that just ended is prepared automatically (`automatic: true`), and kept current while it is still `pending`.
- 6th-7th: the Accountant General audits and approves (or rejects).
- 8th, 08:00: an approved list goes to Paystack as bulk transfers, 100 people per call, one call per minute (`PAYOUT_*` env settings).
  | Method                                           | Path                                | Permission / notes                                                                                                                 |
  | ------------------------------------------------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
  | GET                                              | /payouts/schedule                   | `payout:read`; timetable, `stage` per list, send progress, `sendingEnabled`, `mode`                                                |
  | POST                                             | /payouts/:id/send                   | `payout:send`; "start/continue sending now". 409 `PAYOUT_SEND_BLOCKED` unless approved; the scheduler then carries on 100 a minute |
  | GET                                              | /payouts/problems?period=2026-10    | `payout:read`; `failed` (failed/reversed/stuck, with `reason`, `attempts`) and `noBank` (approved but no confirmed bank details)   |
  | POST                                             | /payouts/transfers/:id/retry        | `payout:send`; only failed/reversed; new `-rN` reference; never retries an unknown outcome                                         |
  | POST                                             | /scheduler/tick                     | header `x-cron-secret` = `CRON_SECRET`; for an outside timer to wake a sleeping host. 401 if unset/wrong                           |
  | GET                                              | /finance/parishes/search?q=         | `finance:read`; by priest name, parish name or code                                                                                |
  | GET                                              | /finance/parishes/:id/record(.xlsx) | `finance:read`; totals, shares by level, months, unpaid months, every ledger row incl. reversals/corrections                       |
  | Each payout line also carries `bank` (`confirmed | unconfirmed                         | missing`), and each payout `automatic`, `dueAt`, `stage`, `sending`.                                                               |

## Called payments (`/levies`)

A regional head or general superintendent calls the parishes under him to pay a set amount for a stated reason (e.g. "Christmas offering"). Paid by hand to the caller, confirmed by the caller. It is separate from the central ledger: no Paystack, no earnings shares. Standing payments (Thanksgiving for adults, Thanksgiving for children, Christmas) are NOT built yet: where their money goes is pending the church's confirmation.

| Method                                                                                                        | Path                                                     | Who / notes                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET                                                                                                           | /levies/options                                          | the units this person may call a payment for (empty for everyone else)                                                                                                                                   |
| GET                                                                                                           | /levies                                                  | calls the person called, must approve, or must pay. A priest sees only his own parish's line                                                                                                             |
| POST                                                                                                          | /levies                                                  | `levy:create` AND heading a region or general superintendency; `{title, reason?, amountKobo, dueDate?, unitId}`. A regional head's call opens at once; a general superintendent's is `awaiting-approval` |
| POST                                                                                                          | /levies/:id/approve, /decline                            | only the regional head above the general superintendent (not the Pastor, not the Accountant General); decline needs `note`                                                                               |
| POST                                                                                                          | /levies/:id/entries/:parishId/submit                     | only that parish's priest, only on an `open` call; needs `reference` or an https `receiptUrl`                                                                                                            |
| POST                                                                                                          | /levies/:id/entries/:parishId/confirm, /decline, /record | only the caller. decline needs `note`; `record` = money he received himself                                                                                                                              |
| POST                                                                                                          | /levies/:id/close, /cancel                               | only the caller; cancel only while nothing is confirmed                                                                                                                                                  |
| Receipts are a reference or a link to the receipt picture for now; uploading the picture itself is not built. |

### Earnings rule: nobody earns from the parish he runs

An officer above parish level who is also the current priest of a parish pays like any priest; for THAT parish his level counts as vacant (the share stays in the central account, levels are not skipped). He earns normally from every other parish. Payments already recorded are not recalculated.

## Paystack payment accounts and webhook

Every parish priest pays into his own Paystack dedicated (virtual) account; it settles into the central account the Accountant General sets up in Paystack.

| Method                                                                                                                                                             | Path                                        | Permission / notes                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST                                                                                                                                                               | /finance/payment-accounts/:parishId         | `account:provision`; needs a current priest with an email (409 `NO_PRIEST`, `PRIEST_EMAIL_REQUIRED`); idempotent                                                                                                                                                                                                                                              |
| POST                                                                                                                                                               | /finance/payment-accounts/provision-missing | `account:provision`; up to 20 per call; `{created, failed, remaining}`                                                                                                                                                                                                                                                                                        |
| GET                                                                                                                                                                | /finance/payment-accounts                   | `finance:read`                                                                                                                                                                                                                                                                                                                                                |
| GET                                                                                                                                                                | /finance/my-payment-account                 | any signed-in user with `self:read`; the priest's own account, or those of parishes beneath an officer; `isMock` true for demo numbers                                                                                                                                                                                                                        |
| GET                                                                                                                                                                | /finance/unmatched-payments                 | `finance:read`; money that arrived but could not be placed                                                                                                                                                                                                                                                                                                    |
| POST                                                                                                                                                               | /webhooks/paystack                          | public; trusted only by the HMAC-SHA512 `x-paystack-signature` of the RAW body (401 otherwise). `charge.success`: matched by account number, confirmed with Paystack, recorded as a payment (`source:'paystack'`, backlog rules apply), idempotent by reference. `transfer.*`: updates the payout transfer. Unmatched money is kept for review, never guessed |
| Bank details are entered with the person (`bankAccount` on POST/PATCH /people, via change request for user admins); responses only ever show the last four digits. |

## Payment corrections (`/corrections`)

A payment is never edited. Only the person who posted it can ask for a correction (a priest for his own Paystack payment; for a manual entry, the staff member who entered it; nobody above him). The request goes straight to the Accountant General, who alone approves or declines. Only after approval can a financial admin make the correction (the original is reversed and, for an amendment, a replacement is added). Statuses: `pending` (waits for the Accountant General), `approved` (waits for a financial admin), `applied`, `rejected`, `cancelled`, `apply-failed`.

| Method | Path                     | Permission / notes                                                                                                                                                                                                                                 |
| ------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | /corrections             | `correction:request` sees own; `correction:view`, `correction:approve`, `correction:apply` see all; `?status=`                                                                                                                                     |
| POST   | /corrections             | `correction:request`; `{paymentId, kind:'amend'\|'void', changes?:{amountKobo,paidAt,coversPeriod,note}, reason}`; 403 `NOT_YOUR_RECORD`, 409 `ALREADY_OPEN`, 409 `PERIOD_PAID_OUT` (an approved payout already covers that month)                 |
| POST   | /corrections/:id/approve | `correction:approve` (Accountant General, Pastor). Changes nothing yet. 403 `SELF_APPROVAL` for the initiator                                                                                                                                      |
| POST   | /corrections/:id/reject  | `correction:approve`; works while pending, or after approval and before it is made                                                                                                                                                                 |
| POST   | /corrections/:id/apply   | `correction:apply` (financial admins, Accountant General). 409 unless approved. Checked before anything is written; if a later write fails the request becomes `apply-failed` and finance is told. The initiator may make his own approved request |
| POST   | /corrections/:id/cancel  | only the initiator, while still `pending`                                                                                                                                                                                                          |

## Monthly report (`/finance/reports/monthly`)

`GET /finance/reports/monthly?period=YYYY-MM` (JSON) and `GET /finance/reports/monthly.xlsx?period=YYYY-MM` (Excel file). Permission `finance:read` (Accountant General, financial admins, Pastor). BY REGION: one row per region plus a totals row (parishes that paid, payments, received, estimated income, each level's share, unclaimed from vacant levels, what stays in central, backlog cleared). Money counts in the month it arrived; corrections net out. Parish-level detail is looked up on the Payments page.

## Notifications (`/notifications`)

`GET /notifications` (own, newest first, `unread` count) and `POST /notifications/read-all`. Created for correction events; the final outcome is also emailed.

## Audit log (`GET /audit`)

Every successful change is recorded automatically (one middleware, so no route can forget): who, when, which record, which FIELD NAMES changed. Never passwords, tokens or new values. Append-only: the model refuses updates and deletes.
Domains: `user` (read with `audit:read:user`: user admins, Super Admins) and `finance` (`audit:read:finance`: financial admins, Accountant General); the Pastor reads both. Query: `domain`, `resource`, `resourceId`, `page`, `limit`.

## Not built yet

Live Paystack (blocked on purpose).
Money rules: integer kobo, basis points, `src/services/earnings-calculator.js`.

## Password reset (emailed code) and sign-in log

Nobody is forced to change a password. Forgot-password is three steps:

| Method                                                                                                                                                                                                                                                | Path                    | Notes                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| POST                                                                                                                                                                                                                                                  | /auth/forgot-password   | `{email}`; always the same answer. Emails a 6-digit code (valid `PASSWORD_RESET_TTL_MINUTES`, default 15; at most one per minute) |
| POST                                                                                                                                                                                                                                                  | /auth/verify-reset-code | `{email, code}` -> `{resetToken}`; 400 `INVALID_RESET_CODE`; 400 `RESET_CODE_EXPIRED` (expired, or 5 wrong tries)                 |
| POST                                                                                                                                                                                                                                                  | /auth/reset-password    | `{token: resetToken, password}`; 400 `WEAK_PASSWORD`; ends every session                                                          |
| Password rules (reset, change, and admin-set): at least 8 characters, letters and numbers, not a very common password, not the email name. `GET /audit/sign-ins` (`audit:read:user`): failed sign-ins, resets, wrong codes; never passwords or codes. |
