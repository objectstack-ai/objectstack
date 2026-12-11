---
'@objectstack/spec': patch
---

Clause-②: no
Metadata-protocol: none

The closed-state lock's cannot-judge sentence (`record_closed_unjudged`, new in this release) is reworded in en, zh-CN, ja-JP and es-ES so it reads right whatever the refused write was: it says "this action" instead of "changed" and "saved", because the write may be an edit, a create, a delete or a restore, and it no longer tells the reader to try again, because two of the three cases answer the same on every retry. It still says nothing about the record being closed and names no record id, API name or state value. The key, its lack of placeholders, and the refusal's code, status, reason and developer message are unchanged.
