---
'@objectstack/plugin-security': patch
'@objectstack/spec': patch
---

fix(plugin-security)!: a delegated scope covers units only where its name is one unit of the organization

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no key, value or accepted shape of a permission set changes, and which units an organization has is its own data, so there is nothing for the ledger to convert -->

**BREAKING** for a delegated administrator whose `adminScope.businessUnit` is a name that two or more business units of the same organization have. Such a scope approves nothing until the names differ. Inactive units count.

- Unless another of its scopes allows the write, its holder is refused `403 DELEGATION_SCOPE_VIOLATION` on position assignments and direct permission-set grants. The scope covers no unit and no user in `GET /api/v1/security/my-delegable-scope`, in the business units it lets its holder read, and in access explanations.
- Such a scope contains no other scope: a permission set that carries an `adminScope` is granted only where a held scope that covers a unit strictly contains the carried one, and is refused `403` otherwise. `GET /api/v1/security/my-delegable-scope` lists no position for a scope that covers no unit.
- A scope whose name is one unit of the organization works as before. Units of the same name in other organizations do not matter.
- The refusal of a scope that covers no unit says that its business unit does not resolve to exactly one business unit of the active organization, so an administrator can see what to repair.

What to do: in each organization, look for business units that share a name and are named by an `adminScope`. Give each unit its own name, then write the name of the unit the delegate administers in `adminScope.businessUnit`.

The schema description of `adminScope.businessUnit` states the rule. What the schema accepts is unchanged.
