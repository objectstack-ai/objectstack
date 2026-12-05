---
'@objectstack/skills': patch
---

docs(skills): the actions page of objectstack-ui teaches the second save-time refusal on an action body's capabilities

Clause-②: no
Metadata-protocol: none

`skills/objectstack-ui/rules/actions.md` already said that a body's write without `api.write` is refused at save (`action-body-write-capability-undeclared`). It now says the same of every other call the sandbox gates: a call missing its token is refused at save under `action-body-capability-undeclared`, and the fix is to add the token the message names to the body's `capabilities`.

The section on the body's `ctx` now says that an identity-assignment write from an action body is refused, and points at the "Elevation stops at identity assignment" bullet of objectstack-automation, which names the four objects and the way to grant a position or a permission set instead.

Nothing in the platform changes; both refusals were already made.

The text is paid for inside the file, which goes from 16284 to 16282 bytes and stays at 4071 priced tokens. Two passages leave: the line that listed the location names used until protocol 19 (`list_toolbar`, `list_item`, `record_header`, `record_more`, a view's `bulkActions`), retired names a protocol 19 author no longer writes, and the closing note "Set `refreshAfter: true` when the action mutates the record", which the page's two examples that set `refreshAfter: true` still show.
