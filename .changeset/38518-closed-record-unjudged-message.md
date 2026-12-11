---
'@objectstack/spec': patch
'@objectstack/objectql': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

The closed-state lock's refusal for a write it cannot judge (ADR-0162 D4: a line that names its master by something other than one id, a read of the state that fails, a many-row write past the per-row ceiling on a store with no line probe) now carries a person-facing sentence. A new Operation Message Catalog key, `record_closed_unjudged`, with no placeholders, in en, zh-CN, ja-JP and es-ES, is set as that refusal's `userMessage` in the caller's locale. It does not say the record is closed and names no record id, API name or state value, so ADR-0162 D8 holds on every path of the lock. The refusal's code (`409 RECORD_LOCKED`), its `reason` (`cannot_judge`) and its developer `message` are unchanged.
