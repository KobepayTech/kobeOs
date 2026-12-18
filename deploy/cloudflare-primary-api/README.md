# KobeOS primary API on Cloudflare Containers

This is the Cloudflare-first production path for `api.kobeapptz.com`.
It runs the existing NestJS image from `server/Dockerfile` inside Cloudflare
Containers, with a Worker in front for routing, keep-warm health checks,
observability and immediate rollback to the existing origin.

The VPS deployment remains in the repository for a later secondary/backup path.
It is not required by this Cloudflare deployment.

## Architecture

```text
api.kobeapptz.com
        |
        v
Cloudflare Worker Route
        |
        +---- primary ----> KobeApiContainer (server/Dockerfile, port 3000)
        |                         |
        |                         v
        |                 production PostgreSQL
        |
        +---- fallback ---> existing DNS-configured API origin
```

The production route deliberately sits on top of the existing proxied
`api.kobeapptz.com` DNS record. The DNS record is not deleted or repointed for
this migration. Removing the Worker route therefore restores the old origin
immediately.

Redis is intentionally not part of this stack. KobeOS already falls back to its
in-memory cache when `REDIS_URL` is absent. Caddy is also unnecessary because
Cloudflare terminates HTTPS.

### Why Hyperdrive is not in the first container cutover

Hyperdrive credentials are exposed to Workers, not directly to arbitrary
processes inside a Container. The current NestJS app uses TypeORM and opens a
normal PostgreSQL TCP connection itself. The safe first migration therefore
keeps the existing PostgreSQL connection unchanged. Hyperdrive can be added
later when database access is moved into Worker-compatible code or a dedicated
Cloudflare database gateway.

## Required Cloudflare deployment credentials

Configure these in the GitHub `production` environment:

- `CLOUDFLARE_API_TOKEN` (alias `CF_API_TOKEN`)
- `CLOUDFLARE_ACCOUNT_ID` (alias `CF_ACCOUNT_ID`)
- `CLOUDFLARE_ZONE_ID` (alias `CF_ZONE_ID`) for production route
  attachment/rollback.

The token needs Worker script deployment, Containers write access (including registry image uploads)
for this Dockerfile deployment, and Worker route write
permissions on the `kobeapptz.com` zone for cutover/rollback. Tunnel Edit and
DNS Edit alone cannot deploy this Worker. Use Cloudflare's current API-token
permission labels and restrict the token to the intended account/zone.
Cloudflare Containers also require a Workers Paid account.

## Required production environment secrets

GitHub Actions builds a temporary mode-0600 JSON file and passes it to Wrangler
with `--secrets-file`, so the runtime secrets are uploaded alongside the Worker
code and are never committed.

Configure these in the GitHub `production` environment:

- `PRIMARY_API_DB_HOST` (aliases `DB_HOST` / `KOBE_SHARED_DB_HOST` are accepted)
- `PRIMARY_API_DB_USERNAME` (alias `DB_USERNAME`)
- `PRIMARY_API_DB_PASSWORD` (alias `DB_PASSWORD`)
- `PRIMARY_API_DB_DATABASE` (secret or repository/environment variable;
  defaults to `neondb`, the provisioned Neon database)
- `PRIMARY_API_JWT_SECRET` (alias `JWT_SECRET`)
- `PRIMARY_API_PROVIDER_ENCRYPTION_KEY` (alias `PROVIDER_ENCRYPTION_KEY`)

Optional:

- `PRIMARY_API_EXTRA_SECRETS_JSON` — a JSON object containing additional
  provider secrets required by production integrations, for example PalmPesa,
  Meta/TikTok, Beem, SMTP or other keys accepted by `src/index.js`.

The checked-in config supplies non-secret defaults for `DB_PORT`, `DB_DATABASE`,
SSL, CORS, the tenant domain and the public API URL. Override them as Worker
secrets/vars if production differs.

`PRIMARY_API_DB_HOST` must contain only the hostname, not a connection URL or
port. Keep port 5432 and TLS enabled. The preflight rejects missing settings,
placeholder/short signing and encryption keys, and optional JSON that tries to
overwrite the required runtime credentials. It reports setting names, never
their values. Missing credentials now fail the deployment job; validation-only
success can no longer be mistaken for a live API.

Repository secrets are also available to this environment job; environment
secrets with matching names take precedence. For operational consistency,
prefer the `production` environment. GitHub cannot return secret plaintext.

Create a new Cloudflare deployment token if the old one cannot be recovered.
Do not create a new Neon API key or rotate its database credentials for this
deployment. Preserve the existing JWT signing key where sessions must work
across KobeOS and the cloud. Preserve the provider encryption key (or the
original JWT key if the older deployment used that fallback) for encrypted
provider records. Only bootstrap new application keys for a deliberately fresh
environment with no existing sessions or encrypted credentials to preserve.

