# Johsport after-hours eligibility: gated rollout runbook

**Status: blocked on independently verified source-to-cloud owner binding and
an independently reachable API.** The public `johsport` slug and its cached
product display are not proof of a cloud account or owner UUID. Do not turn
on `KOBE_PENDING_STOREFRONTS`, copy real ERP rows, or create accounts from this
runbook. It is a design and test sequence, not a deployment.

## What already exists

- The source `ContinuitySyncWorker` uses `CONTINUITY_PEER_URL` and a machine
  `CONTINUITY_SYNC_TOKEN` (32+ chars, sent as `x-continuity-token`).
  The receiver `ContinuitySyncController` uses `SyncTokenGuard` for
  `POST /api/continuity/catalogue`. That shared token covers the existing
  multi-tenant continuity API and is not a single-shop authorization.
- `buildCatalogueSnapshot()` emits ProductSnippet rows with positive
  `remainingQty`. `applyCatalogueSnapshot()` upserts the snippet projection,
  not published StoreSettings, active ERP products, owner credentials or
  ERP variants. `catalogOwnerId` in a snippet is not an authenticated
  Johsport cloud-owner mapping. Do not convert snippets into fake ERP records.
- The public frontend's Johsport KV snapshot is a browse-only display
  fallback. It has no authentic owner identity and is not an eligibility
  authorization. Never ingest it into a purchase/request API.
- Draft #236 accepts requests only for an allowlisted, published shop
  whose local-to-that-API database already has StoreSettings and ERP products.
  That contract is not satisfied by a working KV page or a healthy DB alone.

## Before any real source or runtime change

1. Wait for the real source to be reachable. With the owner signed into the
   normal protected shop admin, verify the exact `johsport` StoreSettings row is
   published and bound to that account. Record its owner identifier in an
   access-controlled operator system; do not add identifiers to public docs.
2. On the independently hosted cloud API, verify the intended existing,
   authenticated owner can enter their own inbox. Verify the cloud account's
   identity separately from the source account. Explicitly approve and pin the
   single mapping (slug, source owner UUID, cloud inbox owner UUID); never
   infer it from display name, KV, slug alone, email string or caller payload.
   If either record is ambiguous, absent or inaccessible, stop. Do not
   auto-create a cloud user, ERP store or product inventory.
3. Verify the cloud API/database do not depend on the shop PC. Keep production
   requests off while completing all staging checks below. The standard
   Cloudflare deployment preview can use the primary database, so it is not
   necessarily an isolated sandbox.

## Smallest safe implementation once mapping is verified

Use a **separate public catalogue eligibility projection**, not ERP replication.
Reuse source worker scheduling and retry conventions but add a distinct
machine-authenticated ingest route isolated from general/public API access.
Use a dedicated, revocable per-shop credential; bind its scope on the receiver
to the one configured mapping. A general continuity token alone cannot prove
permission for this particular merchant. No operator should print tokens,
owner IDs or request contact data in logs or fixtures.

- **Source:** derive a full snapshot in one consistent database read from
  the pinned owner, exact slug, `isPublished`, and that owner's active ERP
  products. Confirm the published owner still matches each run. Return only
  product IDs, safe public product/variant names, actual variant IDs and
  display option labels. Never include prices, SKU internals, stock/allotment,
  customer records, ERP records, account details or secrets. A publish toggle
  off or owner change should generate a disabled tombstone, not an empty
  successful catalogue; subsequent takeover must be explicitly remapped.
- **Receiver:** authenticate the scoped machine credential, reject a different
  slug or source identity before writes, apply bounded schema and size checks,
  and use the pinned cloud owner only (not an owner from caller input).
  Persist one projection plus origin revision, content digest and expiry per
  mapping. Inside a transaction lock that mapping; a duplicate revision with
  the same digest is a no-op, older revisions are rejected, same revision with
  another digest conflicts. Apply a tombstone atomically, including at higher
  revisions. Full replacement means deleted products and variants disappear.
  Never mutate production StoreSettings, PosProduct or account tables.
- **Public requests:** gate both readiness and submit against the same
  unexpired projection revision in the independently running API. Validate
  requested product and variant IDs from that projection again on submission
  (not the cart). A ready response is eligibility, not price or stock. A
  changed, disabled or stale projection closes intake, preserving existing
  requests. Set an explicitly approved freshness window that covers the
  intended overnight hours but does not accept indefinitely stale eligibility;
  enable cloud-side pause independent of the origin PC. Fail closed on any
  missing mapping, startup or database error. No public ingest, no source
  callback, no reservation, no charge, no POS/Prepare write.

## Staging release gates

Use two separate synthetic databases and distinct accounts. Provision both
accounts explicitly in the test fixture. Authenticate the source push and
verify unauthenticated, wrong-token, wrong-owner and wrong-slug pushes are
rejected. Verify a real category/variant fixture, replay, stale revisions,
changed-body same revision, deletion, expiry and tombstone after restart.
Then stop the **source API and database**, keeping the independent API up.

From the actual customer storefront, confirm the correct variant and quantity,
choose pickup or delivery, send a request, and retry concurrently. Both calls
must return one reference and one durable pending record. Confirm that a
different owner cannot read or confirm it, the intended owner can, and the
customer can view the updated state without a token on the reference route.
Verify neither order confirmation nor retry touches stock, POS, Prepare, or
payment. Restart independent API and verify state persists. Finally verify
the cloud pause closes new checkout while existing owner inbox and reference
status remain available. Only then consider a separately approved, single-shop
production rollout, starting with the flag disabled.
