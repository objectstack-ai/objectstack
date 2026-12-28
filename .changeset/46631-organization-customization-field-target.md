---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
"@objectstack/lint": patch
---

fix(app-shell): a field added to User can point at an installed app's object on screen

In Studio's Organization customization package, a Lookup or a roll-up added to User or Organization can now name an object of an installed app, and is saved and published. The object picker used to list those objects as unavailable and asked for a dependency, which that package can never declare because the platform keeps its information fixed. No package of that kind is offered "Declare a dependency" any more, and where one of its other references is limited the picker says why. Every other package declares a dependency as before.

The package dialog shows the server's own reason when a save is refused with a conflict. It says "A package with this id already exists" only when a new package takes an id that is in use.

`@objectstack/lint` exports `EXTENSION_FIELD_TARGET_CLOSURE_JUDGED`: whether the server judges the object a field of an `object_extension` points at against the package's dependencies. It is `false`, which is what the publish rules and the extension save gate do today; a test on each holds it to that.

Clause-②: yes (widening)
Metadata-protocol: none
