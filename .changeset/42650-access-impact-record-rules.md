---
'@objectstack/spec': minor
'@objectstack/core': minor
'@object-ui/app-shell': patch
---

fix(core): the access-impact preview says where a change of row-level rules changes the records people see

Permission sets add grants up, but a row-level rule narrows what the grants opened, and an object no rule reaches is not narrowed. So a set added to a position could cut the records its members already saw, with no word of it before the save. `POST /api/v1/security/access-impact` now answers it: a person who read an object with no row-level rule and comes under one carries `lost.recordRules` (the object and the sets whose rules apply) and counts as changed, and the notice `record_rule_limits_records` names the object and how many people it reaches. Taking off the set that carried the only rule answers the reverse, `gained.recordRules` and `record_rule_lifted`. Once a rule applies, rules are alternatives: one more beside it is a gain, and one that goes away while others stay (or gives way to the object's own `defaultRowScope`, or replaces it) is a loss, named by the notice `record_rules_changed`. Rules are not evaluated, so no record count is given, and how rules are enforced is unchanged. A client that parses this answer strictly with an older `@objectstack/spec` refuses one that carries `recordRules` or a new notice code, so it needs the matching version.

In Setup, the confirm dialog that shows who a change really affects now says it before saving: the person's line reads "may see fewer records of Task", and a highlighted notice names the permission set, the object and how many people it reaches. The reverse is said when the set comes off, and a rule that replaces another reads "may see different records".

Clause-②: yes (widening)
Metadata-protocol: added
