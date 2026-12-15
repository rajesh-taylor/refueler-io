# SESSIONS — refueler-io
*Canonical session log for `rajesh-taylor/refueler-io`.*
*Each entry: session ID · date · what shipped · carry-forward.*

---

## Session allocation

Primary: 100 · Buffer: 25 · Total: 125
Planning sessions: uncounted by convention.
Buffer is untouchable until a block overruns.

---

## Dependencies — read before merge (H4b · 5 Nov 2026)

Same rule as refueler-share (H4 Supply-Chain-1). This repo has no CLAUDE.md, so it lives here.

- **Exact pins** in every `package.json` (no `^` or `~`); the lock file decides the rest.
- **Read before merge.** A Dependabot PR is never merged on green CI alone: read its changelog and the
  lock-file diff (new packages, install scripts, maintainers), then fold it into a commit that summarises
  that diff, or close it with one line saying why.
- **Majors are planned sessions** (Eleventy, wrangler), never a weekly merge.
- **No install scripts:** `npm ci --ignore-scripts` locally and in CI (`.github/workflows/ci.yml`), plus
  `npm audit signatures` on both lock files. A package that needs one is a decision to record here.
- **Served scripts are self-hosted or pinned with SRI.** `supabase-js` lives in `src/assets/vendor/`
  (fetched from the npm tarball, integrity-checked); a CDN script needs an exact version and `integrity`.

---

## Block map

| Block | Scope | Status |
|---|---|---|
| Block 0 | Theme default fix, footer stamp, CC-25 banner removal, duplicate sessions query | ✅ Closed CC-65 (commit 2f5895d) |
| Block 1 | Schema hardening: RLS scoping, opsTogglePause write, PIN RLS verify | 🟡 Queued |
| Block 2 | Consumer app ↔ merchant tablet live connection | 🟡 Queued |
| Block 3 | Franchise dashboard completion | 🟡 Queued |
| Block 4 | Dev console hardening + investor telemetry | ✅ Closed CC-65 (this session) |
| Block 5 | Merchant onboarding flow | 🟡 Queued |
| Block 6 | Darwin Push Port upgrade | ⚪ Deferred |
| Block 7 | Passenger count join (CC-48) | ⚪ Deferred |
| Block 8+ | Editorial, iOS/Android beta prep, Darwin bridge deploy, Ticketing MVP | ⚪ Future |

---

## Session log

### CC-65 Block 0 (commit 2f5895d) — date: ~2026-07-08
**Scope:** Immediate housekeeping pass.
**Shipped:**
- `command-centre.html`: flipped default theme — `:root` is now Carbon, `[data-theme="paper"]` is the override. Footer version stamp updated.
- `dev-console.html`: removed stale CC-25 standing banner. Fixed duplicate `sessions` query in `loadTelemetry`.

**Carry-forward:** Block 1 (schema hardening) queued.

---

### CC-65 Block 4 (this session) — date: 2026-07-15
**Scope:** Dev console instrumentation hardening + investor-ready telemetry.

**Schema changes (migration: `add_settled_sats_and_investor_role`):**
- `orders`: added `settled_sats bigint` column — gross sats written at Lightning settlement.
- `merchant_users`: added `investor` to role CHECK constraint.

**Edge Function:**
- `blink-webhook` v8 deployed (`verify_jwt: false` confirmed). At settlement now writes `settled_sats` and `routing_fee_sats` to `orders` table via `order_id` FK. Also writes `settled_at`. Invoice cleared for privacy. Non-fatal if `orders` update fails — `merchant_orders` settlement already confirmed first.

**Schema observation (no action taken):**
- `franchise_group_id` already present on `venue_partners` — Block 1 migration item is done.
- `spatial_ref_sys` RLS disabled — PostGIS system table, low risk, flagged to owner.

**Files shipped:**
- `dev-console.html` — telemetry grid extended 2×3 → 3×3. Three new tiles: Lightning Volume (`settled_sats` sum), Routing Fees (`routing_fee_sats` sum), Orders/Hour SVG sparkline (last 12h, hourly buckets). First Order Per Venue table added below grid. Log Stream section now has Live Order Feed (venue, gross/fee/net sats, payment status, timestamp) above the `log_entries` stream.
- `investor-snapshot.html` — new file. Magic-link auth, `investor` role gate (verified against `merchant_users` on every session). KPIs: Lightning Volume, Paid Orders, Active Venues, Commuter Wallets. Orders/hour sparkline. Venue traction list (first paid order per venue). Context block. No raw data. No console access.
- `command-centre.html` — added `investor` → `investor-snapshot.html` to `ROLE_DESTINATIONS` and `ROLE_LABELS`.

