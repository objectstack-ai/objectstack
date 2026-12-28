---
"@objectstack/spec": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

feat(spec): one answer to which field of an object can name the business unit of a record

`@objectstack/spec/security` gains `judgeRecordUnitField(object, field)` and `recordUnitFields(object)`, with the types `RecordUnitFieldVerdict` and `RecordUnitFieldRefusal`. A field is accepted when the application declares it, it is a lookup to `sys_business_unit` that holds one value, and its object is not one of the platform's. A refusal says why, in a sentence for the author. The linter and the server are to ask the same function, so that a rule is not accepted by one and refused by the other. Nothing asks yet outside the sharing plugin.
