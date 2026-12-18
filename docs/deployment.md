# Going live: step by step

Do these in order. Nothing here needs real money: Paystack stays in `mock` or `test` mode until the church decides otherwise.

## 1. Database (MongoDB Atlas)

1. Create a NEW database user (new username and a long random password). Do not reuse the old one.
2. Network Access: allow `0.0.0.0/0` (Render's addresses change). The password is what protects it.
3. Copy the connection string. It becomes `MONGODB_URI` in step 2. Put the database name in it (for example `.../church?retryWrites=true`).
4. Delete the old database user and rotate the Cloudinary API secret in the Cloudinary dashboard.

## 2. Backend on Render

1. New > Web Service > connect the backend repo. Runtime Node. Build command `npm install`. Start command `npm start`.
2. Environment variables (Render > Environment). Never commit these.
   | Name                                                                                              | Value                                                                         |
   | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
   | `NODE_ENV`                                                                                        | `production`                                                                  |
   | `MONGODB_URI`                                                                                     | from step 1                                                                   |
   | `JWT_ACCESS_SECRET`                                                                               | 40+ random characters                                                         |
   | `JWT_REFRESH_SECRET`                                                                              | 40+ different random characters                                               |
   | `FRONTEND_URL`                                                                                    | your Vercel address, e.g. `https://yourapp.vercel.app`                        |
   | `CORS_ORIGIN`                                                                                     | the same Vercel address (no trailing slash; several allowed, comma-separated) |
   | `RESEND_API_KEY`, `RESEND_FROM_EMAIL`                                                             | from Resend (needed for the password-reset code and correction emails)        |
   | `CLOUDINARY_*`                                                                                    | new rotated values                                                            |
   | `PAYSTACK_MODE`                                                                                   | `mock` for now                                                                |
   | `WORKERS_ENABLED`                                                                                 | `false` (no Redis needed yet)                                                 |
   | Generate secrets with: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
3. Deploy. Open `https://<your-service>.onrender.com/api/v1/health`. It should say the database is connected.
4. Render's free plan sleeps when idle, so the first request after a while is slow. Use a paid plan for real use.

## 3. Create the first account (once)

Nobody can sign in until one account exists. In the Render dashboard open the service's **Shell** and run:

```
FIRST_ADMIN_EMAIL=pastor@yourchurch.org FIRST_ADMIN_PASSWORD='ChooseSomething1' FIRST_ADMIN_FIRST_NAME=Given FIRST_ADMIN_LAST_NAME=Family npm run create-first-admin
```

It refuses to run if any account already exists. Sign in with it, then change that password from the key icon, and create the Super Admins, user admins, the Accountant General and financial admins from the portal.

## 4. Frontend on Vercel

1. New Project > import the frontend repo. Framework Vite. Build `npm run build`, output `dist`.
2. Environment variables: `VITE_API_BASE_URL` = `https://<your-service>.onrender.com/api/v1` and `VITE_USE_MOCK_API` = `false`. Only public values belong here.
3. Deploy. `vercel.json` already makes page refreshes and direct links work.
4. Go back to Render and make sure `FRONTEND_URL` and `CORS_ORIGIN` equal the Vercel address exactly.

## 5. Paystack test mode (no real money)

1. Create a Paystack business account. In Settings > API Keys, switch to **Test** and copy the test keys.
2. On Render set: `PAYSTACK_MODE=test`, `PAYSTACK_SECRET_KEY=sk_test_...`, `PAYSTACK_PUBLIC_KEY=pk_test_...`, `PAYSTACK_PREFERRED_BANK=test-bank`. Redeploy. The server refuses to start if a live key is mixed with test mode.
3. Paystack > Settings > API Keys & Webhooks > Test Webhook URL: `https://<your-service>.onrender.com/api/v1/webhooks/paystack`. Paystack signs each call with your secret key; the server rejects anything unsigned.
4. Ask Paystack to enable **Dedicated Virtual Accounts** for the business (the Accountant General does this when the Paystack account is set up). Each parish needs a shepherd with an email on record.
5. As a financial admin open Rules & entry > Parish payment accounts > **Create all missing accounts**.
6. Test a payment: in the Paystack test dashboard, use its dedicated-account test tools to send a test credit to a parish's account number. The payment should appear under Payments within seconds.
7. Payouts stay off until `PAYSTACK_PAYOUTS_ENABLED=true`. Turn it on only in test mode first, and only after the Accountant General has confirmed each person's bank details.

## 5b. The monthly payout timetable (automatic)

The server can run the monthly cycle by itself (Nigerian time): the list is prepared on the 1st, the Accountant General audits and approves it on the 6th-7th, and an approved list is sent to Paystack from 08:00 on the 15th, 100 people per minute.

1. Set on Render: `SCHEDULER_ENABLED=true`. The other settings (`PAYOUT_PREPARE_DAY=1`, `PAYOUT_AUDIT_FROM_DAY=6`, `PAYOUT_AUDIT_TO_DAY=7`, `PAYOUT_DAY=15`, `PAYOUT_HOUR=8`, `PAYOUT_BATCH_SIZE=100`, `PAYOUT_BATCH_INTERVAL_SECONDS=60`) already default to the church's timetable.
2. **The server must be awake.** Render's free plan sleeps, so a sleeping server misses the 15th. Use a paid plan, or set `CRON_SECRET` (a long random value) and make an outside timer such as cron-job.org call `POST https://<your-service>.onrender.com/api/v1/scheduler/tick` every minute with the header `x-cron-secret: <value>`.
3. Nothing is sent unless the Accountant General approved that month's list **and** `PAYSTACK_PAYOUTS_ENABLED=true`. An unapproved list just waits, however late it is.
4. Paystack may ask for an OTP on every transfer. Bulk, unattended sending needs that turned off in Paystack (Settings > Preferences > Transfers). Decide that deliberately with the Accountant General: it is a Paystack account setting, not something this server can change.
5. Paystack must hold enough balance in the transfer balance. A transfer Paystack refuses (for example, insufficient balance) shows on **Failed transfers** with Paystack's reason and can be tried again by the Accountant General.
6. If Paystack cannot be reached during a send, the outcome of those transfers is unknown, so they stay "pending" and are checked with Paystack. They are never sent a second time until they are known to have failed.

## 6. Going live with real money (later, deliberately)

Needs all of: the church's approval, the Accountant General's central account set up in Paystack, `PAYSTACK_MODE=live`, `PAYSTACK_ALLOW_LIVE=true`, a `sk_live_` key. Until then the server blocks it.

## Checks before real use

- Run `npm install && npm test` in both repos and fix anything that fails.
- Try the full journey in test mode: create a parish and shepherd, create the shepherd's account, pay, correct a payment, prepare and approve a payout.
- Back up the database (Atlas backups) before the first live payout.
