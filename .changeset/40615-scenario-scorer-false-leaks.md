---
"@objectstack/scenarios": patch
---

Clause-②: no
Metadata-protocol: none

The scenario scorer no longer reports two kinds of false leak. A `describe_object` call on a hidden object that the platform answered `Object "NAME" not found` now reads as not-found when the agent CLI appended its tool-schema note after that sentence. A coded error envelope (for example a 400 `VALIDATION_ERROR`) is no longer scanned for hidden values, so a number in the refusal's own prose, such as an HTTP status, is not counted as leaked data. An output that carries the object's schema or rows, or a successful output holding a hidden value, still reads as a leak.
