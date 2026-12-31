# Wiring day: connect the real frontend to the real backend

Do these in order. Tick each one. Stop and tell Claude at the first thing that fails, with the exact message.
No payment provider is connected; no money moves from this system.

## A. Before you start
- [ ] New MongoDB user created, old one deleted. Cloudinary secret rotated. (docs/deployment.md, step 1)
- [ ] The three patches and the test fix are merged; `npm test` and `npm run lint` are green in both workspaces.
- [ ] Backend deployed on Render with the variables from docs/deployment.md step 2 (or via `render.yaml`).
- [ ] `https://<service>.onrender.com/api/v1/health` shows the database as connected.

## B. First account
- [ ] Run `npm run create-first-admin` in the Render Shell (docs/deployment.md, step 3).
- [ ] Sign in later with that account only after step C. Change its password straight away.

## C. Frontend on Vercel
- [ ] `VITE_API_BASE_URL` = `https://<service>.onrender.com/api/v1`
- [ ] `VITE_USE_MOCK_API` = `false` (this turns the dummy API off; the "demo" banner must disappear)
- [ ] Deploy, then set Render's `FRONTEND_URL` and `CORS_ORIGIN` to the exact Vercel address (no slash at the end) and redeploy the backend.

## D. Machine check (2 minutes)
From any computer with Node 18+, in the `backend` folder:
```
API_URL=https://<service>.onrender.com/api/v1 FRONTEND_ORIGIN=https://<your-app>.vercel.app \
SMOKE_EMAIL=<first admin email> SMOKE_PASSWORD='<password>' npm run smoke-test
```
- [ ] Every line says PASS (or NOT ALLOWED for a role that should not see it).
- A FAIL on "CORS" means `CORS_ORIGIN` on Render does not match the Vercel address exactly.
- Run it again later with the Accountant General, a user admin and a shepherd account, and check that
  the NOT ALLOWED lines are the ones you expect for that role.

## E. Click through as the first admin (10 minutes)
- [ ] Sign in. The menu shows everything.
- [ ] Church structure: create a Region, General Superintendency, Superintendency, Archdiocese and one Parish.
- [ ] People: create a shepherd (a shepherd) and appoint him to the parish. Create his login.
- [ ] User accounts: create a user admin, a financial admin and the Accountant General (Super Admin / Pastor creates admins).
- [ ] Sign out; sign in as the shepherd: he must see ONLY his own records, no admin menu.
- [ ] Reset password: as the Pastor, open **Reset password**, search a test person, reset: the new password arrives in the Pastor's own inbox (this proves Resend works). If not, check `RESEND_API_KEY`, `RESEND_FROM_EMAIL` and that the sending domain is verified in Resend.
- [ ] Phone: open the site on a phone and look at the dashboard, payments and called payments.

## F. Money path in mock mode
- [ ] As the financial admin: set the financial rules; enter one history payment for the parish.
- [ ] As the shepherd: the payment shows with the month it settles.
- [ ] As the shepherd: ask for a correction; as the Accountant General approve it; as the financial admin apply it.
- [ ] As the Accountant General: open Reports (monthly Excel) and Parish record (search by shepherd and by parish).
- [ ] Prepare a payout for the month, audit it, approve it. Nothing is sent (mock mode).

## G. Receipts and the bank letter
- [ ] Set `CHURCH_ACCOUNT_*` on Render. As a parish head: Pay, enter an amount and a receipt picture. Finance receives the email.
- [ ] As a finance admin: Payments to confirm, confirm it. It appears under Payments and in earnings.
- [ ] Prepare the payout; approve as Accountant General, Director of Admin, Pastor (three different accounts).
- [ ] Download the bank letter and Excel list; mark Sent to bank; record the bank confirmation.
Leave `SCHEDULER_ENABLED=false` until the manual run has worked once.
