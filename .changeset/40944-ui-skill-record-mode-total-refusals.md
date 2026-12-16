---
"@objectstack/skills": patch
---

docs(skills): the UI skill's dashboards page teaches the save-time refusal of a total over a per-record currency or unit

Clause-②: no

Metadata-protocol: none

`skills/objectstack-ui/rules/dashboards.md` said only that a `currencyMode: 'record'` amount refuses `sum` / `avg` / `min` / `max` unless grouped by its code field. An AI author who followed it wrote the plain sum and met a refusal the page never named. The dataset `currency` paragraph now teaches the rule as the platform ships it:

- A `sum` / `avg` / `min` / `max` over a record-currency amount, or over a `unitMode: 'record'` quantity, with no declared dimension over its code or unit field is refused by `os validate` and at save or publish (422, `measure-record-mode-ungrouped-refused`), and the whole dataset stops answering.
- The two fixes: add that dimension and select it with the measure, or measure the amount's `homeAmount` field. A parent-path `currencyField` admits only the home field or the parent's `summary`.
- Along an `include` path both fixes carry the path: `order.amount` takes a dimension over `order.currency_code`, not the base object's `currency_code`, or the measure over `order.amount_home`.
- A derived sum or difference of a record-unit quantity and a measure outside its unit field is refused too (`measure-derived-unit-mixed-refused`); a ratio, a product and a count operand are not judged.
- An object save that newly leaves a stored dataset's total ungrouped is refused 422, naming the dataset: add the dimension to the dataset first. A package's "Publish all" and a package-bound draft's verdict do not refuse it, so publish that object on its own, or run `os validate` first.

The new text is paid for inside the file by deleting comments and sentences that restated a rule the page states elsewhere, so the page costs the same as before. Five eval cases in `evals/analytics-inline-vs-dataset.json` cover the two raw totals, the derived unit twin, the joined amount and the field switched to per-record currency. Nothing an author can write changes.
