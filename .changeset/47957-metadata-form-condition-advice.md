---
"@objectstack/lint": patch
---

fix(lint): the fix line for a wrong condition on a metadata-editing form names a condition that form can read

Clause-②: no
Metadata-protocol: none

The Console reads the conditions of a form with `data: { provider: 'schema' }` with a small reader of its own, which knows no function. When such a condition handed `has()` a wrong argument, the refusal said to write `has(data.status)` or `'status' in data`. That form reads neither, so an author who followed it got a condition that saved and then showed the element on every draft. The fix line now says `data.status != null`.

Three more fix lines of the same family had the same fault on that form and are corrected: an unregistered function (it named the function list and a formula field), a syntax error (its example started with `record.`), and a condition over the size limit (it named a formula field). `os explain` says the same. What is refused does not change, and no other form, page or menu entry gets a different message.
