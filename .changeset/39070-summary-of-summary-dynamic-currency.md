---
'@objectstack/spec': minor
'@objectstack/objectql': patch
---

feat(spec,objectql): a roll-up of a `dynamic` roll-up may declare `currencyMode: 'dynamic'`

Clause-②: yes (widening)
Metadata-protocol: added

A `sum`, `min`, `max` or `avg` summary may now declare `currencyConfig: { currencyMode: 'dynamic' }` (or `{}`) when the child field it rolls up is itself a `sum`, `min`, `max` or `avg` summary that declares `currencyMode: 'dynamic'`. Such a total is drawn in the organization's home currency, as a roll-up of a `dynamic` currency field already is. For example, a project's approved budget can sum its budget lines' `total_cost`, where `total_cost` is a `dynamic` roll-up of each line's cost items.

The child summary's own declaration is judged by the same rule, by `defineStack` (`os validate`, the build) and by a single-object save or publish on a running server, in either registration order, so an acyclic chain ends at a `currency` field in `dynamic` mode. A chain that never reaches one is refused at both doors: a summary that rolls up itself through a self `master_detail`, or objects whose `dynamic` summaries roll up each other. On a running server, a new roll-up over a stored `dynamic` summary whose own roll-up is already refused is refused as well. A child summary that declares no `currencyConfig` carries no currency and stays refused, and the message now tells you to declare `dynamic` on it. A `count` child stays refused.

Every stack that parsed before still parses. New exports from `@objectstack/spec/data`: `isTenantCurrencySummary`, `isTenantCurrencyRollupSource`, `dynamicRollupChainDefectOf` (with its `DynamicRollupChainDefect` type) and `recordCurrencyDynamicRollupChainError`. Nothing to migrate.
