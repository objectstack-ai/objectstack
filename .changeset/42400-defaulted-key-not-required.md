---
'@object-ui/app-shell': patch
---

fix(studio): a form drawn from a served schema shows no required marker on a key the schema defaults

Clause-②: no
Metadata-protocol: none

Studio forms drawn from a `/meta/types` schema no longer put the red required `*` (or `aria-required`) on a key whose schema carries a default: such as a validation rule's Events, Priority and Severity, at the top level of the form and inside nested object blocks. The served schema is the output derivation, which lists every `.default()` key under `required` even though saving without it fills the default, so the form told authors to fill keys they can leave alone. A required key with no default keeps its marker, and a form layout row that declares `required: true` itself still shows it. The served `/meta/types` answer is unchanged. Nothing to migrate.
