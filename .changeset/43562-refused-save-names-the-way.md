---
'@objectstack/metadata-protocol': patch
'@objectstack/plugin-security': patch
---

fix(metadata-protocol, plugin-security): a refused save of an installed app's item names the way that works

Saving an installed app's item in place is refused. For several types the refusal said "Edit the source artifact and redeploy", or only that the item is sealed, and an administrator of an installed app can act on neither. The refusal now names the way that is accepted:

- `position`: its adjustment in Setup, `PUT /api/v1/security/positions/:name/adjustment`.
- `permission`: its adjustment in Setup, `PUT /api/v1/security/permission-sets/:name/adjustment`, beside the clone it named before.
- `object`: an `object_extension` in the app's paired `.custom` package, now also when the save names no package.
- `picklist`: a `picklist_extension` in the same package, also when the refused body declares `overrides`.
- `page`, `app`, `dataset`, `doc`, `book`, `mapping` and `form`: a declared override in the same package.

Each sentence also says that a platform or kernel item takes none of these.

An item a kernel package ships has no paired package, so the save of its page (or another item a declared override replaces, a flow and an action included) is no longer told to declare an override from one: the refusal says that kernel objects are not customizable in this version, and to save one's own under a new name.

`@objectstack/plugin-security`: the lock on a packaged permission set names the adjustment in Setup before the "Save as new" copy, in `message` and in `userMessage` in all 11 languages, and so does the refusal of a set whose origin cannot be read. Each says that a platform set takes no adjustment, or offers it for an app's set only.

The codes, the statuses, `lockSource` and which writes are refused are unchanged.

Clause-②: no
Metadata-protocol: none
