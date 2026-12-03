# Fuzz and property tests (Clean-up-Fuzz-1, Dec 2026)

Pure input handling of the Edge Functions and the merchant tablet, driven with fast-check.
No network, no database, no secrets.

Run from this folder (its `deno.json` sets `nodeModulesDir: none`; the repo's
`node_modules` would otherwise break Deno):

    cd supabase/functions/tests && deno task fuzz

More runs per property: `FC_RUNS=20000 deno task fuzz`.
