# API contract (v1)

Base path `/api/v1`. Every response: `{ success, message, data }`; errors: `{ success:false, message, error:{ code, details? } }`.
The frontend dummy API (`VITE_USE_MOCK_API=true`) mirrors these paths, shapes and error codes.

## Auth
| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | /auth/login | public | `{email,password}` -> `{user, accessToken, refreshToken}`. 401 `INVALID_CREDENTIALS`, 403 `ACCOUNT_DISABLED`, 429 `RATE_LIMITED` |
| POST | /auth/refresh | public | `{refreshToken}`; single-use, rotates. Reusing a spent token revokes all sessions. 401 `INVALID_TOKEN` |
| POST | /auth/logout | token | `{refreshToken?}` ends that device's session |
| GET | /auth/me | token | current user with role-derived `permissions` |
| POST | /auth/change-password | token | `{currentPassword,newPassword}`; other devices signed out |

## Admin records (permission-checked on the server, derived from role on every request)
| Resource | Permission |
|---|---|
| /people | `person:read` / `person:write` |
| /shepherds | `shepherd:read` / `shepherd:write` |
| /users | `user:read` / `user:write` + role assignment rules |

Role assignment: highest-authority -> all but highest-authority; super-admin -> field roles, user-admin, financial-admin; user-admin -> field roles; others none. Nobody changes their own role or status.

## Change requests (edits and removals need approval)
Creating records is direct (user admins create shepherds, people and field-officer logins; Super Admins/Pastor create other admins).
Editing or removing needs approval: `PATCH`/`DELETE` on /people, /shepherds, /users require `person:update`, `shepherd:update`, `user:update` (Super Admin, Pastor only).
User admins hold `change:request` instead.
| Method | Path | Notes |
|---|---|---|
| GET | /change-requests?status= | approvers see their queue; requesters see their own |
| POST | /change-requests | `{resource, resourceId, action: update\|delete, payload?, reason}` -> 201 pending. Passwords are refused. Finance types return 409 `NOT_AVAILABLE_YET` |
| POST | /change-requests/:id/approve | needs `change:approve`; not your own request (403 `SELF_APPROVAL`); applies the change; response shows `failureReason` if applying failed |
| POST | /change-requests/:id/reject | same rules, optional `note` |
| POST | /change-requests/:id/cancel | requester only, while pending |
Multiple roles: users carry `roles` (list); `role` is the first. Permissions are the union of all roles.

## Church structure (`/organisation`)
Levels, bottom to top: parish, archdiocese, superintendency, general-superintendency, region. A parish has exactly one archdiocese.
| Method | Path | Permission |
|---|---|---|
| GET | /organisation/units | `organisation:read` (user admins) |
| POST | /organisation/units | `organisation:write` |
| PATCH | /organisation/units/:id | `organisation:update` (Super Admin/Pastor; user admins use a change request, resource `organisation-unit`) |
| GET | /organisation/units/:id/appointments | `organisation:read` |
| POST | /organisation/appointments | `organisation:write`; one current holder per post (409 `POST_ALREADY_HELD`) |
| POST | /organisation/appointments/:id/end | `organisation:write`; history is kept |
| GET | /organisation/my-parishes | any signed-in officer: parishes under them |

## Finance (`/finance`) - amounts are integer kobo, rates are basis points (500 = 5%)
| Method | Path | Permission / notes |
|---|---|---|
| GET/POST | /finance/rules | `rule:read` / `rule:propose`. Financial admin's rule is `pending`; Accountant General's own is approved at once (pending church confirmation) |
| POST | /finance/rules/:id/approve, /reject | `finance:approve`; not your own proposal |
| GET | /finance/parishes | `payment:write`, for the entry form |
| POST | /finance/payments | `payment:write`. `{parishId, amountKobo, paidAt, reference?, note?}`. Shares computed from the rule and the officers in post on `paidAt`; stored with a snapshot |
| POST | /finance/payments/:id/reverse | `finance:edit` (Accountant General, Pastor). New opposite record, never an edit |
| GET | /finance/payments | finance staff see all; officers see only parishes under them and only their own share line |
| GET | /finance/earnings/me | `earning:read`; monthly totals. Parish shepherds earn nothing |

