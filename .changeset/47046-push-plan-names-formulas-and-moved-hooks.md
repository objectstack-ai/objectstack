---
"@objectstack/cli": patch
---

fix(cli): the plan of `os push` names a new or changed formula, and where a hook that runs as the system runs from now on

Clause-②: no
Metadata-protocol: none

- A hook or an action whose body is an `expression` is listed with "its formula is new" or "its formula changes".
- A hook with `runAs: 'system'` that moves to another object or event is listed with the old place and the new one, whether or not its script changes.

The plan is what a person reads before answering yes. Nothing is refused that was not refused before.
