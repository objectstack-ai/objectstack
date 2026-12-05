---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cloud-connection': minor
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(spec, metadata-protocol, objectql, runtime, cloud-connection): a customer adds values to an installed package's picklist as a stored `picklist_extension` item of the customization pair

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

Who sees it: an administrator of an installed app (for example a CRM) who needs one more value in the vendor's shared option list, such as a new lead source. Until now nothing they could reach stored it: the list belongs to the vendor's package, and the `.custom` pair had no door for `picklistExtensions`.

**BREAKING** for the same pull request's `PATCH /api/v1/packages/<id>` door only (see `.changeset/39576-patch-packages-unread-body-key.md`): this half adds a type and refuses nothing an author already writes.

- New metadata type `picklist_extension`, the twin of `object_extension`: values a package adds to a picklist another package owns, stored as an item of the writing package under the list's name (one item per package per list). The body is `PicklistExtensionSchema` unchanged (`extend`, `options`). It is saved as a draft, published, versioned, rolled back and deleted through `/api/v1/meta/picklist_extension/<list>?package=<pair>` like any item, and classified `excluded` in the override table (a list is extended, never replaced). The type takes no `package` selector on history or rollback, so while two packages each hold a row of a list's name a rollback of it is refused with `409 RESOURCE_CONFLICT`, naming both; re-publish the wanted values instead.
- Every value such an item adds must end in `__c` (the suffix reserved for a customer's extension fields). A value without it is refused at the save, publish and restore doors with `VALIDATION_ERROR` / 400 located at `options.<i>.value`; the option `label` stays free text. The reason: a vendor version that later ships the same value is refused at upgrade while a customer's extension holds it, so with the suffix the vendor's next version may ship `trade_show` beside the customer's `trade_show__c`. The rule is asked of these items only: a list's own values and a code package's `picklistExtensions` are not judged for it.
- The doors also refuse, with `VALIDATION_ERROR` / 400: a write naming no package, a row filed under a name other than its `extend`, a list the package cannot reach (not its own and not declared by a package in its `dependencies`), a list name two installed packages each hold (the registry's own sentence: an extension's target is resolved environment-wide, so such an item could never be served), and a value the list or another package's extension already carries.
- A published item is served at once on every field bound to the list, re-registered at boot, replaced on re-publish (a value dropped from the item leaves the list), and withdrawn when the item is deleted or the package uninstalled.
- `GET /api/v1/packages/<pair>/export` carries the items as `picklistExtensions`, and `POST /api/v1/marketplace/install-local` of such a pair writes each entry back as a `picklist_extension` item (before, it refused the key).
- `SchemaRegistry` (`@objectstack/objectql`) gains `storedPicklistExtension(request)`, one door for a stored row's `replace`, `refusal`, `withdraw` and `extenders` requests of its package's contribution to a list.
- Studio lists the type in its left menu under 数据 Data, in the 高级 fold, last in the group, and the pending-changes summary reads a count of these items as "N picklist extensions" in every console language instead of the raw type name. No editor or 「添加选项」 control ships in this change.

Migration: none for this half. `picklist_extension` is a new type, so nothing an author already writes is refused by it; the `__c` rule applies only to items of the new type. The narrowing this pull request declares is the `PATCH /api/v1/packages/<id>` body-key refusal, described with its migration in `.changeset/39576-patch-packages-unread-body-key.md` and registered there.

<!-- adr-0087: registered package-patch-unread-body-key-refused -->
