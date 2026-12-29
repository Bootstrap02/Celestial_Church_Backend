# Celestial_Church_Backend

## Setup and Render notes

Copy `.env.example` to `.env` and fill it in; never commit `.env`. In production set strong distinct JWT secrets (32+ chars),
`MONGODB_URI`, `CORS_ORIGINS`/`FRONTEND_URL` (your Vercel URL), `TRUST_PROXY=1`. Render health check: `/api/v1/health`.
The free tier sleeps, so the first request can be slow. See `docs/api-contract.md`.

The current API includes authentication and password recovery, people/shepherd/user administration, organisation units and appointments, permission and jurisdiction checks, financial rules and payment/earnings records, payment corrections, audit logs, notifications, receipt-based payments confirmed by finance, and a three-step approved monthly payout list that becomes a letter to the bank.

This is not production-ready: hierarchy and financial assumptions still need church confirmation. No payment provider is connected: people pay the church's account and upload a receipt, finance confirms, and the bank is paid from a letter the Accountant General takes to the bank.

## Deploying

See `docs/deployment.md` for the step-by-step Render, Vercel, first-account setup.
