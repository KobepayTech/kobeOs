# Always-on KobeOS web apps

The `kobeos-public-frontend` Worker serves the built SPA from Cloudflare static
assets on `kobeapptz.com/*` and `*.kobeapptz.com/*`. A request for HTML, JS, CSS
or a SPA deep link does not contact a tunnel, local server or API. The browser
keeps the original hostname, so the existing Lala, Jumla, storefront and ERP
mobile routes resolve from the same hosted build. This includes direct links
such as `/m/<shop>/discounts` and `/m/<shop>/po`.

Cloudflare Pages does **not** support wildcard custom domains. The earlier
instruction to attach `*.kobeapptz.com` to Pages was not deployable. A proxied
DNS record is still needed; the existing wildcard tunnel record supplies it,
but this Worker serves the frontend before tunnel origin resolution occurs.
Existing more-specific API Worker routes retain their precedence. Do not
remove the API route, change its credentials, or stop the local server to test
the frontend.

`Deploy Always-On Public Frontend` tests the down-origin behavior, builds,
validates and deploys the Worker plus assets, then verifies the exact revision
and hosting marker on each public domain. It uses the existing production
Workers token and account ID. Required token permissions are Workers Scripts
Edit and Workers Routes Edit on the account/zone. A missing or insufficient
credential fails deployment explicitly; a skipped deployment is not success.

The `API` service binding calls the existing `kobeos-primary-api` cloud Worker
for same-origin API requests. It sends each write once. If the cloud API is
unavailable, it returns 503 rather than an HTML page or fake success. Backend
health is reported separately from frontend availability.

An online module needs both a hosted page and a cloud API for its workflow.
The deployment checks mobile entry points separately from API health. Verify
each workflow with the correct signed-in roles and cloud records before
calling it ready for a shop-server outage. A page loading confirms hosting.
Discount approvals can read and write the cloud queue. The current POS
manager-credentials prompt still needs a separate cashier-to-owner handoff.
A request recorded only in a local database will only appear in that database.

Shop `/api/media/*` requests remain on the shop's DNS-configured origin with
`Cache-Control: no-store`; images are not copied into cloud assets. Lala hotel
media uses the existing cloud API. External image URLs are unchanged. Shop
images may fail while their origin is offline, without taking down the page.
No business data, availability or transaction confirmations are fabricated.

Tests: `node --test deploy/public-frontend/frontend.node-test.mjs`.

References:
- https://developers.cloudflare.com/pages/platform/known-issues/
- https://developers.cloudflare.com/workers/configuration/routing/routes/
- https://developers.cloudflare.com/workers/static-assets/routing/advanced/serving-a-single-page-application/

### Opt-in read-only storefronts during a shop-server outage

Create a dedicated Cloudflare KV namespace for public shop snapshots, then set the production GitHub environment variables `PUBLIC_SHOP_SNAPSHOTS_KV_ID` (the namespace ID) and `PUBLIC_SHOP_SNAPSHOT_SLUGS` (`johsport` for the pilot). Do not configure a shop without approval to retain its public catalogue during outages. The production master-push deploy also tries to provision only the approved Johsport namespace. Alternatively run Deploy Always-On Public Frontend with `provision_johsport_snapshot` selected. If the existing deployment token permits listing and creating Workers KV namespaces, only the dedicated Johsport namespace is created and reused by name on subsequent releases. If it lacks access, normal deployment continues with the feature disabled; supply the environment variables after provisioning manually. Set `PUBLIC_SHOP_SNAPSHOT_SLUGS=disabled` to disable named-namespace discovery.

While the source is healthy, request the existing public endpoint with `?page=1&limit=100`; the deploy workflow attempts this once and normal storefront traffic refreshes the snapshot no more than once per 10 minutes per shop in ordinary operation. The worker stores a public field projection and up to 12 verified small JPEG/PNG/WebP files from exported public media paths, not supplier costs, stock, owner records, or customer data. Missing images use placeholders. Replication does not take payments or queue orders.

Snapshots expire after 48 hours and are not served if live explicitly returns 404/410. For immediate administrative withdrawal, remove the slug from the allowlist and redeploy or delete its `public-shop-v1:<slug>` KV key. Do not treat an outage-time withdrawal as reflected until that action propagates. If the PC is already down when enabling the pilot and no snapshot was previously seeded, no catalogue is invented or served. Verify a healthy seed and an actual controlled origin-off test before claiming outage availability.

The outage page copies the actual published POS product name, price and category. It does not rename imports or infer missing metadata. If a listing title looks like a photo filename or UUID, edit the existing product title in the merchant's catalogue and refresh the publication while the source is healthy. For a photo in the outage feed, attach a real cover image served by an accepted public media-token route; confirm the healthy shop API can return it as JPEG, PNG or WebP within 256 KiB. The snapshot copies up to 12 qualifying images (others show a fallback), so a visible live photo is not by itself evidence that the offline copy has that photo. Verify against the updated outage snapshot. Discover, Grid and Search only browse the saved publication; they do not constitute an after-hours order flow.

The separate after-hours request UI stays browse-only unless the production build explicitly sets `AFTER_HOURS_CLOUD_API_BASE` to an independent HTTPS API base (including `/api`) and that service returns readiness for the shop and individual product/variant. Never set this to a fallback that can route to the merchant PC. The cloud must own the published tenant and catalogue rows and its authenticated owner inbox. Checkout here sends a request for the shop to handle later; it does not verify available stock or collect payment. An ambiguous send can be retried in the same tab, including after reload, by re-entering the same items and details within two hours. A salted request fingerprint and ID, not the contact, address or basket, are stored in sessionStorage. A known receipt stores just its reference and expiry for status lookup in that same shop and tab. Closing the tab or clearing storage removes this recovery path; customers should keep the receipt reference.
