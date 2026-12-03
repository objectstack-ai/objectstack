---
'@objectstack/service-analytics': patch
---

fix(service-analytics): a measure over a summary that declares its currency is priced

Clause-②: yes (widening)
Metadata-protocol: none

A dataset measure that takes an amount aggregate (`sum`, `avg`, `min`, `max`) over a `summary` field now carries a currency on its result column when the summary declares `currencyConfig`. Before, only a `currency` field counted as money, so such a column came back bare. This affects `POST /analytics/dataset/query` and the dataset draft preview.

- A summary declaring `currencyMode: 'dynamic'` (or a `currencyConfig` with no mode) rolls up amounts in the home currency, so its column takes the request's tenant currency, as a sum over its child field does. A derived `sum` / `difference` whose operands are all tenant amounts counts such a measure among them, so it is priced too (for example "planned minus actual cost").
- A summary declaring `currencyMode: 'fixed'` carries its code, as a `fixed` currency field does.
- Unchanged: a summary that declares no `currencyConfig` is still a number, whatever it rolls up, and so is a `count` over it. A `ratio` or `product` stays bare. The compile-time currency guards still judge `currency` fields, and fields of any type through a record-mode `currencyField`, as before; they read no summary's `dynamic` or `fixed` declaration, so every dataset that compiled before still compiles.

**The widening.** `AnalyticsServiceConfig.sourceFieldMeta` may answer a new optional `currencyMode`, the field's declared `currencyConfig.currencyMode`, given only when a `currencyConfig` is declared. The plugin's own bridge answers it. A host that builds the service by hand and leaves it out keeps today's answer for summaries. `DeclaredCurrency`, the answer type of `DatasetCompileOptions.declaredCurrency` (re-exported from the package entry), gains the same optional `currencyMode?`; it has no effect at compile, because the guards do not read it.
