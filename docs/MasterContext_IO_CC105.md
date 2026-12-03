# Refueler Master Context — IO CC-105
*Updated: 2026-08-22 (CC-105 / Web-Touch-1 — hamburger nav, S-32 owner two-col, S-33 ops sign-out, S-28 privacy padding, S-29 nav portrait, S-34 CHANGE button Carbon contrast)*
*Supersedes: MasterContext_IO_CC104*

---

## Session allocation
500 primary + 50 buffer = 550 total. Planning/Opus sessions uncounted.
Sessions used to CC-104: ~100 counted + uncounted planning sessions.

---

## Project overview

Refueler is a Bitcoin-native privacy ecosystem. Products: Share (live at `refueler.io/share/`), Legend (post-B9), consumer pre-order app (Fenchurch St line), merchant terminal (tablet, counter/kitchen, landscape), Pass (own repo), Relay (Android, waiter/floor staff).

**Product names (locked CC-103):**
- Floor staff Android app: **Relay** (`io.refueler.merchant`) — "Relay by Refueler"
- Consumer app: **Refill** — React Native, Blink Lightning, commuter pre-orders

**Supabase project:** `tihgvdokeofnjxjkenmm`
**Webhook URL:** `https://tihgvdokeofnjxjkenmm.supabase.co/functions/v1/blink-webhook`

**GitHub repos:**
| Repo | Local path |
|---|---|
| `rajesh-taylor/refueler-io` | `/Users/rajeshtaylor/Documents/refueler.io/` |
| `rajesh-taylor/refueler-app` | `/Users/rajeshtaylor/Documents/refueler.io/refueler-app/` — dev branch local, push pending |
| `rajesh-taylor/numo-fork` (Relay) | `/Users/rajeshtaylor/Documents/refueler.io/terminals/numo-fork/` |
| `rajesh-taylor/refueler-share` | `/Users/rajeshtaylor/Documents/refueler-share/` |
| `rajesh-taylor/refueler-legend` | `/Users/rajeshtaylor/Documents/refueler-legend/` |
| `rajesh-taylor/refueler-mint` | `/Users/rajeshtaylor/Documents/refueler-mint/` |
| `rajesh-taylor/refueler-pass` | Own repo + Claude project |
| `refueler-ecash-lab` | **Local only — never push** |

---

## Sim-Close — DECLARED COMPLETE (2026-08-17)

All four stages complete. `INCIDENT-PROTOCOL.md` in `refueler-io/docs/`.

---

## Pre-merchant gate list

| # | Gate | Status | Notes |
|---|---|---|---|
| G-1 | Merchant settlement wiring | ✅ CC-97 | `create-order` v10 — LNURL-pay |
| G-2 | Menu Management v1 | ✅ CC-104 | `merchant_menu_items`, CSV import, chip panel, overlay |
| G-3 | iPad physical check | ✅ CC-103 | Website confirmed on iPad and iPad mini |
| G-4 | Hardening-A | ✅ CC-94 | |
| G-5 | orders→venue_partners FK | ✅ CC-94 | |

**All gates cleared. First real merchant pending commission rate planning and Revolut Business account.**

---

## Payment architecture — locked CC-97

Consumer → Merchant: LNURL-pay via `create-order` v10. Sats direct to merchant wallet.
Relay floor → Merchant: same rail, `origin:'floor'` on `merchant_orders`. Cash/card: record-only, `status:'confirmed'` immediately.
Refueler Blink float: Refueler operating sats only (reward payouts). Never in consumer→merchant path.
Fiat commission: Stripe → Revolut Business. Rate: planning session required before first merchant.

---

## Merchant terminal — file locations (locked TDP-A)

**HTML:** `src/merchant/index.html` · **JS:** `src/merchant/merchant-tablet-logic.js` · **CSS:** `src/merchant/merchant-tablet-styles.css`
**Orientation:** Landscape. Relay is portrait handheld.

---

## Terminal design — current state (post CC-104)

