---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/plugin-security': minor
'@objectstack/plugin-sharing': patch
'@objectstack/service-automation': patch
'@objectstack/runtime': patch
---

feat(security)!: a record depth is read post by post, and a unit depth applies in the post's own unit

Clause-②: yes (narrowing)
Metadata-protocol: semantic

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is added, removed or re-shaped: every permission set and assignment still parses and no stored row is converted. What moves is the meaning of `readScope` and `writeScope`: which posts a declared depth counts at and which units it applies in. Whether a post gets its unit or a write grant is the deployment's choice, made by hand; `os migrate record-depth` lists the people it concerns -->

**BREAKING** the meaning of `readScope` and `writeScope` changes: both are read post by post. What a `writeScope` reaches narrows: it counts where the post's own permission sets, a direct grant or the `everyone` baseline grant a write on the object, and nowhere else.

**The rule.** A post is one position held in one business unit, or held without one: an assignment (`sys_user_position`) with its `business_unit_id`. A person's direct permission set grants, the `everyone` baseline and each organization membership role are posts without a unit; a permission set no assignment or grant explains (one a caller names) counts as one too.

**An assignment that has ended brings no depth.** A flow run that waits keeps the permission sets it started with, and the posts they are held through are read again, once, each time it goes on, whether or not the run was stored with them. A set whose assignment has ended is then held through no post: it brings no depth, of any width, and adds no write grant to another post. The run's permission bits are not read again. One stored form is not covered: a run stored with the names of its sets and no addresses for them. It does not say which sets the person's grants brought, so a set those grants do not explain counts as one a caller named, a post without a unit, also after its assignment ended.

- Each post brings the widest `readScope` / `writeScope` its own permission sets declare on the object. What the posts bring adds up.
- A `unit` / `unit_and_below` depth applies in the post's unit, and for a post without a unit in every unit the person belongs to. It reaches the people of the unit: someone who belongs to two units brings the records they own to both managers.
- `own_and_reports` follows the manager chain and stands beside the unit depth of another post.
- A post's write depth counts when the post's sets, together with the person's direct grants and the `everyone` baseline, grant a write on the object. Another position's post and a membership role do not add their write grant. The depth stays the post's: an edit grant given directly to one user makes the depth of their position count in that position's unit, and a depth of the direct grant itself is one held without a unit.
- A read depth has no such condition: a set that declares a `readScope` and grants no read still brings it, and the read grant may come from any post.
- What does not change: `org` depth, View All and Modify All stay organization-wide and ignore the unit, and permission bits combine across every post.

**Who changes.** People with posts in more than one unit, or one post with a unit beside one without; people whose `own_and_reports` depth sits beside another post's unit depth; people who hold a write depth in one post and the write grant only in another position or a membership role.

**Before upgrading**, run `os migrate record-depth`: it lists everyone whose reach changes, what they gain and lose, and what to do about it. The ways to give a position's depth where it is needed are: set the unit on the assignment, anchor it at a common parent unit, or assign the same position in the other unit too. The version before the upgrade refuses the same position in a second unit, so to prepare there, use a second position.

**Unaffected**: a deployment where no assignment names a unit and nobody holds the sets that name one object through more than one post, counting the direct grants, the `everyone` baseline and a membership role as posts. Nothing changes there.

The hierarchy depths are resolved by the `hierarchy-scope-resolver` service. The platform hands it the legs of a depth in the same single call. A resolver that does not declare that it applies them is asked all the same, and the server log says so once per boot, naming what to install; which write depths count holds with every resolver, and so does which assignments have ended: the platform reads both before it asks.

Published surface, all optional or additive:

- `@objectstack/spec`: `HierarchyScopeContext.depthLegs`, `IHierarchyScopeResolver.appliesDepthLegs`, `ISecurityService.resolveWriteDepth`, the types `RecordDepth` and `HierarchyDepthLeg`, and `posts` on each `ExecutionContext.permissionSetAddresses` entry: the (position, unit) pairs the set is held through.
- `@objectstack/core`: `resolveUserAuthzGrants` fills those `posts`.

**If you wrote your own `hierarchy-scope-resolver`**: it keeps working unchanged. To apply the rule, answer the union of the `depthLegs` as `HierarchyScopeContext.depthLegs` describes (the `own_and_reports` leg names no unit), make them part of any cache key, and set `appliesDepthLegs: true`.

The access explanation names each leg of a depth and the units it applies in where the registered resolver applies the legs, and otherwise says what applies instead: the scope as a whole, or the person's own records where no resolver is registered. A flow started from a request carries the posts the caller's permission sets are held through, and the help text of the assignment's Business Unit field and the permissions guides state the rule.
