---
'@objectstack/spec': minor
'@object-ui/core': patch
'@object-ui/plugin-charts': patch
---

feat(ui): a measure's `format` can leave out the zeros at the end

Clause-②: yes (widening) — widened face: a new `optionalDecimals` export (with its `PatternDecimals` type) in @object-ui/core
Metadata-protocol: semantic
Skills-docs: follow-up #44628

A measure's `format` can now mark decimals as optional, with zeros in brackets, the way the numeral pattern language writes them. They are drawn only when the number has them.

| `format` | 12 | 10.785 | 0.123456 |
|:---|:---|:---|:---|
| `0,0.00000` (as before) | `12.00000` | `10.78500` | `0.12346` |
| `0,0.[00000]` | `12` | `10.785` | `0.12346` |
| `0,0.00[000]` | `12.00` | `10.785` | `0.12346` |

It holds for a percent (`0.[00]%`), for a measure with a `currency` and for a `$` in the pattern, in report and dashboard tables, their totals, KPI tiles and the CSV export of a report. The `format` of a chart axis, and an axis that shows a percent measure, follow the same rule.

**What changes for an existing app.** A pattern with one pair of brackets after the point was accepted before and drawn as if the brackets were not there: `0,0.[00]` showed 12 as `12.00`, and shows it as `12` now. To keep the zeros, delete the brackets: `0,0.00`. A pattern without brackets draws exactly what it drew.
