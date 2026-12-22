---
'@objectstack/cli': minor
'@objectstack/spec': minor
---

feat(cli,spec): `os migrate meta --from 19.0` lists each line grid that loses its total

Clause-②: no
Metadata-protocol: semantic

From 19.1 a line grid is totalled only where the metadata names the column, so an app that relied on the column 19.0 guessed loses the total under its lines, and the Subtotal / Tax / Total block on a parent with a `tax_rate` field. Nothing refused that metadata, so `os validate` and `os build` stayed green and the upgrade said nothing.

`os migrate meta --from 19.0` now lists each such grid: the parent's form and field group (or the page's master-detail entry), the child object, the path to edit, and the column 19.0 summed there. The choice is yours on each one: write that `amountField` to keep the total, name another numeric column, or leave it out for no total. The command writes no total for you, because 19.0's guess could sum a column of quantities. With `--json` the grids are under `lostGridTotals`, present only when there is one.

The protocol-19 upgrade notes carry the change as `inline-grid-total-only-where-declared`, and the list is printed on every run that reaches it. A JSX page's `subforms` entry is not listed; the note names it.