**To provision an investor account:**
1. Investor signs in via magic link at `command-centre.html` (or any Supabase auth flow) to create their `auth.users` record.
2. Look up their UUID in Supabase Auth.
3. Insert into `merchant_users`: `{ user_id: <uuid>, email: <email>, role: 'investor' }`. No `venue_id` needed.
4. Next sign-in routes them to `investor-snapshot.html` automatically.

**Carry-forward:**
- Block 1 (RLS hardening, opsTogglePause write) — next priority.
- Block 2 (consumer app ↔ merchant tablet) — after Block 1.
- `order-status.tsx` nav patch (refueler-app project, coordinate MasterContext).
- `car_park_occupancy` strip from FEEDS array — bundle with next rail-signal-poll touch.

---

### Notes-List-1 (commit 10bc0b6) — date: 2026-09-27
**Scope:** One source list for Notes articles; `/notes/latest.json` for the Share receiver card (refueler-share build list N-1, R-10/R-11).

**Shipped:**
- Each article's front matter now carries `cardTitle`, `summary`, `topics`, `date`, `readTime`. `eleventy.config.js` builds `collections.notes` from `src/notes/*/index.njk`, newest first (+ `monthYear`, `isoDate` filters).
- `src/notes/index.njk` renders cards from the collection. Same markup; card summary is now the approved line (A1): "If a legal order reached your file transfer service tomorrow, what would it hand over? Eight services compared."
- `src/notes/latest.json.njk` → `/notes/latest.json` (`notes-latest.v1`: title, summary, url, date). `src/_headers`: `Cache-Control: public, max-age=300`. Pages serves it as `application/json` by default.
- Subpoena article dated 2026-07-28 (first commit of the article).
- Verified live: latest.json parses with the right title, `content-type: application/json`, `max-age=300`, no cookies; /notes/ card correct.

**To publish a new article:** add `src/notes/<slug>/index.njk` with the five fields above. A newer `date` puts it first on /notes/ and in latest.json. No other step.

**Carry-forward:**
- The article's own header (topics, "July 2026 · 6 min read") is still hand-written in each article. Update it alongside `readTime`/`date` when rewriting, or render it from front matter in a later small session.
- Share receiver card that reads latest.json: Share-Receiver-2 (refueler-share, N-2 item 9).

---

### Legacy-Keys-2 (commits c13fba8, 24a0e41, a3be2ec, 76a329b, a73d2f1) — date: 2026-12-03
**Scope:** Supabase legacy keys, steps 1–4 (plan: refueler-share-private `strategy/docs/hardening/Supabase-Legacy-Keys-plan-2026-11-03.md` §8).
**Shipped:**
- Cron → `rail-signal-poll` on the named secret key `cron` (Vault), `verify_jwt=false`, key checked in code. Migration `20261203_legacy_keys_2_cron_secret_key.sql`.
- Publishable key on every static page; `/merchant/` tablet sends Bearer only with a user token.
- Deployed source of 8 Edge Functions into `supabase/functions/`, verbatim.
- 7 functions read `SUPABASE_SECRET_KEYS` / `SUPABASE_PUBLISHABLE_KEYS` (old names as fallback until step 8). `fee-monitor` + both rail syncs need the secret key named `ops` (not yet created; they refuse every call).
- Retired in the dashboard (Rajesh): `blink-balance`, `blink-webhook`, `bolt11-create-invoice`, `rail-signal-archive`, `match-day-detector`. Their source stays in git.

**Carry-forward:** dry run Mon 7 Dec (incl. tablet PIN + one test order), legacy keys off Mon 14 Dec, step 8 tidy after. Snags under "Ongoing / bundled".
**Part 2 (same evening):** Status "How it works" reworded (`c8753cc`); /privacy/ discloses Cloudflare's script and its year-long `cf_clearance`, plus the check before payment (`423f5c5`); Supplier watch (`c1c6fb9`); Eleventy 3.1.8 (`bb13dcb`), analytics Worker dev tools (`ef21024`, deploy is Rajesh's), Dependabot #1/#4/#9 closed; Supabase support ticket drafted (Rajesh sends).

---

