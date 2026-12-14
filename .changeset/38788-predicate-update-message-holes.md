---
'@objectstack/objectql': patch
---

fix(objectql): a multi-row update fills a validation message's stored-row holes

Clause-②: no
Metadata-protocol: none

A validation rule message such as `Note {{ record.note }} was {{ previous.note }}` now reads the same on a multi-row (filter) update as on a single-record update. Before, on an object whose only rules are `format` or `json_schema`, a multi-row update rendered every `previous` hole, and every `record` hole over a field the update did not write, empty, because nothing else on that object asked for the stored rows.

Now the update reads the matched rows once when a rule message (or its translation) carries a hole, and judges each row with its own stored values, naming the row in the refusal (`(record <id>)`), as rules that read the stored row already did. Whether the write is refused does not change. An update that matches no row is still judged once on its payload. A message with no hole reads nothing more than before.

The validation docs now also say that a `datetime` hole renders in the server's time zone when the write carries none (a platform job, an anonymous form submission). Nothing to migrate.
