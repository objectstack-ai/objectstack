---
'@objectstack/plugin-security': patch
'@objectstack/spec': patch
---

feat(security)!: a delegated administrator gives nothing in a business unit that is switched off

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — the published skills teach the `adminScope` keys and not which units of the subtree count; `content/docs/permissions/delegated-administration.mdx` carries the rule

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or export is removed or re-shaped, and no stored row is converted: every `adminScope` parses and names its unit as before. What narrows is which units of the subtree a scope gives in; whether a unit is on is the deployment's own data, set by hand on the unit -->

**BREAKING** a delegated scope (`adminScope`) does not reach into a business unit whose **Active** is off, nor through it to the units below. Sharing rules, queues and approval steps read a unit that is off in the same way. Positions and permission sets people already hold there stay as they are.

**Where a delegate gives nothing,** in a unit that is off or that lies in the subtree only below one:

- a position assignment anchored there, a position or a permission set for a person who belongs to no unit that counts, a move of either to there, and an invitation that places there: `403 DELEGATION_SCOPE_VIOLATION`;
- the explanation of such a person's access by a delegated scope;
- the units and positions `GET /api/v1/security/my-delegable-scope` lists. A scope whose own unit is off is listed with no unit, and its refusals name that unit and say it is switched off;
- a permission set that carries an `adminScope`, through a scope whose own unit is off;
- a position of their own a holder delegates: a holding in a unit that is off, or a membership of one, gives no range.

A person whose unit memberships cannot be read is given nothing either.

**What stays:**

- the API still lets a delegate remove the assignments and direct grants in such a unit, and move them out to a unit and a person that count. A move gives, so a scope whose own unit is off removes and does not move, and an edit that leaves the row with a person who belongs to no unit that counts is refused;
- the console's members tab offers a delegate Remove and Move only in the units `my-delegable-scope` lists, so in such a unit it offers neither, and none at all while no held scope's own unit is on. Remove there through the API, or let an administrator do it;
- a delegate still reads every unit of the subtree;
- a scope that names a unit which is itself on gives in it, also when a unit above it is off;
- the scope's unit name must still belong to exactly one unit of the organization, switched-off units included;
- tenant and organization administrators assign in every unit.

**If a delegate has to give in a unit again,** switch the unit on, or let an administrator above the scope assign there.
