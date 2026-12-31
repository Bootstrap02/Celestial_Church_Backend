# Going live: step by step

Do these in order. No payment provider is used. People pay the church's bank account and upload a receipt; the system only records and confirms.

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
   | `RESEND_API_KEY`, `RESEND_FROM_EMAIL`                                                             | from Resend (needed for the emailed new passwords (Pastor / Director reset) and correction emails)        |
   | `CLOUDINARY_*`                                                                                    | new rotated values                                                            |
   | `CHURCH_ACCOUNT_BANK`, `CHURCH_ACCOUNT_NAME`, `CHURCH_ACCOUNT_NUMBER` | the church's central account (number is exactly 10 digits). People are told to pay here |
   | `BANK_LETTER_ADDRESSEE`                                                                           | optional, who the bank letter is addressed to                                 |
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

## 5. Payments, confirmation and the bank letter

1. Set the three `CHURCH_ACCOUNT_*` variables on Render and redeploy. Without them the Pay page and Christmas/Thanksgiving calls say the account is not set.
2. Pastor creates the accounts: a **Financial admin** (confirms payments), the **Accountant General**, and a **Director of Admin** (role `director-admin`). The Accountant General account also needs to be the one that sends the bank letter. The Pastor holds every permission.
3. A parish or any unit head opens **Pay**, types the amount, uploads the receipt picture and/or the bank reference, and submits. Finance admins get an email.
4. A finance admin (or the Pastor) opens **Payments to confirm**, checks the money in the bank, and presses Confirm or Reject (a reason is required). Confirming records the payment and shares it up the chain.
5. Monthly: the list is prepared on the 1st. Three different people approve it in order: Accountant General, Director of Admin, Pastor. Then the Accountant General downloads the **bank letter (PDF)** and the **Excel list**, takes them to the bank, marks **Sent to bank**, and when the bank confirms, records the bank's reference and receipt under **Bank confirmed**.
6. Only people whose bank details the Accountant General has confirmed are in the letter. Others are shown as left out, with the reason.

## 5b. The monthly timetable (automatic parts)

The server prepares the list on the 1st (Nigerian time), keeps it current while it still waits for the first approval, and sends reminders. **It never moves money.**

1. Set on Render: `SCHEDULER_ENABLED=true`. Defaults already match the church: `PAYOUT_PREPARE_DAY=1`, `PAYOUT_AUDIT_FROM_DAY=6`, `PAYOUT_AUDIT_TO_DAY=7`, `PAYOUT_DAY=15`, `PAYOUT_HOUR=8`.
2. **The server must be awake.** Render's free plan sleeps. Use a paid plan, or set `CRON_SECRET` and have an outside timer such as cron-job.org call `POST https://<your-service>.onrender.com/api/v1/scheduler/tick` every few minutes with the header `x-cron-secret: <value>`.

## Checks before real use

- Run `npm install && npm test` in both repos and fix anything that fails.
- Try the full journey in test mode: create a parish and shepherd, create the shepherd's account, pay, correct a payment, submit a receipt payment and confirm it, prepare a payout, take it through the three approvals, download the bank letter.
- Back up the database (Atlas backups) before the first live payout.