### Clean-up-Fuzz-1 (commits 63fa01f…72501c9) — date: 2026-12-03
**Scope:** the eight Legacy-Keys-2 snags, plus fuzz/property tests for the merchant terminal and rail input paths.
**Shipped:**
- **create-order v11 (deployed v13):** BOLT11 no longer stored anywhere (nothing read it; the app takes it from the reply), so `BOLT11_ENCRYPTION_KEY` is unused. Commission from `venue_partners.commission_pct` (migration `20261203_cleanup_fuzz_1_commission_and_invoice.sql`, run by Rajesh in the SQL editor: default 15, 0–50, 20 old encrypted invoices cleared). No live CoinGecko price (5 s, £5k–£500k) = 503; the £85k fallback is gone. Order body checked (UUID venue, £0.01–£500, 2 dp).
- **verify-pin v3 (v5), update-lightning-address v2 (v4):** PIN must be 4–8 digits; one shared, bounded rate limiter; Lightning addresses must be public domain names (no IPs, localhost, ports, paths).
- **Rail (rail-signal-poll v13, loadings v8, stations v13):** parsers moved to `parsers.ts`; fixed NaN coords, Infinity/objects as values, null services, `<Station>` matching `<StationList>`, `.` in tag names, `__proto__` keys. Cron checked live after deploy (both feeds 200 at 23:50).
- **webhook-handler retired:** no Numo tablets, secret never set, and none of its columns exist in `merchant_orders`. Source kept; `svix.ts` hardened and tested. Deleted from Supabase 4 Dec.
- **Merchant tablet:** customer item names and CSV menu names went into `innerHTML` raw (stored XSS on the tablet). Now escaped via `merchant-tablet-pure.js`; PIN pad digits only; no NaN prices/times.
- **/dev/:** Blink tile, `sessions` and `log_entries` panels and JSON import removed.
- **Docs:** test PINs removed from the Master Context. They were the live PINs of the steakhouse test account (checked against the hashes): Rajesh changes them.
- **Type errors:** rail-signal-poll TS7006 and verify-pin TS7053 fixed; all 7 functions pass `deno check`.
- **Fuzz suites:** `supabase/functions/tests/` (fast-check 3.23.2, 41 tests, also green at 20,000 runs): `cd supabase/functions/tests && deno task fuzz`.
- Encryption rule: no encryption left in these functions (the AES-GCM invoice copy is gone rather than re-keyed).

**Done 4 Dec (Rajesh):** `webhook-handler` deleted in the dashboard; all 5 custom secrets deleted (`BOLT11_ENCRYPTION_KEY`, `BLINK_API_KEY`, `BLINK_GRAPHQL_URL`, `BLINK_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY`), none read by the 7 live functions. Blink and Anthropic keys also revoked at source.

**Carry-forward (Rajesh):** change the steakhouse staff + owner PINs · dry run Mon 7 Dec now also tests create-order v11 (one test order) and the tablet PIN on verify-pin v5.
**Carry-forward (code):** tests aren't in CI yet (add a Deno job) · rate limits are still in-memory per instance · DNS names can still point at private IPs (needs a resolve-then-check, or an egress rule).

---

### Labs-1 — date: 2026-12-08
**Scope:** a Refueler Labs page for the live side projects.
**Shipped:**
- `/labs/` (`src/labs/index.njk`, `assets/css/labs.css`): "Lab projects." — two boxes, The NutPub and toothache.fyi, each with a home-page screenshot (`assets/images/labs/`, taken 8 Dec) that dims on hover and opens the site in a new tab; Alpha chip, two-sentence description for investors and grant makers, "built on" line.
- Menu: Labs replaces Editorial (Editorial pages stay live and in the sitemap; to be redesigned back later). `/labs/` added to the sitemap allowlist.
- Share is not on the page: it is a main product, not a lab project.

