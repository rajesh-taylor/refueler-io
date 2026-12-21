# Fuzz and property tests (Clean-up-Fuzz-1, Dec 2026)

Pure input handling of the Edge Functions and the merchant tablet, driven with fast-check.
No network, no database, no secrets.

Run from this folder (its `deno.json` sets `nodeModulesDir: none`; the repo's
`node_modules` would otherwise break Deno):

    cd supabase/functions/tests && deno task fuzz

The first time, or after a package change: `deno install --frozen`.

The seed is fixed, so every run tries the same inputs. CI (`fuzz` in `.github/workflows/ci.yml`)
runs it that way because its logs are public: a red run comes from a code change, and a new
failing input isn't published before it's fixed. Random seeds run on the Mac only:

    FC_SEED=$RANDOM FC_RUNS=12000 deno task fuzz

A failure prints its seed and the shortest input that shows it. Keep both private until the fix is live.
Import `fc` from `./_fc.ts`, never from `fast-check`: that is what gives a test the seed.
