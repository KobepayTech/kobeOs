# Lala booking inside WhatsApp (test pilot)

This adds a **staging-only** Meta Cloud API webhook at
`/api/lala-whatsapp/webhook`. Use a Meta test business phone number and a
genuinely isolated cloud API/database paired with a test HotelOS origin.
Do not use the production-backed API preview workflow or enable it on the
live Lala API. No checkout, real inventory, or real payments are required.

1. Provision one synthetic hotel and room in test HotelOS. Allocate dates
   for instant booking, or opt the test hotel into approval requests. Sync
   its catalogue to the isolated cloud and enable `LALA_CLOUD_BOOKING_ENABLED`
   there. Put that hotel's UUID in `LALA_WA_TEST_HOTEL_ID`.
2. Register only tester phones with Meta's test sender. Supply the Meta app
   secret, test phone-number ID and sender access token using the secret store.
   Set `LALA_WA_GRAPH_VERSION` to the version used by that Meta app. Configure
   separate random secrets for the webhook verification challenge (at least
   24 characters) and quote signing (at least 32 characters). Put only tester
   MSISDNs (international digits, no +) in `LALA_WA_TEST_PHONE_NUMBERS`.
3. Set `LALA_WA_PILOT=true` on the test cloud API. In Meta, configure the HTTPS
   callback URL and verify token, then subscribe the Meta test app to the
   `messages` field. The callback rejects invalid signatures and ignores
   other sender numbers, recipient phones and non-message events.
4. In WhatsApp, send `BOOK Dar es Salaam | YYYY-MM-DD | YYYY-MM-DD | 2` using
   available test dates and the synthetic hotel's location or name. Select
   a room, review total and dates, then confirm. An allocated room is confirmed;
   a request remains pending until HotelOS approves it. Verify the same booking
   reference on retry and one booking in test HotelOS after reconnect.
5. Turn off `LALA_WA_PILOT` when finished. The pilot sends replies only to
   inbound test messages and doesn't send SMS, use payment providers, expose
   passport tokens, or overwrite an existing Lala profile.

The backend lock rechecks price, availability, allocation and booking replay
before creating the existing Lala booking and outbox records. Offers expire
after ten minutes and cannot be accepted from a different WhatsApp number.
This pilot does not send later approval notifications to WhatsApp; it only
reports the result of the initial in-chat reservation or request.

## Production activation (separate from the test pilot)

Default is disabled. Pilot and live cannot run simultaneously in one process.
After an end-to-end test on a dedicated registered Meta business sender,
configure that sender's app secret and access token in the runtime secret
store, subscribe its WABA to the signed callback, and use
`LALA_WA_LIVE=true` with `LALA_WA_PILOT=false`. The live room list is
restricted to `LALA_WA_LIVE_HOTEL_IDS`, a comma-separated list of hotels that
have opted into this launch and have verified cloud inventory or approved
requests. Do not put the test hotel, test credentials, or guest numbers in
production. Replies follow customer messages only; the customer reviews
dates and price before confirming, and pays at the property.

Before enabling the live switch, verify the Lala cloud booking release,
HotelOS reconnect sync, and production DB migration status. Start with one
approved hotel, then test the signed provider callback and inbound read-only
search with a controlled sender; do not create a real reservation for a
verification unless separately authorized. Disabling the live switch stops
new WhatsApp bookings without touching outstanding HotelOS imports.

For users who hide their number behind a WhatsApp username, verify Meta's
business-scoped ID delivery and native contact sharing on a real controlled
handset. The bot replies to the business-scoped ID and asks for native contact
sharing; it won't accept typed numbers or forwarded contacts as verification.
Meta's contact book must include the phone on subsequent booking callbacks.

## Hotel self-service

In the authenticated cloud owner interface, open **Lala Distribution →
WhatsApp booking bot → Create WhatsApp bot**. Lala reuses the saved Meta app
settings by default, with a distinct `LALA_WA_SIGNUP_CONFIG_ID` for
[Embedded Signup v4](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation/).
The hotel admin authorizes Lala and verifies its dedicated phone inside
Meta. This launch supports standard Cloud API, not a migration or
coexistence for an existing staffed inbox.

Confirm Tech Provider access and Advanced Access for WhatsApp messaging
and management. Register the HTTPS owner dashboard origin for Meta Login,
allow its SDK and popup, and configure the app callback at
`/api/lala-whatsapp/webhook/embedded` with messages and account update events.
Set cloud booking and self-service switches only after testing separately.
Use the shared provider key for encrypted hotel credentials, a dedicated
verify token and quote secret. The client receives no secrets. Use cloud
auth with the same owner ID as the synced HotelOS property.

Paused bots don't respond or accept bookings; pausing does not remove
existing reservations. Automatic setup does not create a credit line,
alter an existing staffed number or make a payment.

If the Meta window closes or is blocked, the owner can stop setup and retry
from the same hotel. A retry gets a fresh Lala session; no authorization code
is stored in the browser. It cannot claim another hotel's number.

For Meta's 60-day Embedded Signup configuration, Lala reads the real expiry
from the Graph token debug endpoint. The primary API attempts renewal within
14 days of expiry, at most once per hotel per day. A rejected refresh keeps
the current credential until its deadline. Owners see the expiry in the
dashboard and can reconnect without unpausing a paused bot. Expired or
unverified credentials cannot answer or create reservations. On any prelaunch
database that already has a connection, reconnect it once to verify expiry.

Before enabling self-service, use a fresh staging owner account, an isolated
property and a controlled Meta test number. Close and restart the signup once,
then authorize it, receive one test reply and confirm exactly one test
reservation. Verify real Meta token introspection and renewal on a valid
near-expiry test credential before relying on unattended renewal. Do not use a
customer number, payment or production reservation for this check.
