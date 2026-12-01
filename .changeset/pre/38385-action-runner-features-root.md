---
'@object-ui/react': patch
---

fix(react): an action gated on a deployment feature shows when that feature is on

Clause-②: no
Metadata-protocol: none

An action declared with `requiresFeature` (its `visible` gets a `features.<flag>` conjunct at parse time), or with a hand-written `features.*` gate, was hidden in the Console even when the feature was on: the action runner evaluated it without the deployment's `features` flags, so the predicate faulted and the action hid fail-closed, with an `[ActionEngine] … predicate threw` warning in the browser console. On a deployment with two-factor sign-in on, "Enable Two-Factor Auth" never appeared on a user's own record. `useActionEngine` and `ActionProvider` now bind the predicate scope's `features` onto the runner beside `current_user`, so these gates answer from the served flags: the action shows while its feature is on and stays hidden while it is off. Nothing changes for an action with no feature gate.
