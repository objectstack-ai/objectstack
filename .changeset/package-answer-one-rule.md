---
'@objectstack/spec': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
'@objectstack/cli': patch
---

fix(spec,rest,runtime)!: a package answer carries no credential, and each item inside it as that item's own door serves it

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is the content of a served package, and a served answer has no stored form to convert -->

**BREAKING** narrowing of every answer that carries an installed package: `GET /packages`, `GET /packages/:id`, the package that `POST /packages`, `PATCH /packages/:id` and its `enable` and `disable` answer, `GET /packages/export`, `GET /packages/:id/export`, `GET /meta/package` and the reads below it, and the MCP tools `list_metadata_items` and `get_metadata_item` for the type `package`. No switch restores the old answer.

- **No credential, for any caller.** Each item in a package's manifest is served without the values its own type withholds. A value no schema describes is withheld whole: a manifest or record key that is not declared, the `config` of a datasource whose driver ships no contract here, and the `settings` an install was given. Seed records are left out too, and the seed keeps its object, key and mode; only an export carries them, to a caller the type `seed` is served to. Read an app's rows through the data API.
- **An item as its own door serves it.** A package holds an item for the caller as that type's own door serves its stored version to them: an item they may not open is left out, and a skill comes without its `instructions` to a caller who holds neither `manage_metadata` nor `studio.access`. An export follows the same rule, so export a package you mean to reinstall as a caller who holds `manage_metadata` beside `studio.access` or `setup.access`: only a caller who may save metadata gets each app with its whole menu, and any other caller's export carries an app with the menu that caller is served, without marking the entries it lacks. An export counts the items it leaves out for its caller in `leftOut`, by type, under the new reason `not_readable`, and never names them.
- **One audience.** `GET /meta/package`, the reads below it and the two MCP tools ask what `GET /packages` asks: `studio.access` or `setup.access`. Any other caller is refused `403 PERMISSION_DENIED`.
- **Saving an answer back keeps what it left out.** `POST /packages` with `overwrite` and `POST /packages/publish` keep the stored value wherever the manifest sent for the SAME id and version carries that place as it was served. Each item follows its own type's save: a value is given back only where the next read withholds it again, so a flow node that changed its kind or a datasource that names another driver does not get it, and a connector's undeclared `auth` keys are dropped. Nothing is completed inside a part this caller's own answer did not carry: what they send there is stored as sent. A list entry with no `id`, `name`, `key` or `object` of its own, or one it shares with another entry, keeps its withheld values only while it is sent exactly as it was served; of entries served alike but stored differently, none is given a value once their number changes. To remove a withheld value, publish a new version without it, or send the place with a new value.

New in `@objectstack/spec/kernel`: `restoreWithheldPackageValues`, `PACKAGE_MANIFEST_SERVED_KEYS` and `PACKAGE_RECORD_SERVED_KEYS`. New in `@objectstack/rest`: `createPackageAnswer`, `manifestKeepingWithheld` and the type `PackageAnswerForm`. A host that serves packages from a door of its own passes them through `createPackageAnswer`.
