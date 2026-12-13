---
"@object-ui/plugin-form": patch
---

Clause-②: no (no published schema key added; ADR-0035's existing split is honoured, not widened)
Metadata-protocol: none

A child table entered on a parent's New or Edit form is now headed with what names it instead of the fixed "Line Items" (「明细行」). With no authored title (the child FK's `inlineTitle`), the heading is the label of the parent field group that places the table (`fieldGroups[].relatedList`), else the child object's plural label (its label when it declares none), both read the way the form's section navigation and the record page's related list already read them. "Line Items" stays only for a table nothing names. The record page's line-items panel block keeps its own default. (objectstack#41075)
