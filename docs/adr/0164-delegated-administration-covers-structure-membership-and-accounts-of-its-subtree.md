# ADR-0164: Delegated administration covers the structure, membership and accounts of its subtree — a subsidiary administers its own business units, people and logins, while position and permission-set definitions stay with the group

**Status**: Proposed (2026-12-08) — written for the maintainer's decisions of 2026-12-08 in the project thread 「设计子公司自管人员与权限」, quoted verbatim under [Decided by](#decided-by). `docs/adr/**` is Tier H (Prime Directive #14): this record lands by the maintainer's merge or enqueue, or by an authorised approval. **This record declares; no code changes with it.** Each new `AdminScope` key lands in the same PR as the code that enforces it (ADR-0049); the PR list is under [Phasing](#phasing).

- **Date**: 2026-12-08
- **Amends**: [ADR-0090](./0090-permission-model-v2-concept-convergence.md) D12 (what a delegate administers, and where its boundary is read from); [ADR-0133](./0133-org-management-open-basics.md) D1 ("every add flows through an invitation"); [ADR-0068](./0068-unified-user-context-and-built-in-identity-roles.md) D4 as applied to the account doors (create, ban, unban, unlock, set password are platform-operator actions only).
- **Leaves unchanged**: [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D3 (position and permission-set definitions are environment definitions, written through the metadata door by a `manage_metadata` holder); [ADR-0105](./0105-group-tenancy-posture-and-first-class-org-scope.md) D6 (no permission inheritance along the organization axis) and D12 (multi-organization activation is an entitlement); the ADR-0090 D12 allowlist and strict containment; the `everyone` / `guest` anchors.
- **Inputs**: code read on `objectstack-ai/objectstack` `main` at `f20e5c9e`. Positions are under [As built](#as-built-read-at-f20e5c9e).
- **Related cards**: [#40367](https://github.com/objectstack-ai/objectstack/issues/40367) (a `parent_business_unit_id` cycle is accepted on write), [#40368](https://github.com/objectstack-ai/objectstack/issues/40368) (deleting a unit nulls the anchors of its assignments and pending invitations).

---

## Decided by

The maintainer, 2026-12-08. Verbatim, untranslated:

| Question | Ruling |
|:--|:--|
| Position and permission-set definitions | 「单库多租户我可以禁止他们创建。但是你要支持我绑定到人员」; 「不需要维护角色, 只需要维护角色成员, 而且只可以维护自己公司的人员.」 |
| Accounts | 「子公司可以直接创建用户, 也支持停用,也可以重置密码等操作」 |
| Pending invitees | 「如果是邀请的用户, 如果用户还没接受邀请, 不可以改人间密码」 |
| Business units | 「1 BU可以删除.」, then 「BU下有成员, 也不可以删除」 and 「对, bu只要被用到了, 就不可以删除.」 |
| Pulling people in | 「2 可以拉人」 — only an organization member who belongs to no business unit; a person who already belongs to another company is not pulled |
| Boundary read from the assignment | 「可以,我懂了」, accepting the proposal that a delegate's subtree root is the business unit on the assignment that grants the scope ([D2](#d2--the-boundary-is-read-from-the-assignment)) |
| Where the delegate works | 「委派管理员是否进入 Setup: 不用进入吧.」, then 「对, 委托管理员就应该是一个单独的app插件包, 不应该进入setup」 |

Where this record and the rulings differ in words, the rulings win and this record is corrected.

## Context

A group with many subsidiaries cannot run every subsidiary's people and logins from the centre. ADR-0090 D12 made administration a scoped capability, but scoped only the assignment tables: a delegate today places invitees (ADR-0105 D8) and creates or removes `sys_user_position` / `sys_user_permission_set` rows inside its subtree, handing out allowlisted sets. Everything else a subsidiary administrator needs sits behind the platform administrator:

- **Structure.** `sys_business_unit` writes are not delegated; the gate admits a delegate's read of its own subtree only (`delegatedUnitReadScope`).
- **Membership.** `sys_business_unit_member` is outside the gate entirely, yet the gate reads it (`businessUnitsOfUser`) to decide whether a target user lies inside the delegate's subtree. Whoever can write that table moves the delegation boundary.
- **Accounts.** Create, ban, unban, unlock and set-password are platform-operator doors (`plugin-auth` `admin-user-endpoints.ts`, `admin-ban-endpoints.ts`).
- **Boundary.** `AdminScope.businessUnit` names the subtree root inside the permission-set definition. In a single-organization deployment, which is the only shape a hosted tenant database may take (cloud ADR-0114), every subsidiary therefore needs its own permission set, authored by the platform administrator. Fifty subsidiaries, fifty near-identical sets, and no subsidiary can start administering itself until the centre has authored one.

The hosted shape matters: since a hosted tenant database holds exactly one organization (cloud ADR-0114), a subsidiary in the hosted product is a business-unit subtree, never an organization. The decisions below therefore work inside one organization and do not depend on the `group` posture.

## Decision

"The company" below is the business-unit subtree a delegate's `adminScope` covers. "Delegate" is a holder of a permission set that carries an `adminScope`. The three kinds of administrator of ADR-0090 D12 (tenant, organization, delegated) are unchanged; this record widens only what the third kind administers.

### D1 — Three new `AdminScope` rights, each default `false`

| Key | Admits | Objects and doors |
|:--|:--|:--|
| `manageBusinessUnits` | create, update and delete business units inside the subtree, under [D4](#d4--structure-rules) | `sys_business_unit` |
| `manageMembers` | add and remove business-unit memberships inside the subtree, and pull in unplaced organization members, under [D5](#d5--membership-rules) | `sys_business_unit_member` |
| `manageUsers` | create a user placed in the company; ban, unban, unlock and set the password of a user wholly inside the company; remove a user from the company — under [D6](#d6--account-rules) | the create, ban, unban, unlock and set-password doors, and a new remove-from-company action |

Strict containment extends to the new keys: granting a set whose `adminScope` carries any of them requires holding a scope that carries each of them over a strictly containing subtree.

### D2 — The boundary is read from the assignment

An `adminScope` may anchor its root on the assignment instead of naming a unit: the root is the `business_unit_id` of the `sys_user_position` row that grants the set. The group then defines one "company administrator" position; assigning it to a person at a company's root unit makes that person the company's delegate. This implements the delegated-administration use of the assignment anchor that the ADR-0090 Addendum of 2026-07-09 reserved and that no resolver reads today. A scope that names `businessUnit` keeps its current meaning. An assignment-anchored scope reached through a direct `sys_user_permission_set` grant, or through an assignment with no `business_unit_id`, anchors no subtree and admits nothing (fail closed).

Who may make such an assignment is unchanged: a tenant administrator, an organization administrator inside the ADR-0090 D12 boundary (which excludes every set carrying an `adminScope`), or a delegate whose own scope strictly contains the one granted, and only at a unit inside its own subtree.

### D3 — The delegated-administration gate governs `sys_business_unit_member`

`sys_business_unit_member` joins the objects the gate governs, closing the boundary-moving gap in [Context](#context): a write is admitted only from a tenant administrator, from an organization administrator for its own organization, or from a delegate under [D5](#d5--membership-rules). A delegate reads the membership rows of its subtree.

### D4 — Structure rules

1. A new or moved unit's parent lies inside the subtree. A delegate never edits, moves or deletes the root of its own subtree.
2. No write closes a `parent_business_unit_id` cycle — for every writer, not only delegates (#40367).
3. **A unit that anything references is not deleted.** The delete is refused, naming each kind of reference, when the unit has any of: a member; a child unit; a `sys_user_position` row anchored on it; a pending invitation placing its invitee in it; a reference from a sharing rule or an approval; a business record whose owning-unit stamp (ADR-0117) names it. Counts are given where they are cheap (members, assignments, invitations); record stamps are checked for existence only. Nothing cascades and nothing is re-parented: the person who wants the unit gone moves its people and withdraws its references first. This applies to every writer, which also closes #40368 on the delete path.

### D5 — Membership rules

1. Inside the subtree a delegate moves people between units.
2. A delegate pulls in an organization member who belongs to **no** business unit. A person who belongs to a unit outside the subtree is refused: concurrent appointments and transfers between companies are not in scope and stay with an administrator whose scope covers both companies (an organization administrator, a tenant administrator, or a delegate above both).
3. A person outside the organization comes in through an invitation (ADR-0105 D8) or through the create door of [D6](#d6--account-rules).

### D6 — Account rules

1. **Create is atomic.** One operation creates the account, adds an ordinary (`member`-grade) organization membership, places the person in a unit inside the subtree and assigns allowlisted positions. Either all of it commits or none of it does, so a delegate-created user belongs wholly to the company from the first moment. Bulk import applies the same operation per row; a row that fails leaves nothing behind.
2. **Ban, unban, unlock and set-password require a target wholly inside the company**, meaning all three:
   - every business-unit membership the target holds lies inside the subtree;
   - the target is not an owner or admin of any organization, is not a platform administrator, and, if the target is a delegate, its scope is strictly contained in the actor's;
   - every position and permission set the target holds is inside the actor's allowlist.
   The third condition is load-bearing: a password reset is an account takeover, so without it a subsidiary administrator could reset a group executive's password and act as them.
3. **A pending invitee is not an account to administer.** While an invitation is unaccepted, the person's password is not set and the person is not banned, unbanned or unlocked through this door; the delegate re-sends or revokes the invitation instead.
4. **Remove from company** withdraws the target's memberships and assignments inside the subtree. It is the only action a delegate takes on a person who also belongs elsewhere; such a person's account is never banned by the delegate.
5. Where the environment's accounts come from an identity provider (a hosted environment signs people in through the control plane), the create and set-password actions are not offered; ban, unban and remove are.

### D7 — The delegate works in its own app, never in Setup

Delegated administration is served by a separate App plugin package — business-unit tree, members, users (create, import, ban, password), position and permission-set assignment — visible only to a holder of an `adminScope`. `setup.access` is unchanged and is not granted to delegates. Pickers offer only the positions and sets the delegate may hand out (`/security/my-delegable-scope`, which gains the three rights of D1). The app consumes the server doors; every rule above is enforced on the server (ADR-0124), and the app hides what the server would refuse. Whether the package ships open or commercial is not decided by this record; the server rights of D1–D6 ship in open `plugin-security` and `plugin-auth`, where the gate already lives.

### D8 — Audit

Every admitted write records the scope that authorised it, using the existing `granted_by` / `delegated_from` fields where the row has them and the admin audit row otherwise. Account actions (create, ban, unban, unlock, set password, remove from company) always write the admin audit row, naming the actor and the authorising scope.

## As built (read at `f20e5c9e`)

- `packages/plugins/plugin-security/src/delegated-admin-gate.ts#businessUnitsOfUser` reads `sys_business_unit_member` ∪ the primary-unit projection to place a target user; the table is not among the gate's governed objects.
- `packages/plugins/plugin-security/src/delegated-admin-gate.ts#delegatedUnitReadScope` admits a delegate's read of its subtree's units; no write to `sys_business_unit` is admitted to a delegate.
- `packages/plugins/plugin-security/src/delegated-admin-gate.ts#resolveSubtree` resolves `AdminScope.businessUnit` by unit name.
- `packages/spec/src/security/permission.zod.ts#AdminScopeSchema` carries `businessUnit`, `includeSubtree`, `manageAssignments` and `assignablePermissionSets`.
- `sys_user_position.business_unit_id` is checked on write by the gate (an assignment must target the subtree); no authorization or scope resolver reads it.
- `packages/plugins/plugin-auth/src/admin-user-endpoints.ts` and `admin-ban-endpoints.ts` gate the account doors on the platform-administrator standing.
- ADR-0133 D1: "Every add flows through an invitation. There is no bespoke user-CRUD path into membership."

## Phasing

One PR per item; each spec key lands with its enforcement.

1. `sys_business_unit_member` governed, `manageMembers`, the pull-in rule, delegate read of subtree memberships (D3, D5).
2. `manageBusinessUnits`, parent-inside-subtree, root protection, cycle refusal (D4.1, D4.2).
3. Delete refusal on any reference (D4.3).
4. `/security/my-delegable-scope` reports the three rights (D7).
5. Assignment-anchored scope (D2).
6. Delegated atomic create (D6.1, D6.5).
7. Delegated ban, unban, unlock, set password with the wholly-inside test and the pending-invitee refusal (D6.2, D6.3).
8. Remove from company (D6.4).
9. Delegated bulk import, atomic per row (D6.1).
10. The delegated-administration App plugin package (D7).
11. Documentation, the platform checklist and a two-subsidiary dogfood.

## Out of scope

- Concurrent appointments and transfers between companies (D5.2).
- Company-owned position or permission-set catalogs, and any authoring of definitions by a delegate (ADR-0131 D3 unchanged).
- Tree-scoped grants across organizations (cloud ADR-0110, Proposed) — this record works inside one organization.

## Consequences

**Positive.** A subsidiary admits, places, moves and offboards its own people and administers their logins without the centre; the centre defines one company-administrator position instead of a set per subsidiary; the boundary-moving gap on `sys_business_unit_member` closes; the unit-delete and cycle defects close for every writer.

**Costs.** The wholly-inside test reads several sources per account action (memberships, membership grades, platform standing, held sets, pending invitations) and must fail closed when any read fails. Refusing every referenced delete makes unit deletion a deliberate, multi-step act. Assignment anchoring adds a read of `sys_user_position.business_unit_id` to scope resolution and to the gate's cache invalidation set.
