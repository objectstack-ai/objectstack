---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: a field an object extension adds must point at an object that exists

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill says such a field publishes; `content/docs/data-modeling/object-extensions.mdx` carries the rule and is updated here)

**BREAKING** The metadata doors refuse an `object_extension` that adds a `lookup` or `master_detail` field whose `reference`, or a `summary` field whose `summaryOperations.object`, names an object the deployment does not hold, with an `object-reference-unknown` finding at the field. Before, it published, was served, and never held a record.

FROM `{ extend: 'crm_account', fields: { site__c: { type: 'lookup', reference: 'crm_sites' } } }` TO `{ extend: 'crm_account', fields: { site__c: { type: 'lookup', reference: 'crm_site' } } }`: name an object that exists, or publish that object first or in the same package publish.

Refused:

- with `422 INVALID_METADATA`: a live save, the publish of one draft and a rollback;
- a package publish, which names the extension in `failed[]` and publishes nothing.
- an install of a customization package, with `422`: every item is checked first, so nothing of the file is written. A file exported from a system that has the object needs the app that ships it installed first. Any other install or copy that writes through the save door answers as it does for any refused item.

Not refused:

- a draft save, because the object may be a draft of the same package;
- a package publish that carries the object too;
- a save over a published extension for a field that already points at the same missing object, so the package's other fields can still be changed after an app is uninstalled;
- an object that exists in a package the extension's package does not declare in `dependencies`, as before;
- a restart.

`os validate`, `os build` and `os lint` judge what they judged before: a build does not carry every package an extension reaches. `validateObjectReferences` of `@objectstack/lint` gains an optional `extensionWrite` option; without it the function answers as before. `OS_ALLOW_UNLINTED_METADATA_WRITES=1` lets such a save through with a log line while a deployment migrates.

<!-- adr-0087: registered object-extension-field-target-missing-refused -->
