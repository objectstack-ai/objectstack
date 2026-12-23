---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
'@objectstack/runtime': patch
---

feat(security): a post's record depth applies in the unit the post is anchored to, and a post without a unit applies in the person's own units

Clause-②: yes (widening)
Metadata-protocol: none

A person's posts are their position assignments (`sys_user_position`). The `unit` / `unit_and_below` depth (`readScope`, `writeScope`) a post brings applies in the business unit that assignment names. A post without a unit, a permission set granted directly, the `everyone` baseline and a membership role apply in the person's own business units, the ones they are a member of. `org` depth, View All and Modify All stay organization-wide, `own_and_reports` follows the person, and permission bits combine across every set as they always have. For a person whose depths all come from one unit, nothing changes.

The hierarchy depths are resolved by the `hierarchy-scope-resolver` service. The platform now hands it the units each depth applies in, in the same single call. The rule takes effect with a resolver that applies them; the server log says once per boot, naming what to install, when the registered one does not declare that it does. Nothing else about such a deployment changes.

Published surface, all optional or additive:

- `@objectstack/spec`: `HierarchyScopeContext.depthLegs`, `IHierarchyScopeResolver.appliesDepthLegs`, `ISecurityService.resolveWriteDepth`, the types `RecordDepth` and `HierarchyDepthLeg`, and `units` on each `ExecutionContext.permissionSetAddresses` entry: the units the set is held at.
- `@objectstack/core`: `resolveUserAuthzGrants` fills those `units`.

**If you wrote your own `hierarchy-scope-resolver`**: it keeps working unchanged. To apply the rule, answer the union of the `depthLegs` as `HierarchyScopeContext.depthLegs` describes, make them part of any cache key, and set `appliesDepthLegs: true`.

The access explanation names the units each depth applies in, a flow started from a request carries where the caller's permission sets are held, and the help text of the assignment's Business Unit field and the permissions guides state the rule.
