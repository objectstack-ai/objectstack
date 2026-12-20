---
'@objectstack/objectql': patch
---

fix(objectql): a working calendar whose Maintained Through is before its Maintained From is refused with both dates written the way the writer reads dates

Clause-②: no
Metadata-protocol: none

The refusal under Maintained Through on the working calendar form used to print both dates as ISO days, such as `2026-12-31`, whatever language the administrator works in. It now prints them through the template engine's `date:medium` formatter in the writer's locale (the request's `Accept-Language`, else the organization's language settings): `2026年12月31日` for a zh-CN writer, `Dec 31, 2026` for en-US. The day is the same on every server time zone. A writer that states no locale, such as a seed, an import or a bare API call, still reads the ISO day. The field, the code (`invalid_value`) and the 400 `VALIDATION_FAILED` envelope do not change.
