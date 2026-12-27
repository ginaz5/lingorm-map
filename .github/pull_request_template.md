**Risk: Low | Medium | High.** <!-- One or two sentences: what this changes for users and what could break. -->

**Merge tier:** 1 (agent may merge) | 2 (UI: owner checks the Deploy Preview) | 3 (high-risk: owner says merge)
<!-- The highest tier of any changed file. Definitions: AGENTS.md § Merge tiers. -->

## Summary

<!-- What changed and why, in plain words. Link the issue or earlier PR if any. -->

## Changes

- `path/to/file`: what changed

## Testing

- [ ] `npm run typecheck`
- [ ] `npm test`
- [ ] `python3 -I -B tests/exchange-rates-1965-python-http.test.py`
- [ ] `npm run test:browser`
- [ ] `npm run build`
- [ ] Snapshot validators (only for `data/` changes)
- [ ] Local Playwright screenshots at 390px and desktop, zh and en (only for UI changes)
- Not checked: <!-- for example a real device, production behavior after deploy -->

## Risks

<!-- Data, favorites (`Slug`), exchange-rate production state, Netlify credits, rollback plan. Write "None" if none. -->
