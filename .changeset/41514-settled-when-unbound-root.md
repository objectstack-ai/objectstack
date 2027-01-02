---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: a deadline's `settledWhen` that reads `parent` or `previous`, and an option's label in an `object-master-detail-form` section, are refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #47966

<!-- adr-0087: registered settled-when-unbound-root-and-parent-form-label-refused -->

**BREAKING** accept-set narrowing at the object, object extension and page save (Studio, REST `PUT /api/v1/meta/TYPE/NAME`, MCP) and in `os validate` / `os build` / `os lint`.

- **Before.** Both saved with no finding. The console evaluates `settledWhen` with the row as `record` and nothing else of the record, so a read of `parent` or `previous` faulted and never settled the deadline; where nothing else did, a finished record kept showing as overdue. An option's label in a condition of the block's `sections` never matches, because the record holds the option's value.
- **Refused now as `expression-invalid`:** the `settledWhen` of a `date` or `datetime` field that reads `parent` or `previous` in any spelling. That includes a condition that worked through its `record` part alone, such as `record.status == 'done' || parent.status == 'done'` in either order.
- **Refused now as `display-rule-option-label`:** in an `object-master-detail-form` page block's `sections`, a section's `visibleWhen`, a `{ field }` entry's `visibleWhen`, and an inline field's `visibleWhen`, `readonlyWhen` and `requiredWhen`. An `object-form` block's were refused already.
- **Not changed:** the other field rules still read `previous`, and `parent` on a master-detail line. Stored metadata keeps loading and working as before. Its next publish is refused, an unrelated edit included, until the condition is fixed. A draft still saves.

**What an author does.** FROM `record.status == 'done' || parent.status == 'done'` TO `record.status == 'done'`: drop only the part that reads `parent` or `previous`, and the result stays what it was. FROM `previous.status == 'done'` TO `record.status == 'done'`. FROM `parent.status == 'done'` TO a field of this object that holds a copy of the header's value, read as `record.FIELD`. FROM `record.status == 'Confirmed'` TO `record.status == 'confirmed'`.