**Status colours (protected):** Pending `#C8A96E` · In Prep `#7899D4` · Ready `#3DCA7A`
**Owner toggles (fixed CC-104):** On = solid `#3DCA7A`, Off = solid `#C8943A`, white knob. Both themes.
**Nav pill:** QUEUE · OPS · OWNER. `pillQueue()`/`pillOps()` call `closeOwnerPanel()` first — fixed CC-104.
**Menu overlay:** has full nav bar with `← Back`, PAPER/CARBON pill. No dead-end states.

**Owner tab — S-32 redesign spec (Web-Touch-1):**
Two-column split below stats row. Left: Lightning address (ellipsis, gold lock → change flow) · On-chain address · Venue status toggle · Arrival strip toggle. Right: Shutdown terminal toggle · Reserved (stamps/Legend post-B9). Toggle spec: green on, amber off, both themes.

**Known snag S-33:** "Sign out to return to the Command Centre." second instance still in OPS view. Fix at Web-Touch-1 open.

---

## Darwin strip — architecture (locked CC-104 planning)

**Current data:** `rail_signal_current`, feed `departure_board_staff`, `feed_key=FST`. 10 outbound services from FST, platform numbers, destination CRS, actual/scheduled times. Polled every 2 min (`rail-signal-poll` v10). Column is `source_updated_at` (stale `fetched_at` ref fixed CC-104).

**Station labels:** Full Fenchurch St line CRS map in JS — FST, LIM, WHA, BFR, UPM, GRY, TIL, EBD, SOR, PFL, BAS, LES, SOC, SRY, CHF, OCK, LEI, CHO, SOB, PRI, ROC.

**Venue type / data need (locked CC-104):**
- End-of-line (FST, SRY, SOC): need **arrivals** feed — trains arriving carrying customers. No departures needed, they're the terminus.
- Mid-line (Leigh-on-Sea, Grays, Pitsea etc.): need **departures from FST** + calling point data to calculate ETA at their station.

**Darwin session plan (locked CC-104):**
- Darwin-A (Sonnet): arrivals feed for FST/SRY/SOC, strip redesign showing up to 4 arrival tiles (platform, origin, ETA).
- Darwin-B/C (2-3 Opus): mid-line ETA architecture — calling points, timetable mapping, per-station venue context. Darwin service detail endpoint has calling points.
- Darwin-D (Sonnet): mid-line strip build and test.
- Strip-Design (Opus): dedicated design session after Darwin-B/C. Straight-line tube-map aesthetic. St Pancras multi-platform scale in mind.

---

## Menu Management v1 — locked CC-104

**Table:** `merchant_menu_items` — id, venue_id (FK), name, description, price_gbp, category, available (bool default true), unavailable_since (set by trigger on available→false), position, created_at, updated_at. RLS: authenticated SELECT/INSERT/UPDATE/DELETE own venue.

**CSV import:** replace flow (truncate + batch INSERT). Max 100 rows. Columns: name, description, price_gbp, category. Numbers: File → Export To → CSV (not Save).

**UI:** MENU ▾ chip panel in queue header (collapsible). Ops card shows count + Manage button (full-width, 44px). Menu overlay: 40% left (CSV upload + item list, toggles immediate-save), 60% right (2×2 grid: Top items today, Last import, Currently unavailable with since-timestamp, Reserved placeholder). Last import metadata in localStorage keyed to venue_id.

**Deferred to Menu v2:** images per item, stock counts, supplier ordering, previous menu versions, table/seat layout.

---

## Edge Functions (deployed)

| Function | Version | verify_jwt |
|---|---|---|
| `blink-webhook` | v15 | `false` |
| `create-order` | v10 | `true` |
| `blink-balance` | v5 | `true` |
| `rail-signal-poll` | v10 | `true` |
| `verify-pin` | v2 | `false` |
| `update-lightning-address` | v1 | `true` |

---

## Supabase — schema state (post CC-104)

