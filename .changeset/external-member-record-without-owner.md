---
'@objectstack/core': minor
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/plugin-security': minor
'@objectstack/plugin-sharing': minor
---

feat(plugin-sharing)!: an external member reads a record without an owner only by a row rule

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — skills/objectstack-data/rules/security.md, skills/objectstack-data/rules/relationships.md, skills/objectstack-data/references/examples-objects.md

<!-- adr-0087: registered external-member-record-without-owner-needs-row-rule, private-object-without-owner-refused -->

**BREAKING**, two narrowings of one rule. Members of the organization keep exactly what they have.

**1. An external member (organization role `external`: portal customers, partners) reads and writes a record without an owner only by a row rule** in a permission set or position they hold. A record has no owner when its object has no `owner_id` column: `ownership: 'org'`, `'none'` or `'business_unit'`, `managedBy: 'synced'` or another managed value, or `systemFields: false`, with no `owner_id` field of its own. The rule holds on `private`, `public_read` and `public_read_write` alike, and on every door: lists, records by id, related lists, search, counts and sums, analytics, export, MCP and the access explanation, and for editing and deleting, one record or many. A `controlled_by_parent` detail follows its master. Platform objects (a name that starts with `sys_`, or `isSystem: true`) are outside the rule and as before.

What an administrator of a portal does on upgrade: for each such object the portal shows, add a row rule to the permission set the portal users hold.

```ts
objects: { crm_product: { allowRead: true } },
rowLevelSecurity: [
  // Every product. For some of them, write a condition: "status == 'published'".
  { name: 'portal_products', object: 'crm_product', operation: 'select', using: '1 == 1' },
],
```

A rule on `object: '*'` opens every object the external member's sets grant, those whose records have an owner included. On a `public_read_write` object the rule beside `allowEdit` also lets the external member edit the rows it opens, so leave `allowEdit` out of a read-only portal. View All, Modify All and the access depth `org` open every record of the object where a set the person holds declares them for that object or for `'*'`: View All and `readScope: 'org'` for reading only, Modify All for both, `writeScope: 'org'` for editing and deleting. The set the platform gives an external member by default declares none of them. A `bypassObjects` entry opens the object too.

Creating is unchanged. An external member who creates a record without an owner can neither read, edit nor delete it afterwards without a row rule, also where `created_by` names them, so a portal form on such an object needs a rule such as `using: 'created_by == current_user.id'`. The server names, in one warning at start, each object without an owner that an external member holds read on with no row rule.

**2. `sharingModel: 'private'` is refused on an object whose records have no owner**, as it is for `ownership: 'business_unit'`: a private object needs an owner the platform can read. `os validate`, `os build` and `os lint` report `security-private-no-readable-owner`, and a save to the live object or a publish answers `422 INVALID_METADATA`. A draft still saves. An object already stored or installed that way still loads, and the server names it in a warning at start. `security-owd-unset` no longer recommends `'private'` for such an object, and `security-synced-private-unreadable` now judges only a synced object that declares its own `owner_id`.

Fix: change `sharingModel: 'private'` to `'public_read'` or `'public_read_write'`, or change `ownership` to `'user'` to give each record an owner. A synced or other managed object that must stay private declares an `owner_id` field of its own (a lookup to `sys_user`).

`os migrate meta --from 18` lists both entries. New exports: `isUnownedBusinessObject` and `externalNeedsRowRule` from `@objectstack/core`, `privateObjectOwnerWayOut` from `@objectstack/spec/data`.
