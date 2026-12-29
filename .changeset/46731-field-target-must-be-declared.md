---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/cloud-connection': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(lint)!: a field must point at an object of the package, of the platform, or of an app the package declares

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill says such a field publishes; `content/docs/deployment/app-dependencies.mdx` carries the rule and is updated here)

**BREAKING** The metadata doors refuse an `object` or `object_extension` with a `lookup` or `master_detail` field whose `reference`, or a `summary` field whose `summaryOperations.object`, names an object of an installed package that the written package does not declare, with a `field-target-outside-closure` finding at the field. Before, it published, and the package then installed on systems where that object does not exist. A list view, a page, a flow and a dataset on such an object were refused already.

FROM a manifest without the app, `dependencies: {}`, and a field `site: { type: 'lookup', reference: 'crm_site' }` TO `dependencies: { 'com.example.crm': '^1' }` with the same field. The message names the package to add.

Refused:

- with `422 INVALID_METADATA`: a live save, the publish of one draft and a rollback;
- a package publish, which names the item in `failed[]` and publishes nothing;
- an install that writes through the save door, with `422`: nothing of the file stays.

Not refused:

- the package's own objects, those of the packages it declares (transitively), platform objects, and objects that belong to no package. A customization package (`<base>.custom`) reaches what its app reaches;
- any target in the organization customization package, which can declare no dependency;
- a draft save;
- a save over a published item for a field that already points at the same object, so its other fields can still be changed;
- a copy of a package and a move into one, which carry each field as it is;
- a restart.

A customization package file that declares its dependencies now installs with them: `POST /api/v1/marketplace/install-local` adds the packages the file declares and the customization package does not, and names them in `addedDependencies`. A refused install takes them back.

Studio's object picker lists such an object as unavailable for a field, as it does for a view, and offers "Declare a dependency", which a refused save or publish offers too. For a field added to an installed app's object, both look at the app's customization package, which holds the field: before, the picker looked at the app itself, which can declare nothing.

`os validate`, `os build` and `os lint` judge what they judged before. `@objectstack/lint` exports `fieldTargetsOutsideClosure` and `FIELD_TARGET_OUTSIDE_CLOSURE`, and `RuntimePackageScope` gains an optional `dependenciesFixed`. `OS_ALLOW_UNLINTED_METADATA_WRITES=1` lets such a save through with a log line while a deployment migrates.

<!-- adr-0087: registered field-target-outside-closure-refused -->
