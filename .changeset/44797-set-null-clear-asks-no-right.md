---
'@objectstack/objectql': minor
'@objectstack/spec': minor
'@objectstack/plugin-security': minor
'@objectstack/plugin-sharing': minor
'@objectstack/plugin-audit': minor
---

feat(security): a delete empties a `set_null` link without asking the person for any right on the record that holds it

Clause-②: yes (narrowing)
Metadata-protocol: semantic — no key and no accepted value changes, but an unchanged `deleteBehavior: 'set_null'` now lets a delete through that it used to refuse.

**BREAKING: a behaviour change for every `set_null` link, the unwritten default of a `lookup` included.** Deleting a record empties the links that point at it. Until now that needed the deleting person's own rights on each record that held such a link, so a salesperson could not delete a sales order line once a purchase order line they cannot see named it: the delete answered 403. Now the delete needs only the right to delete the record itself.

**If a reference must stop the delete, declare it.** Write `deleteBehavior: 'restrict'` on the lookup: the delete is then refused for everyone while a record points at it (409 `DELETE_RESTRICTED`). An app that relied on the old 403 to protect a link needs this one line.

- **What is no longer asked** of the person for the emptied link: the object and field permissions on the holder, a capability it requires, record sharing, edit access to the parent document of a `controlled_by_parent` line, and the row scope of a policy's `using`. The delete passes for a link that holds several records (`multiple: true`) too.
- **What still refuses the delete:** a `required` link, a validation rule, an app hook, an approval that locks the record, an append-only or synced holder, a holder of another organization, and a declared `check` of a policy that applies to the person who deletes. For a rule that must hold whoever deletes, write a validation rule. A policy that declares no `check` no longer judges the clear by its `using`.
- **Only that field, only to empty.** The same person can neither empty the link by an edit nor point it elsewhere, a field that stands beside the link is written with that person's rights, and a write an app hook makes while the link empties is an ordinary write of that person.
- **A restore puts it back.** A restore from the recycle bin re-links every record on the same terms. A validation rule that reads a linked record is judged there with the rights of the person who restores: where they may not read what the rule names, the rule has no verdict and the restore is refused.
- **The audit says why.** The entry of the record that lost its link names the person and holds the link as it was, and its `metadata` now carries `event: 'record.reference_cleared'`.
- **`cascade` does not change:** it deletes whole records and keeps asking for the person's right to delete them.

<!-- adr-0087: registered set-null-clear-asks-no-right-on-the-holder -->
