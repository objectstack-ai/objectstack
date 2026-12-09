---
'@objectstack/skills': patch
---

fix(skills): objectstack-data says a `select` row policy cannot widen a `private` object

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here — `skills/objectstack-data/rules/security.md` (Row-Level Security), `skills/objectstack-data/references/examples-objects.md` (Quick-Start Template); eval 41 in `skills/objectstack-data/evals/hooks-security-seeds-datasources.json` expects it

`skills/objectstack-data/rules/security.md` said a read's `using` policies "AND into the query" and never said what they AND onto: the rows the object's `sharingModel` already gives the caller. Apps built from the skill made their core objects `private` and then gave each position's permission set a `select` policy naming one person's id (`owner == 'e03'`). On a `private` object a caller reads the rows they own and the rows shared to them; a `select` policy narrows those and adds none, so the app's users read none of the rows an administrator had seeded.

The Row-Level Security section now carries one rule in place of its "prefer the sharing model over hand-written policies" bullet:

- a `select` policy only narrows the rows `sharingModel` gives; on `private` those are the caller's own and shared rows;
- for a position that reads rows other people own, choose `public_read` or `public_read_write` and narrow it with the policy, or keep `private` and widen it by `readScope` or a sharing rule;
- never write a literal person id into a predicate: scope by `current_user.*` (the caller's id, or a membership key the roster object declares).

The Quick-Start Template in `skills/objectstack-data/references/examples-objects.md` carried `sharingModel: 'private', // required in practice`. The comment now says when `private` is right (only its owner reads a case) and that everyone else reaches such an object by `readScope` or a sharing rule, not a `select` policy.

Nothing in the platform changes: this is how reads have composed all along, and the docs page on row-level security already says "RLS narrows what the earlier layers already allowed; it never widens". An app whose users already read the rows they should needs no change. An app built the way above: move the object to `public_read` / `public_read_write` and rewrite each policy against `current_user.*`, or keep `private` and grant `readScope` or a sharing rule.
