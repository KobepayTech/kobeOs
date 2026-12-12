# KobeOS MVP pilot

The MVP starts with a single owner on one Windows PC. Choose English or Kiswahili, create an account or return to an existing one, and either set up the business or go straight to the desktop. **Start here** opens the actual work apps. **Plans & payments** opens Subscriptions; **All apps** keeps the full catalogue available. No paid plan or payment is needed to reach the desktop. The catalogue is not a claim that all modules are ready to run a business.

## First pilot

Start with Property as the pilot workflow. Keep Retail, Hotel, and Cargo available through the starter, but do not onboard additional pilot businesses before their own exit checks pass.

| Workflow | Evidence required before live use |
| --- | --- |
| Device and account | A clean Windows install starts through its shortcut. Upgrade a disposable copy of a previous pilot profile and restart twice; verify records and settings survive. Rehearse rollback from a pre-upgrade snapshot. Verify the account methods the real sign-in page advertises, using controlled accounts. A provider not set up stays unavailable. |
| Property | In a pilot workspace: create one building, unit and test tenant; cancel print and confirm the code stays inactive; print with the target device; record a test partial collection exactly once; reconcile the remaining balance and new code. Keep test records separate from the real ledger. |
| Retail | Verify one approved test payment from buyer to the staff queue. Retries must produce one charge and ticket. Pending payments must never start picking or packing. Test each payment method independently before advertising it. |
| Hotel and Lala | Use one isolated test hotel and guest. With HotelOS offline, reserve only an allotted room; a request without inventory must remain pending. Reconnect and verify one reservation in HotelOS and My Trips. Lala continuity and WhatsApp are separate release branches. Do not use the production Pages project or production database as staging. |
| Cargo | One synthetic shipment, one label and one receiving event. Verify company boundaries with two different test accounts before a second carrier joins. |
| Rent SMS and WhatsApp | Use controlled recipients only. Test the approved sender and delivery report before offering SMS in a pilot. Leave public WhatsApp bot signup gated until Meta business verification and review are complete. No bulk tenant messages during release testing. |

## Deployment safeguards

- Build Windows with publishing disabled for pilot acceptance. Record the commit, artifact hash and installer signing status. Do not use a production tag, public update feed or customer machine for this test. A working shortcut or an unpacked Electron renderer is not an installer acceptance test.
- Use a separate test database. A production migration is not a preview. Use synthetic data and sandbox credentials; do not bring real tenant contact details or balances into a test workspace.
- Release POSys client and API capabilities together. Do not overwrite or automatically import historical local-only records. Snapshot the database and pilot profile, and preserve both if rollback is needed. Don't run overlapping desktop backends against the same database.
- After upgrading, sign in once online to refresh each account's offline module access. The first offline launch with no account-specific entitlement snapshot offers only core apps.
- Keep release scope narrow: a failed provider or unverified peripheral stays disabled. Do not market the pilot as a production rollout.