**merchant_menu_items:** live. Trigger `set_menu_item_updated_at()` manages `updated_at` and `unavailable_since`.
**merchant_orders:** `origin` column — `'preorder'` · `'floor'`.
**venue_partners:** authenticated UPDATE on `active`, `pause_reason` only.
**rail_signal_current:** authenticated + anon SELECT. Column: `source_updated_at`.
**merchant_users:** bcrypt PIN columns service_role-only.
**JWT session lifetime:** 43200s (12h).

---

## Design system — warm carbon (CC-103 trial → kept; Carbon is the site-wide default since Share-Cleanup-1, 28 Sep 2026)

**Paper:** `--bg: #E8E2D8` · `--fg: #1A1A1A` · `--surface: #DAD4CA`
**Carbon:** `--bg: #1A1917` · `--fg: #E8E2D8` · `--surface: #242424`
Gold `#C8A96E` · Fonts: Satoshi / DM Sans / IBM Plex Mono / Source Serif 4

---

## Relay (numo-fork) — build state

Latest commit `54b15de`. BUILD SUCCESSFUL. Installed on Pixel 9a.
Pending: S-numo-v31 (numo_navy refs), app display name ("Relay"), Icon-B.

---

## Test accounts

| Email | Role | Notes |
|---|---|---|
| `steakhouse@rajeshtaylor.com` | `independent_owner` | venue_id `c476df85` · staff + owner PINs set (not recorded in this repo) |
| `moniker@rajeshtaylor.com` | `franchise_hq` | Moniker |
| `dev@refueler.io` | `admin` | |

---

## Snag list — active

| ID | Item | Priority | Target |
|---|---|---|---|
| S-22 | Email fallback link block spacing / iOS border | Low | Future email session |
| S-25 | Order tile background hardcoded to Carbon surface token | Low | Future |
| S-35 | Sign-out button on Queue page — move to OPS only | Medium | Next terminal session |
| S-numo-v31 | numo_navy refs in values-v31/values-night-v31 | Low | Next Relay session |

---

## Ongoing action items (Rajesh)

- Open Revolut Business account (before first real merchant)
- ~~Open Blink ops wallet "Refueler Ops"~~ — obsolete: Blink UK closed 31 Aug; ops wallet moves to phoenixd + LNbits on Hetzner (NB-2…NB-5)
- Create Refueler Crypto Ops Ledger
- ~~Push BRIDGE v4.9 to all repos~~ — superseded (BRIDGE is at v6.9+)
- ~~Push `refueler-app` dev branch~~ — done (`origin/dev` exists, checked 28 Sep)
- ~~Disconnect `share.refueler.io` from Cloudflare Pages~~ — done 8 Aug (dormant; Share lives at `refueler.io/share/`)
- Upgrade Supabase to Pro at first real merchant
- ~~Upgrade Cloudflare Workers to Paid~~ — done (Workers Paid live for the Share Worker)
- Commission rate planning conversation before first real merchant

**From Boardroom Brief 6 (run 18 Nov 2026; recommendations, not decided):**
- **Merchant copy must be true per product.** "We don't keep a list of who you pay" holds everywhere. "Your keys stay on your device" holds for NutPub and Share, but **not for Merchant as built**: settlement runs through our phoenixd node and stamps come from our mint. Merchant gets its own honest line. Never name a competitor in public copy (a payee-registry service prompted this).
- **Trade mark knockout, first pass,** on "Refueler", "The NutPub" and "Refueler Pass" ("Pass" alone is generic). Classes 9, 41, 42, 43. A flag list, not a clearance opinion; then a trade mark attorney (about half a day, a contractor) before filing. UK IPO fees checked at source. Before NutPub's first real gig or Share Beta, whichever comes first.
- **Licence check before any Merchant, NumoPay or Pass repo goes public:** `refueler-darwin-bridge` is still "TBD"; the NumoPay fork inherits its upstream licence. Public repos and dated Notes articles are the prior art, so publish design notes with dates while product work stays paused.

---

## Queued sessions

