---
'@object-ui/core': patch
'@object-ui/app-shell': patch
---

fix(ui): the refusal of an action stays on screen until it is closed

Clause-②: yes (widening)
Metadata-protocol: none

When an action was refused, the message that says why was gone after four seconds, before two or three sentences could be read, and on a phone nothing kept it. The refusal now stays until the person closes it. Running the same action again on the same record takes the old refusal away, so refusals do not pile up and a success never stands beside an old refusal. An action with no name, target or label cannot be told from another, so each of its refusals waits to be closed. Signing out takes the refusals away too. On a phone the close button of a message now answers a tap up to 12 px around it. An action that sets `toast.duration` keeps its own time, and success messages leave after four seconds as before.

For a host that wires its own toasts: a refusal reaches the `ToastHandler` with `duration: Infinity` unless the action sets one. The handler may now return a function that closes the toast it raised, and the runner calls it on the next run of that action. A handler that returns anything else works as before. The handler's return type is now `unknown` instead of `void`, so a function annotated `: void` that returns the handler's result no longer type-checks: call the handler without returning its result. `closeStandingRefusals()` closes all of them, for a host whose signed-in person changes.
