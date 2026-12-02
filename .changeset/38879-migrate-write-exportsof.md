---
'@objectstack/cli': patch
---

fix(cli): `os migrate meta --write` writes through the scaffold's `exportsOf(…)` wiring, and no run says "Applied" for edits it has not written

Clause-②: no
Metadata-protocol: none

**The stock template now upgrades by itself.** Every project scaffolded by `create-objectstack` wires its collections through one local helper, `const exportsOf = (barrel) => Object.values(barrel)` (typed in the current template), so `views: exportsOf(views)`. `--write` read that as an opaque call and left every site for the author (`not written [helper]: the value is built by exportsOf(…)`), so an 18.x project moving to 19 got 0 of its edits written. It now reads a project's own one-line forwarding wrapper of `Object.values` as the call it wraps and follows the barrel to the module files, as it already did for `Object.values(views)`: the scaffold reproduction writes 3 of 3 and the re-run over the written sources is clean. A wrapper is followed only when the walk can prove it forwards: a module-level `const` arrow or function expression, or a `function` declaration nothing reassigns, reached locally or through a relative import, with one plain parameter and a body that is `Object.values(param)` or `param` itself. Anything else (a filter, a sort, a second statement, a default or extra parameter, a `let`) is still refused as a `helper`, and nothing is guessed.

**A stack the writer cannot follow now says so first, and points at each site.** When `--write` writes none of the chain's edits, the first line of its group reads `0 of N mechanical change(s) written — your stack is built by \`createAppStack(…)\`, which --write cannot follow to the sources; apply these by hand …`, naming each call that blocked the walk. Every site left for the author also gets a `found at FILE:LINE` line when exactly one object literal in the project matches the site's element by content (by its `name`, or by at least two of its values). That line is a pointer for the hand edit, not a proven source, so `--write` never writes it. Measured on a real seven-package app built by factories: 146 of its 154 sites carry one; the 8 without are translation keys assembled from merged bundles.

**Wording.** The mechanical-change group no longer opens with "Applied N mechanical change(s)", which read as done before anything was written. A dry run prints `Would apply N mechanical change(s) (a dry run: no source is written without --write):`, and a `--write` run prints `N mechanical change(s) to apply (what --write wrote is reported below):`, then its `Wrote K of N` (or `0 of N … written`) line. The `--json` payload is unchanged.
