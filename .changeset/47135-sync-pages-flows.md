---
"@objectstack/cli": patch
"@objectstack/spec": patch
---

feat(cli): `os pull` and `os push` carry pages and flows

Clause-②: yes (widening)
Metadata-protocol: none

A syncable package (`syncable: true`) may now hold pages and flows, one definition each: `pages/NAME.page.ts` and `flows/NAME.flow.ts`. Both commands stopped on such a file, and on a package that had one made in Studio.

- The code of an `html` or a `react` page is text in its `source`. A change made in Studio comes back with `os pull` line by line.
- A flow with a `script` step is refused at its file and line, inside a loop or another container too: the step calls a function of the server's own code, which a synced package does not have.
- The plan of `os push` says when the code of a `react` page is new or changed, which runs in the browser of everyone who opens the page, and names a flow that runs as the system.
- `os push` names the flows it sends to a server whose config does not turn flows on (`requires: ['automation', 'triggers']`), and stores them all the same.
- `os generate flow` writes into a syncable package. A menu entry that opens a page of the package is checked at its line.
- Studio no longer says that pages and flows do not sync: a server's package row lists both in `syncedTypes`.

Nothing to migrate. A package that kept its pages or flows in a second package may leave them there.
