---
'@object-ui/plugin-detail': patch
---

fix(ui): a related tab always leads with New, and a lookup with a default no longer turns it into a picker

Clause-②: no
Metadata-protocol: none

On a record page's related tab, a `master_detail` child whose rows only need one record picked, such as a project member or a quote line, now shows **New** as the button. **Add**, which opens the picker and creates a row for each pick, is in the **⋮** beside it, together with **Import**. Tabs linked by a plain lookup, and every related list on a phone, already worked this way.

A child whose one other required lookup has a `defaultValue`, such as an invoice with a default billing cycle, no longer offers **Add** at all. The picker listed the billing cycles, and a pick created an almost empty invoice.

A related list with an authored `add` keeps it as the button. To bring the picker back to the front on a page, declare `add` on its `record:related_list` block.
