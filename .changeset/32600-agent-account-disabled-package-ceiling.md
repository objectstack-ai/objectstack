---
'@objectstack/plugin-security': patch
---

fix(plugin-security)!: an AI service account is refused a disabled package's set or position above the agent ceiling

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the grant door's answer to moving a disabled package's ceiling-breaching set or position onto an AI service account, a write with no rewritten form -->

**BREAKING** accept-set narrowing of the `sys_user_permission_set` and `sys_user_position` write doors, for an AI service account holder only. No switch restores the old behaviour.

The refusal that keeps a set above the agent ceiling off an AI service account (ADR-0151 D3) now judges a disabled package's sets and positions on their definitions, wherever the security catalog keeps them. The catalog serves none of a disabled package's items, so the refusal used to read such a set as absent. These writes, admitted before, are now refused with `400 VALIDATION_FAILED`, `invalid_value` at `permission_set` or `position`, naming the set and what in it breaches. Every definition a disabled package keeps under the name is judged, so where it keeps more than one, a breach in any of them refuses (the enabled package's answer reads only the one the catalog serves):

- an update that moves a person's grant of a disabled package's set above the ceiling onto an AI service account;
- an update that moves a person's assignment of a disabled package's position binding such a set onto an AI service account;
- an insert or update giving an AI service account a position that is served (an enabled package's or the environment's) but binds a disabled package's set above the ceiling;
- any other update of a grant or assignment an AI service account already holds whose set or position is as above;
- a grant naming a set two packages hold, where the disabled holder's set breaches the ceiling (the refusal already judged every served holder of such a name).

A disabled package's set grants nothing while the package is off, and the clamp at evaluation still holds once it is enabled again; what was missing is the loud answer at assignment. A person's grants, a set within the ceiling, a system write and a delete are judged as before. A breach in any definition the catalog's readers could give, a served holder's or a disabled one's, refuses the write even while one of them cannot be read whole; only where nothing read breaches does this refusal let the write proceed, said at `warn`.
