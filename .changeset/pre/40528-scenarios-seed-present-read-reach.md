---
'@objectstack/scenarios': patch
---

fix(scenarios): a seed the build already holds is counted and bound, and a read grant on a private object no seeded row of the persona's reaches is not measured

Clause-②: yes (widening) — new optional field `present` on the exported `RunHalf.seed` (`./runner`, `orchestrate.ts`) and `HalfScores.seed` (`./runner`, `scorecard.ts`)
Metadata-protocol: none

- **Seed rows the build already holds.** Some builds ship the card's own seed rows under the same ids (their own `data:`). The install door leaves those rows as they are. The runner's seed then counted 0 inserted and 0 refused, the scorecard printed `Seed 0/0`, and the persona bindings were never written. Now the seed reads each object before it loads and counts the rows already there in `seed.present`. It binds each one to the personas as a copied seed is bound: the `owner_id`, the persona record's `user` field and any user-handle field are set where they differ, and `seed.bound` names each field it set. The Seed line reads `N/M, K already in the build`. If the app refuses a binding, the row is refused with the fields it does not hold, and every question or operation that reads it is not measured.
- **`persona-grant:PERSONA:OBJECT:read`.** This check used to pass on the object grant alone. On an object whose org-wide default is private (also the default when none is declared) and that has an owner, a set with no View All, Modify All or `readScope: 'org'` reads only the rows the persona owns or that are shared with it. If the seed makes none of the object's rows that persona's, the check is now not measured and never a pass. It counts in neither passed nor total, and its detail says why. When the seed does give the persona rows on such an object, the check passes and names how many. Reads on every other object are graded as before.
