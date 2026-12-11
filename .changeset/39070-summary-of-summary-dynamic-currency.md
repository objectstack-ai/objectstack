---
'@objectstack/spec': minor
'@objectstack/objectql': patch
---

feat(spec,objectql): a roll-up of a `dynamic` roll-up may declare `currencyMode: 'dynamic'`

Clause-②: yes (widening)
Metadata-protocol: added

A `sum`, `min`, `max` or `avg` summary may now declare `currencyConfig: { currencyMode: 'dynamic' }` (or `{}`) when the child field it rolls up is itself a `sum`, `min`, `max` or `avg` summary that declares `currencyMode: 'dynamic'`. Such a total is drawn in the organization's home currency, as a roll-up of a `dynamic` currency field already is. For example, a project's approved budget can sum its budget lines' `total_cost`, where `total_cost` is a `dynamic` roll-up of each line's cost items.

The rule reads one link only. The child summary's own declaration is judged by the same rule, by `defineStack` (`os validate`, the build) and by a single-object save or publish on a running server, in either registration order. So every link of a chain ends at a `currency` field in `dynamic` mode. A child summary that declares no `currencyConfig` carries no currency and stays refused, and the message now tells you to declare `dynamic` on it. A `count` child stays refused.

Every stack that parsed before still parses. New exports from `@objectstack/spec/data`: `isTenantCurrencySummary` and `isTenantCurrencyRollupSource`. Nothing to migrate.
