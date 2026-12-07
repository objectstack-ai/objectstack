---
'@objectstack/lint': patch
---

fix(lint): admin-facing save warnings name things by the label the admin typed, falling back to the API name

Clause-②: no
Metadata-protocol: none

The user-facing sentence a save warning carries (`userMessage`, rendered from a finding's `userTextParams`) now names each object, field, permission set, policy, book, form, page, dashboard, widget, filter, report, dataset and measure by the label stored in the stack, and shows the API name only where that thing has no label, its label is not a plain string (an inline locale map), or it is not in the stack being checked (an undeclared permission set, an object no package provides, a column the platform injects). Before, these sentences showed API names, so an admin who labelled a permission set `服务工程师` read the generated `fuwu_gongcheng_shi` in the warning instead.

This covers the ten user-text catalogues that documented API names: the security-posture rule first, then the Auto Number, report chart, form layout, object reference, page sort, record page header, search, list-view sort and dashboard widget rules. A field or name the warning reports as unknown is still shown as written, since it is the text the admin has to correct. Rule ids, `message`, `hint`, `where`, the `os explain` entries and `os validate` output keep the API names, and the sentence wording is unchanged. Nothing to change in metadata.
