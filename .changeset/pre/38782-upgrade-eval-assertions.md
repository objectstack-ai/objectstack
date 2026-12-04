---
'@objectstack/skills': patch
---

docs(skills): three `objectstack-upgrade` evals no longer fail an answer for quoting what it warns against, or for explaining a step in its own words

Clause-②: no
Metadata-protocol: none

`skills/objectstack-upgrade/evals/protocol-major-upgrade.json`, `assertions` of evals 2, 3 and 4. Each graded a right answer as a fail:

- Eval 2 (the `conditionalRequired` rename): `must_not_contain` forbade `?? `, which an answer writes when it warns against a `??` fallback by showing one, and `must_contain` demanded the literal `conversionId` from an answer that says in its own words that the chain records which conversion made the edit. Both are dropped. `os migrate meta`, `requiredWhen` and `tsc --noEmit` are still required, so an answer that hand-writes the rename without running the chain still fails.
- Eval 3 (the dropped connector `transform`): `must_not_contain` forbade `transform: { type: 'javascript'`, which an answer writes when it restates the site in its question to the owner. It is dropped. `AWAITING DECISION` and `owner` are still required, so an answer that decides alone still fails.
- Eval 4 (green `validate`, stored rows): `applyConversionsToStoredItem` moves from `must_contain` into a `must_contain_any` group with `at read` and `18.3`, so an answer that explains the stored-row read path without naming the function passes. `applied`, `replayedNothing`, `--stored`, `--yes` and the forbidden `UPDATE sys_metadata` are unchanged.

Every answer that passed before still passes. The three cases have new case hashes, so `skill-evals --regrade` sets them apart from a round recorded before this change: compare them across rounds only after a re-run. Prompts, expected answers and evals 1 and 5 are unchanged.
