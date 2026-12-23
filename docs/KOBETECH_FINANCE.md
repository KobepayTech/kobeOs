# KobeTech owner finance dashboard

The existing JWT + explicit KobeTech super-admin allowlist protects GET /api/kobetech/finance; the endpoint is read-only and no-store. Only account owners with the existing authorization can view it. The existing application's Revenue and Overview views display the report. No payment is initiated.

Server-only optional settings:
- KOBETECH_K9_FINANCE_URL (HTTPS, path /api/central/v1/finance/summary) and KOBETECH_K9_FINANCE_TOKEN.
- KOBETECH_WIFI_FINANCE_URL (HTTPS, path /api/internal/finance-report) and KOBETECH_WIFI_FINANCE_TOKEN.
- KOBETECH_PALMPESA_BALANCE_SNAPSHOT: optionally set an owner-checked merchant dashboard observation as a JSON object with source equal to "merchant-dashboard", currency, exact amount string, and UTC ISO-8601 asOf. The value is never labelled real time and is stale after 24 hours. Do not commit this actual observation or provider account credentials.

Use separate high-entropy bearer tokens for each app. Configure both matching server endpoints only after authorization; do not expose these variables to Vite/browser. Report fetches use no redirects, bounded body size and timeout. A disconnected or invalid report is unknown, never zero. The app report contract is version 1 with appId ("k9" or "kobewifi"), UTC asOf, receipts and paidSubscriptions non-negative integral counts, grossCollections and paidExpenses arrays of unique currency/decimal amount pairs (paidExpenses may be null when unknown). No contact details or raw order records are returned.

KobeOS gross collections are grouped from positive existing receipt-ledger rows by currency; active paid access is conservatively counted from unexpired access linked to recorded receipts (marketplace, distinct licensed users and mobile workspaces, not a deduplicated person count). If a renewal replaces the current transaction before verification, that older access may not be counted by this conservative report. It is not proof of net profit or payment settlement. Recurring operating service costs are commitments grouped by cadence and currency, not verified expenses already paid. Missing integrations and expenses remain unknown. Do not add an available merchant balance to revenue.
