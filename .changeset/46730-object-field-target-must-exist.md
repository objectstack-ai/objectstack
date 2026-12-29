---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/cloud-connection': patch
'@objectstack/spec': patch
---

fix(lint)!: a field of an object must point at an object that exists

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill says such a field publishes; `content/docs/data-modeling/relationships.mdx` carries the rule and is updated here)

**BREAKING** The metadata doors refuse an `object` with a `lookup` or `master_detail` field whose `reference`, or a `summary` field whose `summaryOperations.object`, names an object the deployment does not hold, with an `object-reference-unknown` finding at the field. Before, it published, was served, and never held a record. The fields an object extension adds are judged the same way by the same code.

FROM `{ name: 'crm_visit', fields: { site: { type: 'lookup', reference: 'crm_sites' } } }` TO `{ name: 'crm_visit', fields: { site: { type: 'lookup', reference: 'crm_site' } } }`: name an object that exists, or publish that object first or in the same package publish.

Refused:

- with `422 INVALID_METADATA`: a live save, the publish of one draft and a rollback;
- a package publish, which names the object in `failed[]` and publishes nothing;
- an install that writes through the save door, with `422`: nothing of the file stays.

Not refused:

- a draft save, because the target may be a draft of the same package;
- two objects that point at each other, or at one written later, in one package publish or one install: the set is judged whole. Saved live one at a time, the first of the two is refused until the other exists, so save them as drafts and publish the package;
- a save over a published object for a field that already points at the same missing object, so its other fields can still be changed after an app is uninstalled;
- a copy of a package and a move into one, which judge no field target and carry each field as it is;
- an object that exists in a package the object's package does not declare in `dependencies`, as before;
- a restart.

`os validate`, `os build` and `os lint` judge what they judged before. `validateObjectReferences` of `@objectstack/lint` gains an optional `objectWrite` option, and `runRuntimeAuthoringRules` an optional `plannedObjectNames`; without them both answer as before. In-process callers of `saveMetaItem` and `judgeMetaItemSave` that write several objects one at a time may state their names in `plannedObjectNames`, as the installs do; no HTTP door reads it. `OS_ALLOW_UNLINTED_METADATA_WRITES=1` lets such a save through with a log line while a deployment migrates.

<!-- adr-0087: registered object-field-target-missing-refused -->
