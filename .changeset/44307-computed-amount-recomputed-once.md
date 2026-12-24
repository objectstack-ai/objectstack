---
"@objectstack/spec": patch
"@objectstack/objectql": patch
---

Clause-②: no
Metadata-protocol: none

Saving a document with its lines now recomputes the document once or twice, not once per line, when it stores an amount calculated from the lines' total, such as an invoice's total with tax and its amount in the home currency. This holds for `POST /api/v1/batch` and for a bulk update of lines (`updateMany`, a grid edit). What is stored and what is refused stay as they were.

What you may notice: the document's update hooks, validation, audit entry and live-update event run once per recompute, where they ran once per line. In a bulk update of lines, a hook that reads the document's total or amount no longer sees each earlier line in it, as it already did not for a document without a calculated amount. A row permission or a sharing rule that reads the total or the amount likewise judges by the new value only once the bulk update ends. In `POST /api/v1/batch` all of them still see each earlier line.

It applies to a stored calculated field that no value on the way can make the save fail for: a yes/no that answers a comparison, or an amount that is rounded, `double(round(... * 100)) / 100`, with no minimum, maximum, NOT NULL column or other constraint on it and no rule reading it. An amount that is converted into the home currency is converted by the first line that changes it, so a missing exchange rate is refused as before. A calculated amount without the rounding is still recomputed after each line: add the rounding to save long documents faster.

One limit: an amount too large for its database column (about 1e35 on PostgreSQL and MySQL), or a home amount above about 1.8e308, is refused only when it is the amount the batch ends on.
