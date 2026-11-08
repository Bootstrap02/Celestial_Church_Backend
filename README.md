# Celestial_Church_Backend

## Setup and Render notes

Copy `.env.example` to `.env` and fill it in; never commit `.env`. In production set strong distinct JWT secrets (32+ chars),
`MONGODB_URI`, `CORS_ORIGINS`/`FRONTEND_URL` (your Vercel URL), `TRUST_PROXY=1`. Render health check: `/api/v1/health`.
The free tier sleeps, so the first request can be slow. See `docs/api-contract.md`.

The current API includes authentication and password recovery, people/shepherd/user administration, organisation units and appointments, permission and jurisdiction checks, financial rules and payment/earnings records, payment corrections, audit logs, notifications, and Paystack mock/test integration.

This is not production-ready: the monthly payout worker is a placeholder, sending is a separate guarded action, and hierarchy and financial assumptions still need church confirmation. Keep Paystack in mock mode until test-mode workflows and approvals are complete.

## Deploying

See `docs/deployment.md` for the step-by-step Render, Vercel, first-account and Paystack setup.