| # | Session | Type | Status |
|---|---|---|---|
| 1 | ~~**Web-Touch-1** — S-33, S-28, S-29, S-32~~ | Sonnet | ✓ closed CC-105 (`25a11cd`) |
| 2 | **Darwin-A** — arrivals feed FST/SRY/SOC, 4-tile strip redesign | Sonnet | After Web-Touch-1 |
| 3 | **Darwin-B** — mid-line ETA architecture | Opus | After Darwin-A |
| 4 | **Darwin-C** — mid-line ETA architecture (cont.) | Opus | After Darwin-B |
| 5 | **Strip-Design** — Opus design, tube-map aesthetic | Opus | After Darwin-B/C |
| 6 | **Darwin-D** — mid-line strip build | Sonnet | After Strip-Design |
| 7 | **Icon-A** — Refill app icon | Opus | After Web-Touch-1 |
| 8 | **Icon-B** — Relay app icon | Opus | After Icon-A |
| — | CA-1 · Block 8 · Pass-A · Events intelligence · Staff Management v1 | Mixed | Queued |
| — | Commission planning · Privacy page · Share API · AD-2 | Mixed | Gap |
| — | Session A (CDK mint) · Status page · September User Guide | Mixed | Later |

---

## Chat import (28 Sep 2026)

The claude.ai refueler.io project memory was exported (127 items, chats 15 Jul – 7 Sep; export kept off-repo) and swept against this repo, `refueler-app`, `refueler-share` and the live site in a refueler-share Claude Code session (Share-Cleanup-1). Most items were already in this file. Since CC-105 (22 Aug) the product work paused while Share ran; nothing below is built.

**Happened after CC-105 (not yet logged here):**
- **Blink UK closed 31 Aug.** Plan: phoenixd + LNbits on Hetzner. Sessions S73b (node architecture, Opus, Share project) → NB-2 Hetzner + phoenixd → NB-3 LNbits + ops wallet + test payment → NB-4 Tor + hardening → **NB-5 `refueler-io` handshake**. The refueler-share block sequence places NB-2…NB-4 after B8 (post-Berlin).
- **Blink fallout, fix at NB-5 (Rajesh, 28 Sep: not urgent, do with the Hetzner work):** `blink-balance` Edge Function (dev-console balance tile) and the vestigial `blink-webhook`; set the test venue's `lightning_address` to a Minibits wallet; Block 8 float mechanics (ADR-MS series) assumed Blink and need revisiting.
- Merchant onboarding docs: one line naming Dana (Silent Payments wallet) as a privacy-preserving on-chain option. Documentation only.
- Subpoena article and Notes index rewritten (30 Aug); the article no longer mentions Blink (checked live 28 Sep).
- Whitepaper texture from the Tower / City of London history chat went into BRIDGE v6.9 (never product UI).

**Stale docs to refresh (a post-Berlin refueler.io docs session, with Rajesh's input):** `docs/claude.md` v4.9 (CC-70) still says Blink only for beta, commission "flat 6–10%" (chats since: 4–8% of order value, and the rate is explicitly unresolved), Carbon `#1A1A1A` / Paper `#F5F0E8`, `blink-webhook` v6 with Svix (Blink doesn't use Svix; v9–v15 rewrote it), `refueler-multi-core` (now `refueler-legend`), `share.refueler.io` and "Paper default".

**Resolved on import:** btc++ Berlin is 30 Sep – 3 Oct (hackathon 1–3 Oct). Warm Carbon `#1A1917` kept and now the default. `share.refueler.io` dormant. Test PINs removed from this file (Clean-up-Fuzz-1, 3 Dec 2026); they stay in git history, so the test account's PINs are to be changed.

**Privacy page session (queued) — add to its scope:** the cookie section says one strictly necessary cookie and no third-party cookies, but the site also sets the `rs-theme` preference cookie on a theme switch, Stripe.js sets `__stripe_mid` / `__stripe_sid` on Share Plans, and `analytics.js` posts events to `analytics.refueler.io`. Make the page match what runs.

**Homepage session note:** the corridor eyebrow stays "Limehouse → Fenchurch Street" until the homepage session decides it (Rajesh holds the reason).
