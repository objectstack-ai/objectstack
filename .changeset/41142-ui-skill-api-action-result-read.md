---
'@objectstack/skills': patch
---

fix(skills): objectstack-ui says what `${result.*}` reads after an `api` or `script` action

Clause-②: no
Metadata-protocol: none

`rules/actions.md` of `objectstack-ui` showed `onSuccess.navigate` reading a flow's `isOutput` variable and nothing else, so an agent writing a "create and open" button had to guess the binding after an `api` action. The sentence over the Examples now names the read for each executor the hop is declared beside: an `api` call's response (`${result.id}` after a `POST /api/v1/data/task` create), a `script`'s return, a flow's `isOutput` variable.

A new eval case covers a page button that creates a record and lands on it. Nothing an author can write changes.
