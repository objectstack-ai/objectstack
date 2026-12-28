---
'@objectstack/skills': patch
'@objectstack/spec': patch
'@objectstack/setup': patch
---

docs(skills): the data and platform skills no longer ask for a paid package or a `requires` token for the record depths

Clause-②: no
Metadata-protocol: none

`unit`, `unit_and_below` and `own_and_reports` are applied by record sharing in every edition, so a stack declares nothing to use them.

- `objectstack-data`, § Access depth in `SKILL.md` and `rules/security.md`: the paid package, the `requires: ['hierarchy-security']` line and the `defineStack` error are gone. What holds where no resolver is registered stays: the depths fail closed to `own`, and publishing a set that uses one is refused.
- `objectstack-platform`, `SKILL.md` and `references/bootstrap.md`: `hierarchy-security` stands in the provider table as a token that mounts nothing, because `sharing` applies the depths, and leaves the list of tokens with no provider in this repository.
- `objectstack-project`, the platform catalog: the row of `hierarchy-security` names the three depths, and the lead-in says that a token marked "never" mounts nothing.
- The Setup manual, "Going live": the community edition allows one company in an organization, named as a difference between the editions.
- `objectstack-data`, `references/examples-objects.md`: the company of a record is read by no permission but the depth `company`. The sentence said that nothing else reads it at all, which `unique: 'company'` does.
- The eval case about a manager's depth no longer expects the token.
