---
"@objectstack/spec": patch
"@objectstack/platform-objects": patch
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

Studio's view column inspector now names the choices of its Alignment, Pinned and Summary pickers in the Studio's language. A Chinese author designing a list column picked from `left`, `center`, `right` and `count`, `count_empty`, `percent_filled` and the rest, in English, beside an otherwise Chinese inspector; the pickers now read 左对齐 / 居中 / 右对齐, 左侧 / 右侧 and 计数 / 空值数 / 非空占比 and so on, with the same names in all eleven shipped languages. The view authoring form declares the three option lists (exactly the column's allowed values), so the values a view stores are unchanged. A column whose summary is stored as `{ type, field }` keeps its nested inputs; the named choices apply to the plain function form only.
