---
'@objectstack/service-analytics': patch
---

Clause-②: no
Metadata-protocol: none

A refused MySQL identifier-quote lowering of an analytics statement or read scope now writes one server-side `error` line that names the object (and the alias or cube), the offset, the text's length and a bounded excerpt of the refused text around the offset, so an operator can find the offending token. The message returned to the caller is unchanged and still carries no statement text.
