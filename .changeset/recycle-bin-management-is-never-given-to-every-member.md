---
'@objectstack/spec': minor
'@object-ui/app-shell': patch
---

fix(spec)!: `manageRecycleBin` never sits in a permission set that every member or every visitor holds

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no published skill lists the grants an `isDefault` set may carry; `content/docs/permissions/permissions-matrix.mdx` states the rule and is updated here

<!-- adr-0087: registered default-permission-set-holds-no-recycle-bin-management -->

**BREAKING** The rule (ADR-0090 D5): a delete, purge or transfer class grant never sits on an audience anchor: the `everyone` position, which every member holds, and the `guest` position, which every visitor holds. `manageRecycleBin` is the purge grant (ADR-0148 D5), so it belongs to that class, beside `allowDelete` and `allowTransfer`. `describeHighPrivilegeBits`, `highPrivilegeBitOf`, `describeAnchorForbiddenBits` and `anchorForbiddenBitOf` judge it as `delete_transfer`.

What an administrator sees, the same as for a set that carries `allowDelete`:

- Accepting a package's `isDefault` set that carries `manageRecycleBin` for every member is refused with `403 PERMISSION_DENIED`.
- An accepted set that carries it is withheld as a whole: `everyone` does not name it, and the server log says so at `error`, naming the set, its package and the object the grant is on. The members keep the deployment's baseline and every other set they hold, and a person who also holds the same set by assignment or through another position keeps it that way.
- In Setup → Permission sets the set carries the high-privilege mark, and one that every member holds cannot be saved with the grant.

What an author sees: `os validate`, `os build` and `os lint` report an `isDefault` set that carries it as `security-anchor-high-privilege`, and publishing it answers `422 INVALID_METADATA`.

What to do: move `manageRecycleBin` out of the set every member holds and into a set assigned to the people who manage the recycle bin. FROM one set, `{ name: 'crm_member', isDefault: true, objects: { crm_account: { allowRead: true, manageRecycleBin: true } } }`, TO two:

- `{ name: 'crm_member', isDefault: true, objects: { crm_account: { allowRead: true } } }`
- `{ name: 'crm_recycle_bin', objects: { crm_account: { allowRead: true, manageRecycleBin: true } } }`, assigned directly or through a position.

The administrator of an installed app does not edit the app's own set: save an adjustment of it (`permission_extension`) that sets `manageRecycleBin: false` on the object, or revoke its acceptance on the page of the installed app.

The acceptance of a withheld set stays recorded. Once the grant is gone from the set, `everyone` carries it again from the next publish of a permission set or the next restart; saving an adjustment does not bring it back before then.

`allowRestoreOwnDeleted`, which restores the records a person deleted, is not affected: a set every member holds may carry it.