**Labs-2 (same evening):** Legend moved into Labs as a third card (Research tag; the card shows the holding page's two lines, no screenshot). Menu: Share · Notes · Labs · Editorial · Support · Privacy (Legend out, Editorial back; Legend page highlights Labs). Home row is two boxes, Share · Labs (Legend, Pass and Merchants off until built); home description updated. toothache.fyi footer now links to /labs/ (its own repo).

**Carry-forward:** NutPub footer "A Refueler Labs project" → `https://refueler.io/labs/` (NutPub session). Re-take the screenshots when either home page changes a lot. Change The NutPub's chip when it leaves test money.

---

### Legend-Copy-Flag — flagged 2026-12-15 from `refueler-legend` (not yet fixed)
Three Legend strings on refueler.io break Legend's copy rules (`refueler-legend/legend-ux-language.md` §1; claims checked against `legend-threat-model.md`). Rules in short: no "no logs" claim without the structural qualifier; no claim that a single server can't learn anything (v1 splits each lookup between two nodes, but each node sees a prefix and your IP); no present-tense claims for a service that isn't built.

| File | Now | Replace with |
|---|---|---|
| `src/labs/index.njk:51` | A Bitcoin block explorer that doesn't record what you look up. | A Bitcoin block explorer that splits each lookup between servers, so none of them sees which address you checked. |
| `src/legend/index.njk:3` (description) | Query Bitcoin addresses, transactions, and blocks without telling anyone what you're watching. No logs. No tracking. No account. | A Bitcoin block explorer in research. Each lookup is split between servers, so none of them sees which address you checked. No account. |
| `src/legend/index-spa.njk:3` (description) | same as above | same as above |

Keep as is: the Labs panel "Block explorers are surveillance tools. Legend is the alternative." and the home row's "private Bitcoin lookups".
Before adding any new Legend string to this site, check it against those two files. Same work as Legend-Claims-1 in `refueler-legend/SESSIONS.md`.

---

## Complete session plan — all remaining work

Session counts are estimates. Planning sessions uncounted.

### Block 1 — Schema hardening (3–5 sessions)
1. RLS policy: `merchant_orders` scoped to `venue_id` from `merchant_users` (merchant/branch roles).
2. RLS policy: franchise_hq reads only `orders` for venues in their `franchise_group_id`.
3. `opsTogglePause`: implement Supabase write — `venue_partners.active` toggle. Add `pause_reason` text column if needed.
4. Verify `staff_pin_hash` + `owner_pin_hash` RLS read policy on `merchant_users`.
5. Fix `franchise-dashboard.html` `loadOrders`: change from `orders` direct query to RLS-scoped query or view.

### Block 2 — Consumer app ↔ merchant tablet connection (5–8 sessions)
1. Confirm `create-order` Edge Function writes correctly to both `orders` and `merchant_orders`.
2. Verify `bolt11_payment_hash` is written to `merchant_orders` at order creation (needed for webhook matching).
3. E2E test: place consumer app order → row appears in `merchant_orders` → merchant tablet picks it up on 15s poll.
4. Verify webhook: settlement → `merchant_orders.payment_status = 'paid'`, `orders.settled_sats` populated.
5. Confirm `order-status.tsx` nav patch (coordinate with refueler-app MasterContext).

### Block 3 — Franchise dashboard completion (5–8 sessions)
1. Post-Block-1 RLS: wire `franchise-dashboard.html` `loadOrders` to scoped query.
2. Auth gate: replace `@refueler.io` domain check with `franchise_hq` role check from `merchant_users`.
3. Per-venue commission breakdown wired to real data.
4. Operator Controls: `toggleVenueActive` and `saveEmail` — verify RLS policies, implement writes.
5. KPI strip: pull from real `orders` data scoped to `franchise_group_id`.

### Block 5 — Merchant onboarding flow (8–12 sessions)
1. Design the onboarding path: magic link sign-in → role assignment → PIN set → first login confirmed.
2. `merchant_users` row creation: needs a provisioning mechanism (admin UI, Edge Function, or Supabase dashboard workflow).
3. PIN set screen — web page for owner PIN setup post-first-login.
4. Staff PIN distribution flow.
5. Venue association confirmation screen.

### Block 4 carry — Dev console (1–2 sessions)
1. `payment_processor` display in Orders table: flag any legacy `zebedee` rows with a warning pill.
2. Log Stream: add `session_id` column to `log_entries` display rows.

### Block 6 — Darwin Push Port upgrade (deferred — dedicated session)
- `refueler-darwin-bridge` repo ready (Railway.app deploy locked).
- Real STOMP integration replaces current mock timestamps in all three Command Centre files.
- Do not start until Blocks 1–4 closed.

### Block 7 — Passenger count join (deferred)
- CC-48: `rail_reference_loadings` cannot be joined to live Darwin feed.
- Deferred until a clean join key solution is identified.

### Block 8 — Ticketing MVP (CC-66)
- Apple Developer Program required for PassKit.
- Scope TBD in dedicated planning session.

### Block 9 — Gate plugin (CC-67)
- Scoped after CC-66.

### Ongoing / bundled
- ~~`car_park_occupancy`: strip from FEEDS array~~ — already gone (checked Clean-up-Fuzz-1).
- `.well-known/assetlinks.json` SHA256 fingerprint: replace placeholder at first signed Android build.
- `refueler-darwin-bridge` licence decision: bundle with Darwin Push Port session.
- `CONTRIBUTING.md`: deferred — end of August, all three open-source repos simultaneously.
- CC-60 partnerships outreach (Aaron): held pending call.
- ~~Legacy-Keys-2 snags (3 Dec 2026)~~ — all eight done in Clean-up-Fuzz-1 (3 Dec); Rajesh's leftovers in its entry.

---

*"Nothing stops this train."*
