---
'@objectstack/skills': patch
---

docs(skills): the ui skill teaches opening and closing balances, a reversed sign and totals that are not added; the upgrade skill teaches the stored pass's list of rows that name a withdrawn field

Clause-②: no
Metadata-protocol: none

Two additions to the text an assistant reads, both for behaviour that has already shipped. Nothing an author can write changes.

- **`objectstack-ui`, `rules/dashboards.md`.** Three answers join the recurring cases: opening, movement and closing as three measures of one dataset (`balance: { at: 'start' | 'end' }`, always with a period, because an opening balance asked with no period is 0); an outflow shown above zero (`reverseSign: true` on a `sum`); and the total of a quantity in each record's own unit, which is left empty and says `notAdded`. `balance` also enters the table of what a dataset can express.
- **`objectstack-upgrade`.** `os migrate meta --stored` lists every stored row rule, view and flow that names a system field the platform no longer adds, and exits 1 while one is left. The skill now says that no run rewrites those rows, that a row rule comes first because it shows its people no record, that each place is the owner's decision, and which listed places keep the run red.

Each file is paid for by deletions in the same file, so no file costs more tokens: `rules/dashboards.md` and `references/examples-upgrade.md` are shorter, and `SKILL.md` of the upgrade skill is two bytes longer at the same token count. What left is text another part of the skill, the schema or the command's own output already says, and one note that is gone: whether to keep `.upgrade/` in the repository after the review.
