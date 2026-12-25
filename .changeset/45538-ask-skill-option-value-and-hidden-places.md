---
'@objectstack/skills': patch
'@objectstack/mcp': patch
---

docs(skills): the ask skill says what to do when a filter value is no option of its field, and stops answering from another place

Clause-②: no
Metadata-protocol: none

`objectstack-ask`, which `GET /mcp/skill` also serves, gains four rules:

- **A choice field is filtered by its stored value in a metric query too.** The rule stood in the object-query step only. It now stands once, for `selection.runtimeFilter` and for `where`.
- **`notAnOption` on an answer.** `query_dataset`, `query_records` and `aggregate_records` note a filter value that is none of the field's options and send `ifNotAnOption` beside it. The skill tells the assistant to do what that text says before it reports any figure from the answer, so a filter written with an option's label no longer ends in "0 deals won".
- **A platform object that records another thing is not the app's record.** When the app's accounts are not listed, the assistant says it cannot see them. It does not count `sys_user`. Tasks and notes are still answered from `sys_task` and `sys_note`, unless the app lists a task or note object of its own.
- **A field the question names and the object does not list.** The assistant says the data it can read does not record it, and that it may be hidden. It does not answer from a field that records another fact: a reason is not a note. A field that records the thing asked about under another label still answers. `withheldFields` is named for `aggregate_records` as well, and no other field answers in the hidden one's place.

The file pays for part of the new text by deleting the sentence it now says once, and grows by the measured rest. Six eval cases cover the new text.