## Unpaid months (backlog)
A parish owes a payment for every month from its `billingStartPeriod`. Nothing is stored for a missed month; it is worked out from payments.
- Any payment settles the OLDEST unpaid month first (`coversPeriod`), or a chosen unpaid month. Shares are worked out as usual.
- Earnings are credited in the month the money arrives (`period`), not the month it settles. (Pending church confirmation.)
- No fixed monthly amount exists yet, so any amount settles a month. (Pending church confirmation.)
- Earnings never carry over: payouts are whatever was earned that month.
| Method | Path | Notes |
|---|---|---|
| GET | /finance/parishes/:id/invoice | `{unpaid:[{period,status:overdue\|due}], hasBacklog, nextToSettle}`; officers only for parishes under them |
| GET | /finance/arrears | parishes with unpaid months, within the viewer's reach |
Errors: 400 `PERIOD_NOT_OWED` when the chosen month is already paid.

## Monthly payouts (`/payouts`) - approving sends NO money
Each person is paid what they earned in the month (money received that month, reversals netted off). No carry-over; vacant levels and the central remainder are never paid.
| Method | Path | Permission / notes |
|---|---|---|
| GET | /payouts | `payout:read` (financial admin, Accountant General) |
| POST | /payouts | `payout:prepare`; `{period:'2026-10'}`; only finished months (409 `PERIOD_NOT_CLOSED`); one live list per month (409 `PAYOUT_EXISTS`) |
| POST | /payouts/:id/approve, /reject | `payout:approve` (Accountant General, Pastor). Approval re-checks the payments: 409 `PAYOUT_STALE` with `details` if anything changed, so reject and prepare again |
Approval chain: `pending` (waits for the Accountant General, `payout:approve`) -> `awaiting-director` (`payout:approve-director`) -> `awaiting-pastor` (`payout:approve-pastor`; the Pastor holds `*`) -> `approved`. The same account cannot give two approvals (409 `SAME_PERSON`). Any waiting step can reject, with a required `note`. `PAYOUT_STALE` if payments changed since the list was prepared.
| Method | Path | Permission / notes |
|---|---|---|
| GET | /payouts/:id/bank-list | `payout:send`; summary: who is listed, who is left out (`no-bank-details` / `not-confirmed`), totals. Only once `approved` |
| GET | /payouts/:id/bank-letter.pdf | `payout:send`; the letter to the bank with the table and three signature blocks |
| GET | /payouts/:id/bank-list.xlsx | `payout:send`; the same list as Excel |
| POST | /payouts/:id/sent-to-bank | `payout:send`; `{note?}`; approved -> `sent-to-bank` |
| POST | /payouts/:id/bank-confirm | `payout:send`; `{paidOn, bankReference?, note?, receiptImage?}` (a reference or a picture is required); -> `paid` |
| POST | /payouts/bank-accounts/:personId/confirm | `payout:approve`; bank details must be confirmed once (and again after any change) before a person goes in the letter |

