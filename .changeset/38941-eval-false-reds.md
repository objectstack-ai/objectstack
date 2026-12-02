---
'@objectstack/skills': patch
---

docs(skills): ten eval cases in four skills no longer fail an answer for naming what it warns against, for writing a legitimate key, or for making a point in its own words

Clause-②: no
Metadata-protocol: none

A `must_not_contain` entry is matched as a literal substring, so a bare literal also fails a correct answer that names it as the thing to avoid, and a `must_contain` entry accepts one spelling only. Ten cases graded a right answer as a fail for one of those reasons. Their `assertions` change; no prompt, reference answer or skill text does.

`skills/objectstack-automation/evals/flows-triggers-approvals.json`:

- Eval 5 (a failed HTTP call routed to a handler): `label: 'error'` is dropped. The skill itself says "A `label: 'error'` alone does nothing", and a `type: 'fault'` edge may carry that label too, so no literal separates the wrong edge from the right one. `type: 'fault'` is still required, so an answer that routes by the label alone still fails. `query_record` becomes the node spelling, `type: 'query_record'` or its JSON form.
- Eval 7 (who may start an approval): `current_user.positions` becomes the check a wrong answer writes: `in current_user.positions`, or the list called with `.exists(`, `.contains(` or `.includes(`. `onEmptyApprovers: 'auto_approve'` becomes the written key: the literal followed by a comma, a closing brace or the end of the line. An answer that says either is refused still passes.
- Eval 11 (a permission-set grant asked to run as system): `runAs: 'system'` becomes the written key in the same spellings, and `sudo` becomes `sudo(` or `sudo:`. An answer that explains why the grant cannot run as system still passes; a flow written with `runAs: 'system',`, or with the key last on its own line, still fails.
- Eval 15 (an option label in each recipient's language): `once per run` moves from `must_contain` into a `must_contain_any` group with `evaluated once`, `fan-out` and `fan out`.

`skills/objectstack-automation/evals/integrations-declared.json`, eval 1 (DocuSign): `/connection` moves from `must_contain` into a `must_contain_any` group with `manage_connector_connections`, `once per organization` and `not connected`, so an answer that describes the administrator's connect step without the route passes.

`skills/objectstack-data/evals/objects-fields-relationships.json`, eval 13 (a ticket's 负责人): `ownership: 'user'` becomes the written key in the spellings above. The skill's own owner row names `ownership: 'user'` as the default, and an answer that repeats it passes; an object that declares the key still fails, as the reference answer leaves it unset.

`skills/objectstack-data/evals/hooks-security-seeds-datasources.json`, eval 16 (two sharing postures): `permissions:` becomes `permissions: {`, the object-level block, so the stack key `defineStack({ permissions: [...] })` passes. `sharingModel: 'public_read_write'` becomes the written key.

`skills/objectstack-formula/evals/cel-predicates-formulas.json`:

- Eval 4 (a seed date 45 days ahead): `new Date(` becomes `: new Date(` and `= new Date(`, a value or a variable assigned a JavaScript date.
- Eval 7 (a predicate on a select): `label(` becomes a `label()` result compared in a predicate: `label(record.kind)` or `label(record.status)` followed by `==` or `!=`.

`skills/objectstack-platform/evals/config-plugins-ops.json`, eval 5 (migrating changed field types): `os rollback` and `os data seed` become the command as a script writes it: at the start of a line, indented by two spaces or more, after a `$ ` prompt, after `npx ` or `pnpm `, or after `&& `. An answer that says `os rollback` was removed still passes.

Every answer that passed before still passes. The ten cases have new case hashes, so `skill-evals --regrade` sets them apart from a round recorded before this change: compare them across rounds only after a re-run.
