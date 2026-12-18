# Position Extension — Identity Protocol

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

[ADR-0168 D3.2] Position extension — the customer's difference on an
installed app's position: the permission sets added to it and the app's own
sets removed from it.

A position an app package declares (`definePosition`) distributes the sets
its `permissionSets` names. A customer adjusts that list in place, under the
position's own name, without replacing the position: one `position_extension`
item, written into the app's paired `.custom` package (ADR-0146 D3) and
stored under the position's name (one row per package per target, ADR-0168
D3). The item records only the difference:

 - `addSets` — each a permission set's `name`, and optionally the `package`
   that holds it. A set's identity is `(package, name)` (ADR-0150 D3/D7), and
   a name on the app's position resolves from the app's package. A set the
   customer adds often lives in another app or in the organization
   customization package, out of that reach, so each added set carries its
   own scope: with `package`, exactly that package's set; without, the
   environment's reference (a caller with no package).
 - `removeSets` — names the app's position declares, left out.
 - `basedOn` — the app's version at the write: advice for the upgrade notice
   only, gating nothing (ADR-0146 D2).

The effective sets are the app's declared sets less `removeSets`, in the
app's order and scope, then `addSets`; a set the app adds in a later version
arrives on its own (ADR-0168 D4 decision 2), and a `removeSets` name the app
no longer declares is ignored at read. Deleting the item returns the app's
declaration. The composition is the runtime's (`@objectstack/core`
`positionGrantedSets`), never a new position definition.

```ts
// position_extension in com.example.crm.custom, stored under crm_sales_rep
{ extend: 'crm_sales_rep', basedOn: '4.0.0',
  addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] }
```

> **Source:** `packages/spec/src/identity/position-extension.zod.ts`

## TypeScript Usage

```typescript
import { PositionExtensionSchema, PositionExtensionAddedSetSchema } from '@objectstack/spec/identity';
import type { PositionExtension, PositionExtensionAddedSet } from '@objectstack/spec/identity';

// Validate data
const result = PositionExtensionSchema.parse(data);
```

---

## PositionExtension

Permission sets a customer adds to or removes from an installed app's position (ADR-0168 D3.2)

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **extend** | `string` | ✅ | Name of the app position (declared by an installed app package) to adjust |
| **addSets** | `{ name: string; package?: string }[]` | optional | Permission sets the position distributes in addition to the app's, each read from its own package |
| **removeSets** | `string[]` | optional | Names of permission sets the app's position declares that it no longer distributes |
| **basedOn** | `string` | optional | The app's version when the adjustment was written — advice for the upgrade notice only |

### Nested Shape: `PositionExtension.addSets[number]`

A permission set a position extension adds, with the package it is read from

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Name of the permission set the position distributes in addition |
| **package** | `string` | optional | The package that holds the set; omitted, the set is read as the environment's reference (a caller with no package) |


---

## PositionExtensionAddedSet

A permission set a position extension adds, with the package it is read from

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Name of the permission set the position distributes in addition |
| **package** | `string` | optional | The package that holds the set; omitted, the set is read as the environment's reference (a caller with no package) |


---

