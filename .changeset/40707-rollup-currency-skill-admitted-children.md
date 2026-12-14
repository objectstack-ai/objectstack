---
'@objectstack/skills': patch
---

fix(skills): objectstack-data teaches the roll-ups that may declare `currencyMode: 'dynamic'` as the build admits them

Clause-②: no
Metadata-protocol: none

`rules/field-types.md` of `objectstack-data` said `defineStack` refuses `currencyMode: 'dynamic'` on every roll-up except one over a child's `homeAmount.field`. The build admits more than that, so an agent following the skill left a currency off roll-ups that may carry one. The paragraph now states the rule as it is:

- a `sum` / `min` / `max` / `avg` summary may declare `currencyMode: 'dynamic'` (no `defaultCurrency`) over a child `currency` field in `dynamic` mode, a stored home amount included, or over a child summary declared the same way;
- a chain of such summaries ends at a `currency` field: a summary that rolls up itself, or a chain that returns to where it started, is refused;
- `dynamic` on any other roll-up, and any `currencyConfig` on a `count`, are refused as before.

Nothing an author can write changes; only the skill text moves.
