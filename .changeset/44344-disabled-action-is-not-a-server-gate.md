---
'@objectstack/spec': patch
---

docs(spec): an action's `disabled` says what it does: the console greys the action and does not run it, and the server does not read the key

Clause-②: no
Metadata-protocol: none — description text only; no key, type, accepted value or behaviour changes.

The published description of an action's `disabled` said the action is "shown but refused". Only the console refuses it. A call from the API or an agent runs the action whatever `disabled` says, unless a validation, a hook, `requiredPermissions` or the action itself refuses it. If you rely on `disabled` to stop such a call, put the rule in one of those.

The description of an action param's `visible` now adds that the server checks `required` and never evaluates that predicate, so a param the `preflight` answer may hide is left optional.