Copy the production provider credentials that the API actually uses (Meta,
TikTok, PalmPesa, Beem, email, etc.) as Worker secrets too. `src/index.js`
forwards the supported names into the NestJS container without committing them.

For a `workers.dev` preview, `LEGACY_ORIGIN_URL` can optionally name a direct
legacy origin. In production, `ROUTE_ORIGIN_FALLBACK=true` lets the Worker fall through to
the existing DNS-configured API origin for safe/idempotent requests when the
Container throws or returns a 5xx response. Automatic fallback is limited to
GET/HEAD/OPTIONS. Mutating requests are never blindly replayed to the legacy
origin because an ambiguous failure could otherwise duplicate a booking,
payment or order.

Fallback responses are marked:

`X-Kobe-Production-Path: legacy-origin-fallback`

## Deployment sequence

1. Ensure the intended cloud PostgreSQL host is reachable from Cloudflare
   Containers and the migrations have been applied. The Neon continuity
   database is separate from the main KobeOS server's database.
2. Set the Cloudflare account credentials used by GitHub Actions.
3. Set the required `PRIMARY_API_*` runtime secrets in the GitHub
   `production` environment.
4. Deploy `wrangler.jsonc`; the workflow uploads those runtime secrets in the
   same Wrangler deployment. This keeps `workers.dev` enabled and does **not**
   attach `api.kobeapptz.com`.
5. Test `/api/health`, an authenticated read, and one low-risk write on the
   generated `workers.dev` URL. Successful container responses include
   `X-Kobe-Production-Path: cloudflare-container`.
   The workflow itself now requires a successful database health response and
   this marker from the preview URL. Cutover requires that verification and
   deploys the same Git commit, rather than checking out a different revision.
6. Only after those checks pass, deploy `wrangler.production.jsonc`. It adds a
   Worker Route for `api.kobeapptz.com/*` while preserving the existing DNS
   record and origin as the rollback/fallback path.
7. Verify the production marker. If verification fails after the route deploy,
   GitHub Actions removes only the KobeOS Worker Route through Cloudflare's
   Routes API. The unchanged DNS origin immediately resumes receiving traffic;
   no DNS restoration or data migration is required.

The Worker runs a five-minute scheduled health request so the NestJS process
stays warm enough for its in-process scheduled jobs while still allowing the
container platform to recover/restart it.

## Continuity and cutover

The Neon database holds the online continuity subset. The main KobeOS server
keeps its operational database. Do not point that server at Neon or blindly
redirect every main-system API operation to this separate database. Before
domain cutover, the intended online routes, authenticated identity handling,
confirmed inventory allotments and continuous synchronization must be ready.
Database health alone does not prove that continuity is functioning.

Keep the agreed image policy: shops synchronize image references only;
hotel and restaurant compressed images require cloud object storage. That
storage and image synchronization are not provisioned by this Worker config.

### Container scheduling policy

The preview and route configurations use `durable_object` scheduling, required for this Cloudflare account. Wrangler 4.155.0 builds the named `api` image. `KobeApiContainer` starts that image with the API environment, outbound networking for Neon, and the existing `standard-1` size. Requests use one fixed Durable Object name. There is no application-level `max_instances` setting under this policy.

The Worker waits for an HTTP health response before forwarding a request, serializes concurrent cold starts, and never retries customer writes against the legacy server. After an image update, the next request replaces an older running image; persist all business data in PostgreSQL, not the container filesystem. The existing five-minute health cron keeps the ten-minute inactivity timeout refreshed.

### Opt-in after-hours shop requests

Leave `KOBE_PENDING_STOREFRONTS` unset to keep the feature off. Enable only
the exact approved lowercase published slug, not a display name or domain
(for example `johsport` only if that is its verified production slug).
Use comma-separated slugs without spaces (maximum 16). Preview uses the
separate, normally unset `KOBE_PREVIEW_PENDING_STOREFRONTS`. Live Cloudflare
and VPS workflows forward the production variable. Clear it and redeploy to
disable new requests; existing requests remain available to the owner. For
a direct VPS deploy the corresponding setting is in `server/.env.primary-api`.

Before enabling, verify the independent API and database have the rightful
owner account, its explicitly published **StoreSettings**, and its active
**PosProduct** catalogue/variants. Static shop pages and ProductSnippet
allotments do not by themselves replicate these records. Verify readiness,
one retry-safe pending request, anonymous receipt status and owner review
with isolated staging data and the origin PC stopped. The standard preview
workflow can use the primary database; it is not an isolated staging setup.

A pending request is unpaid and reserves no stock. Confirmation does not
create a POS sale, warehouse Prepare action, notifications or payment. Shop
staff must separately check real availability and follow normal fulfillment.
