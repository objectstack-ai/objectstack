---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol): the destructive-change refusal names the authored forms that still edit a removed field, and a copied form's name follows its object

Clause-②: no
Metadata-protocol: none

The `409 DESTRUCTIVE_CHANGE` refusal of an `object` save now names an authored `form` item that still edits a field the save removes, as `{ type: 'form', name, where }` in the finding's `stillShownBy` and in its message. Before, it named only the old-shape form views (`view` items) and passed over every `form` item. A form the `form` listing projects from an old-shape `view` row is still named once, as that view.

A package copied under a namespace of its own (the unmanaged install's `targetNamespace`, and `duplicatePackage`) now gives each `form` item the copy name of its object as the prefix of its `OBJECT.KEY` name, as it already did for `view` items: `ticket.entry` of an object `ticket` copied as `acme_ticket` is written as `acme_ticket.entry`, and a form action's `target` naming it follows it. Before, a form of an object whose name carried no namespace prefix kept the source's name, which its own `object` no longer matched.

`FieldStillShownBySchema.type` (`@objectstack/spec/api`) now names `form` among the types it reports: `view` is a list view or a form in an old-shape view, `form` an authored form item. `DestructiveChangeIssueSchema.stillShownBy` names `form` among the `field_removed` item types, and `where` gives a `form` entry's path. Prose only; no shape changes.
