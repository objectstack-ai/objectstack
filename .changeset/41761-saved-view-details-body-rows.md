---
'@object-ui/app-shell': patch
---

fix(app-shell): a saved view's Details tab draws its list settings instead of "missing from schema" notices

Clause-②: no
Metadata-protocol: none

In Studio, the Details tab of a saved view in a writable package showed "Field … declared in form layout but missing from schema. Skipping." in place of Description, Type, Data, Columns, Filter, Sort and Searchable Fields. A stored view keeps its list settings under `config`, while the view form names those settings directly, so the form looked for them on the wrong level.

The Details form now draws a view's Name and Label from the view itself and every other row from its `config`, and writes each edit back where it lives: a Description or Columns edit lands in `config`, a Label edit on the view, and the list's own `config.label` is kept as stored. A validation issue under `config` is shown on the row that edits it. Types without a body keep the form they had.
