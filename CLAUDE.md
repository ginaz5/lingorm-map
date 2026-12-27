# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Agent rules live in AGENTS.md

`AGENTS.md` is the authoritative repository-wide agent instruction file (editing rules, location-data and exchange-rate rules, commit/PR/merge permissions and merge tiers, completion report format). **Read it before editing.** This file covers commands and architecture; it does not restate those rules.

Other required reading, by task:

- `README.md` — full architecture diagrams, data schema, deploy config
- `note/TECH_DECISIONS.md` — ADRs
- `note/LOCAL_TESTING.md` — local verification procedure
- `docs/README.md` — index of current exchange-rate contracts and runbooks

`docs/archive/` is historical only — do not treat it as current requirements.

## Commands

```bash
npm install
netlify dev                    # http://localhost:8888 — Vite + Netlify Functions
npm run dev                    # Vite only; /api/* will 404
npm run typecheck              # tsc --noEmit -p jsconfig.json
npm test                       # node --test (all tests/*.test.mjs)
python3 -I -B tests/exchange-rates-1965-python-http.test.py   # offline Python transport test (CI runs it)
npm run test:browser           # builds, then Playwright smoke tests (tests/browser/*.spec.mjs)
npm run build                  # → dist/
```

Run a single test file:

```bash
node --test tests/parsecsv.test.mjs
```

Location data workflow (requires `NOTION_API_KEY` in `.env`):

```bash
npm run locations:refresh                       # export → validate candidate → promote to data/locations.csv
npm run locations:export:notion -- --output data/locations.next.csv
node scripts/validate-location-snapshot.mjs data/locations.next.csv
node scripts/validate-favorite-compatibility.mjs data/locations.csv data/legacy-favorite-ids.json
npm run location:verify -- validate --all       # read-only Notion↔snapshot reconciliation
npm run location:verify:ui                      # localhost review UI
npm run test:location-verification              # the 6 verification test files
```

Pre-push gate (also what CI check `test` runs, Node 22): `npm run typecheck && npm test`, the Python test above, and `npm run test:browser`. Netlify additionally runs `bash build.sh && npm run build`, which also validates the snapshot and both SuperRich branch mappings.

## Architecture

Vanilla JS + ES modules + Vite static site on Netlify. No framework, no runtime TypeScript. UI state is client-side. The backend is Netlify Functions plus Netlify Blobs for exchange-rate state, and one GitHub Actions workflow for SuperRich 1965 collection.

**Two independent boot flows in `src/main.js`:**

1. **Data** — `/api/locations` (`netlify/functions/locations.mjs`) serves the committed `data/locations.csv` snapshot → `src/data/csv-parser.js` → `src/core/state.js` → `rebuild()` fans out to `src/ui/render.js` and `src/map/map.js`.
2. **Map** — `/api/config` (`netlify/functions/config.mjs`) reads the browser SDK keys and Map ID through `globalThis.Netlify.env.get()`. They are not committed or bundled into `dist/`, but the keys remain visible in browser network traffic by design and must be protected with provider-side website/API restrictions and quotas. Google Maps loads as primary; on missing configuration or script failure `src/map/map.js` falls back to HERE Maps. Each provider initializes its map before `buildMarkers()` runs.

`src/app/app-coordinator.js` sits between the two: filter/map synchronization and language-change orchestration. `src/core/state.js` is a single mutable object imported by nearly everything — changing its shape means auditing state, CSV parsing, render, map, forms, and the `config`/`locations` Netlify Functions.

Module responsibilities table: see `README.md` § Module responsibilities.

**Exchange rates** (loaded by `src/features/exchange-rates.js` and `src/features/exchange-rates-1965-branch.js`):

- SuperRich Thailand (green): Netlify scheduled function `exchange-rates-fetch.mjs` writes full snapshots to Blobs; `/api/exchange-rates` serves them.
- SuperRich 1965 (orange): Netlify scheduled function `exchange-rates-1965-dispatch.mjs` dispatches `.github/workflows/exchange-rates-1965.yml` (main only). The workflow collects through `scripts/exchange-rates-1965-python-http.py` and publishes per-branch quotes to Blobs; `/api/exchange-rates-1965-branch`, `-cache`, and `-runtime` are read-only.
- Runtime control flags, circuit breakers, and source guards in Blobs gate both brands. Contracts and runbooks: `docs/README.md`.

## Non-obvious constraints

- **`DATA_SOURCE=notion` is the only valid value.** `build.sh` hard-fails on `sheet`. Post-2026-07-21 three-status cutover, `normalizeStatus()` maps legacy `verified`/`needs review` → `Paused`, so the sheet path would render zero public locations.
- **Only `Published` rows are public.** `Paused`, `Inactive`, blank, and unknown statuses are hidden everywhere (list and markers share one allowlist).
- **`Slug` values are favorite IDs in user `localStorage`.** Renaming a slug silently breaks saved favorites — `validate-favorite-compatibility.mjs` is the guard.
- **Every `Published` row needs a valid `Country Code` + `Destination Key` pair**, or snapshot validation fails and blocks the deploy.
- **Typecheck scope is an explicit allowlist** in `jsconfig.json` `include`, not the whole `src/`. It expands incrementally; `tests/typecheck-config.test.mjs` asserts the configuration. Adding a file to `include` also pulls in its import graph.
- **Bilingual is a test-enforced contract.** New user-facing strings go in both zh and en in `src/core/i18n.js`.
- **`__DATA_UPDATED__`** is injected by `vite.config.js` from `git log -1 --format=%cI -- data/locations.csv`, so data freshness depends on the snapshot's commit time.
- **`?favs=` links are offers, not state.** `state.sharedFavorites` holds an undecided link; `localStorage.favorites` changes only on a user action. Never write a URL's list into storage at boot.
- **Browser tests stub every API and map SDK** (`tests/browser/app.mjs`) and use their own small snapshot, so location updates cannot break them. `@playwright/test` is pinned to an exact version so cloud sessions can use the preinstalled browser.
- **Exchange-rate production state is live.** Workflow dispatches and `fx:*` control commands change what users see and hit real sources; they need owner approval (`AGENTS.md` § Exchange Rates). Tests never contact the real sources.
- **`EXCHANGE_RATES_ENABLED` must be exactly `true` or `false`**, or `/api/exchange-rates` returns `503 invalid_configuration`. Day-to-day on/off is the runtime flag (`npm run fx:control`), not this variable.
- `dist/` is build output — never edit or commit it.

## Claude Code cloud sessions

- Push only to the branch the session assigns (`claude/...`).
- `gh pr` and other GraphQL-backed commands are refused; use REST through `gh api`. Merge with `gh api -X PUT repos/ginaz5/lingorm-map/pulls/<n>/merge -f merge_method=squash`. This path is not yet confirmed through the proxy; if it answers 403, ask the owner to merge on GitHub.
- The session's GitHub proxy refuses branch deletion, repository settings, and ruleset writes (HTTP 403). Rely on the repository's **Automatically delete head branches** setting, or list the branches for the owner to delete.
- The session's network allowlist does not include `*.netlify.app`, so the agent cannot open a Deploy Preview. Use local Playwright screenshots and leave the preview check to the owner (`AGENTS.md` § Merge tiers).
