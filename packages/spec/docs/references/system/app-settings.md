# App Settings — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

> **Source:** `packages/spec/src/system/app-settings.zod.ts`

## TypeScript Usage

```typescript
import { AppSettingSchema, AppSettingsSchema } from '@objectstack/spec/system';
import type { AppSetting, AppSettings } from '@objectstack/spec/system';

// Validate data
const result = AppSettingSchema.parse(data);
```

---

## AppSetting

One setting of an app: a switch or a number

### Union Options

This schema accepts one of the following structures:

#### Option 1

**Type:** `toggle`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'toggle'` | ✅ |  |
| **key** | `string` | ✅ | Name of the setting, as `ctx.settings.read()` answers it |
| **label** | `string` | ✅ | Display label |
| **description** | `string` | optional | Help text |
| **default** | `boolean` | ✅ | The value while nobody has saved one |

---

#### Option 2

**Type:** `number`

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'number'` | ✅ |  |
| **key** | `string` | ✅ | Name of the setting, as `ctx.settings.read()` answers it |
| **label** | `string` | ✅ | Display label |
| **description** | `string` | optional | Help text |
| **default** | `number` | ✅ | The value while nobody has saved one |
| **min** | `number` | optional | Smallest value allowed |
| **max** | `number` | optional | Largest value allowed |
| **step** | `number` | optional | Distance between two allowed values, counted from `min`, or from 0 without one |

---


---

## AppSettings

The settings page of an app: switches and numbers, one value for each organization

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string` | ✅ | Title of the page |
| **description** | `string` | optional | Short description |
| **icon** | `string` | optional | Icon (Lucide) |
| **specifiers** | `({ type: 'toggle'; key: string; label: string; description?: string; … } \| { type: 'number'; key: string; label: string; description?: string; … })[]` | ✅ | The settings, in the order the page shows them |

### Nested Shape: `AppSettings.specifiers[number][type='toggle']`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'toggle'` | ✅ |  |
| **key** | `string` | ✅ | Name of the setting, as `ctx.settings.read()` answers it |
| **label** | `string` | ✅ | Display label |
| **description** | `string` | optional | Help text |
| **default** | `boolean` | ✅ | The value while nobody has saved one |

### Nested Shape: `AppSettings.specifiers[number][type='number']`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `'number'` | ✅ |  |
| **key** | `string` | ✅ | Name of the setting, as `ctx.settings.read()` answers it |
| **label** | `string` | ✅ | Display label |
| **description** | `string` | optional | Help text |
| **default** | `number` | ✅ | The value while nobody has saved one |
| **min** | `number` | optional | Smallest value allowed |
| **max** | `number` | optional | Largest value allowed |
| **step** | `number` | optional | Distance between two allowed values, counted from `min`, or from 0 without one |


---

