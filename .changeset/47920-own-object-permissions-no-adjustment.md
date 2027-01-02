---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/runtime': patch
---

fix(security): permissions on an object the customization package created are not listed as changes to the app

Clause-②: yes (widening)
Metadata-protocol: none

- An app's `.custom` package can hold an object of its own, and permissions on it. `GET /api/v1/security/access-adjustment-findings`, the `accessAdjustments` of an upgrade and its dry run, and the report at a start listed those permissions as changes to the app, some with `requiresAcknowledgement: true`. They no longer do. Permissions on an object of the app, or of another package, are listed as before, also where the `.custom` package adds fields to that object.
- An adjustment of a permission set the new version no longer ships is judged as before: when it withholds access, on whatever object, the upgrade asks for a confirmation.
- `@objectstack/core` exports `objectsOwnedByPair(registry)`, the one reading of "an object the `.custom` package itself created", and its type `ObjectOwnedByPair`. `classifyAccessAdjustments` and `classifyAccessUpgradeAdjustments` take it as an optional `ownedByPair`; without it they judge every cell as before.