### Payout timetable and parish record
The server prepares the list on the 1st and keeps it current while it still waits for the first approval. It never sends or moves money.
| Method | Path | Permission / notes |
|---|---|---|
| GET | /payouts/schedule | `payout:read`; timetable, `stage` per list, `account` (the church's account) |
| POST | /scheduler/tick | header `x-cron-secret` = `CRON_SECRET`; for an outside timer to wake a sleeping host. 401 if unset/wrong |
| GET | /finance/parishes/search?q= | `finance:read`; by shepherd name, parish name or code |
| GET | /finance/parishes/:id/record(.xlsx) | `finance:read`; totals, shares by level, months, unpaid months, every ledger row incl. reversals/corrections |
Each payout line also carries `bank` (`confirmed|unconfirmed|missing`), and each payout `approvals`, `waitingFor`, `bankLetterReady`, `bank`, `dueAt`, `stage`.

## Called payments (`/levies`)
A superintendent, general superintendent or regional head calls the parishes under him to pay a set amount for a stated reason, including the standing payments (`kind`: `called`, `christmas`, `thanksgiving-adult`, `thanksgiving-children`; the standing kinds get a ready-made title). A `called` payment is paid by hand where the caller says (`payTo`) and confirmed by the caller (the money is in his account). Christmas and Thanksgiving go to the church's central account (`CHURCH_ACCOUNT_*`, no `payTo` needed) and are confirmed by a finance admin or the Pastor; the view carries `confirmedBy` (`finance`|`caller`) and `canConfirm`. Separate from the central ledger: no earnings shares.
| Method | Path | Who / notes |
|---|---|---|
| GET | /levies/options | the units this person may call a payment for (empty for everyone else) |
| GET | /levies | calls the person called, must approve, or must pay. A shepherd sees only his own parish's line |
| POST | /levies | `levy:create` AND heading a superintendency, general superintendency or region; `{kind?, title, reason?, payTo, amountKobo, dueDate?, unitId}`. A regional head's call opens at once; anyone below waits (`awaiting-approval`) |
| POST | /levies/:id/approve, /decline | only the officer above who must approve (a superintendent's general superintendent, else his regional head; a general superintendent's regional head), never the Pastor or the Accountant General; decline needs `note` |
| POST | /levies/:id/entries/:parishId/submit | only that parish's shepherd, only on an `open` call; needs `reference` or `receiptUrl` (https) or `receiptImage` (JPEG/PNG/WebP data URL, max ~700 KB; the screen shrinks photos first). 503 `UPLOAD_UNAVAILABLE` if Cloudinary is not configured |
| POST | /levies/:id/entries/:parishId/confirm, /decline, /record | only the caller. decline needs `note`; `record` = money he received himself. A confirmed line gets `receiptNumber` (`CP-xxxxxx-001`), printable from the screen |
| POST | /levies/:id/close, /cancel | only the caller; cancel only while nothing is confirmed |
Receipt pictures are stored in Cloudinary (folder `called-payments`); the link is unguessable but not login-protected.

### Earnings rule: nobody earns from the parish he runs
An officer above parish level who is also the current shepherd of a parish pays like any shepherd; for THAT parish his level counts as vacant (the share stays in the central account, levels are not skipped). He earns normally from every other parish. Payments already recorded are not recalculated.

## Payments by receipt (`/remittances`)
A unit head pays the church's account (`CHURCH_ACCOUNT_*`), then reports it here. Nothing is recorded until finance confirms.
| Method | Path | Permission / notes |
|---|---|---|
| GET | /remittances/options | `payment:submit`; the units this person heads, the church account, today's date |
| GET | /remittances | `self:read`; finance sees everyone's (with a `waiting` summary), others see their own |
| POST | /remittances | `payment:submit`; `{unitId, amountKobo, paidOn, coversPeriod?, reference?, receiptImage?, note?}`; needs a `reference` or a `receiptImage` (JPEG/PNG/WebP data URL, max ~700 KB). 409 `DUPLICATE_REFERENCE`. Emails the finance admins |
| POST | /remittances/:id/confirm | `payment:confirm` (financial admin, Accountant General, Pastor); records the ledger payment (`source: receipt`) and shares it up the chain |
| POST | /remittances/:id/reject | `payment:confirm`; `{note}` required |
Bank details are entered with the person (`bankAccount` on POST/PATCH /people, via change request for user admins); responses only ever show the last four digits.

## Payment corrections (`/corrections`)
A payment is never edited. Only the person who posted it can ask for a correction (the staff member who confirmed or entered it; nobody above him). The request goes straight to the Accountant General, who alone approves or declines. Only after approval can a financial admin make the correction (the original is reversed and, for an amendment, a replacement is added). Statuses: `pending` (waits for the Accountant General), `approved` (waits for a financial admin), `applied`, `rejected`, `cancelled`, `apply-failed`.
| Method | Path | Permission / notes |
|---|---|---|
| GET | /corrections | `correction:request` sees own; `correction:view`, `correction:approve`, `correction:apply` see all; `?status=` |
| POST | /corrections | `correction:request`; `{paymentId, kind:'amend'\|'void', changes?:{amountKobo,paidAt,coversPeriod,note}, reason}`; 403 `NOT_YOUR_RECORD`, 409 `ALREADY_OPEN`, 409 `PERIOD_PAID_OUT` (an approved payout already covers that month) |
| POST | /corrections/:id/approve | `correction:approve` (Accountant General, Pastor). Changes nothing yet. 403 `SELF_APPROVAL` for the initiator |
| POST | /corrections/:id/reject | `correction:approve`; works while pending, or after approval and before it is made |
| POST | /corrections/:id/apply | `correction:apply` (financial admins, Accountant General). 409 unless approved. Checked before anything is written; if a later write fails the request becomes `apply-failed` and finance is told. The initiator may make his own approved request |
| POST | /corrections/:id/cancel | only the initiator, while still `pending` |

## Monthly report (`/finance/reports/monthly`)
`GET /finance/reports/monthly?period=YYYY-MM` (JSON) and `GET /finance/reports/monthly.xlsx?period=YYYY-MM` (Excel file). Permission `finance:read` (Accountant General, financial admins, Pastor). BY REGION: one row per region plus a totals row (parishes that paid, payments, received, estimated income, each level's share, unclaimed from vacant levels, what stays in central, backlog cleared). Money counts in the month it arrived; corrections net out. Parish-level detail is looked up on the Payments page.

## Notifications (`/notifications`)
`GET /notifications` (own, newest first, `unread` count) and `POST /notifications/read-all`. Created for correction events; the final outcome is also emailed.

## Audit log (`GET /audit`)
Every successful change is recorded automatically (one middleware, so no route can forget): who, when, which record, which FIELD NAMES changed. Never passwords, tokens or new values. Append-only: the model refuses updates and deletes.
Domains: `user` (read with `audit:read:user`: user admins, Super Admins) and `finance` (`audit:read:finance`: financial admins, Accountant General); the Pastor reads both. Query: `domain`, `resource`, `resourceId`, `page`, `limit`.

## Not built yet
Automatic bank payments and sending the letter to the bank by email (by design: the letter is downloaded and taken to the bank). PDF receipts.
Money rules: integer kobo, basis points, `src/services/earnings-calculator.js`.

## Password reset (Pastor and Director of Admin only) and sign-in log
Nobody is forced to change a password. Public: `POST /auth/forgot-password`, `/auth/verify-reset-code`, `/auth/reset-password` (emailed 6-digit code) work ONLY for accounts holding `password:reset` (Pastor, Director of Admin); for anyone else they answer the same but send nothing. Everyone else uses `POST /auth/password-help {email}` (always the same answer; opens one request and notifies the Pastor and the Director). The routes below need `password:reset`.
| Method | Path | Notes |
|---|---|---|
| GET | /password-resets/requests | open "Request a new password" asks: `{items:[{requestId,accountId,name,email,role,askedAt}]}` |
| GET | /password-resets/search?q= | name, phone or email -> `{items:[{accountId,name,email,role,status}]}` (25 at most) |
| POST | /password-resets/:accountId | sets a random 10-character password at once, ends every session, EMAILS it to the person who asked (never to the person reset). Returns `{account, sentTo}`. 409 `USE_CHANGE_PASSWORD` (own account), 409 `ACCOUNT_INACTIVE`, 502 `RESET_EMAIL_FAILED` (password did change; reset again) |
Password rules (reset, change, and admin-set): at least 8 characters, letters and numbers, not a very common password, not the email name. `GET /audit/sign-ins` (`audit:read:user`): failed sign-ins, resets, wrong codes; never passwords or codes.
