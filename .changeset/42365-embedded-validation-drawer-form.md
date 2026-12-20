---
'@object-ui/app-shell': patch
---

fix(console): a validation rule opened in the object's drawer shows its form and preview

Clause-②: no
Metadata-protocol: none

Opening a validation rule from an object's Related panel in Studio now draws the rule's form, with the rule preview (label, severity and message, the rule's condition or transitions, tags) above it. Before, the drawer showed a raw JSON box headed "No form schema is registered for validation", and the preview never mounted.

The drawer looked the form up as a standalone `validation` metadata type, which the platform retired (rules live in `object.validations`) and no longer serves. It now reads the rule's shape from the object type's served schema, which carries the validation-rule schema of the installed spec, so the form follows the spec with no copy kept in the console. A rule saved from the drawer is still saved into its object, as before. No metadata changed. Nothing to migrate.
