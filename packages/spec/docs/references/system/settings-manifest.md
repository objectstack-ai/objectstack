# Settings Manifest — System Protocol reference

<!-- ⚠️  AUTO-GENERATED — DO NOT EDIT. Run packages/spec/scripts/build-docs.ts to regenerate. -->

Settings Manifest Protocol

Declarative description of a single namespace of platform settings
(e.g. `mail`, `branding`, `localization`). Modelled on Apple's
`Settings.bundle/Root.plist` PreferenceSpecifiers — a small, closed
set of specifier types that the system-owned renderer turns into a
uniform Settings page.

Storage for values is the generic `sys_setting` K/V table; manifests
themselves are NEVER persisted — they ship with plugin code.

See ADR-0007 (Settings Manifest + K/V Store + Resolver).

Resolution order (handled by `SettingsService.get`):
  1. process.env override   (source='env',     locked=true)
  2. sys_setting scope=tenant
  3. sys_setting scope=user
  4. what the running deployment declares for the key, else the manifest
     specifier.default (source='default'; ADR-0007 rung 4 as amended)

> **Source:** `packages/spec/src/system/settings-manifest.zod.ts`

## TypeScript Usage

```typescript
import { ResolvedSettingValueSchema, SettingsActionResultSchema, SettingsManifestSchema, SettingsNamespacePayloadSchema, SpecifierSchema, SpecifierHandlerSchema, SpecifierOptionSchema, SpecifierScopeSchema, SpecifierType, SpecifierValueDomainSchema } from '@objectstack/spec/system';
import type { ResolvedSettingValue, SettingsActionResult, SettingsManifest, SettingsNamespacePayload, Specifier, SpecifierHandler, SpecifierOption, SpecifierScope, SpecifierType, SpecifierValueDomain } from '@objectstack/spec/system';

// Validate data
const result = ResolvedSettingValueSchema.parse(data);
```

---

## ResolvedSettingValue

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `any` | ✅ | Effective value (post-resolution) |
| **source** | `Enum<'env' \| 'global' \| 'tenant' \| 'user' \| 'default'>` | ✅ | Resolution source |
| **locked** | `boolean` | ✅ | Cannot be overridden from UI |
| **lockedReason** | `string` | optional | Reason for the lock (UI tooltip) |
| **outdatedValue** | `any` | optional | The saved value the declaration no longer admits; `value` is what counts instead |
| **cascadeChain** | `{ scope: Enum<'env' \| 'global' \| 'tenant' \| 'user' \| 'default'>; value: any; locked?: boolean; lockedReason?: string; … }[]` | optional | Full cascade trace (env → global → tenant → user → default) |


---

## SettingsActionResult

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **ok** | `boolean` | ✅ | Success flag |
| **message** | `string` | optional | Toast message |
| **severity** | `Enum<'info' \| 'success' \| 'warning' \| 'error'>` | optional |  |
| **details** | `any` | optional | Optional structured detail (renderer-defined) |


---

## SettingsManifest

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **namespace** | `string` | ✅ | Namespace (snake_case, globally unique) |
| **version** | `integer` | optional (default: `1`) | Manifest schema version |
| **label** | `string \| Record<string, string>` | ✅ | Display label |
| **icon** | `string` | optional | Icon (Lucide) |
| **description** | `string` | optional | Short description |
| **helpText** | `string` | optional | Markdown help text shown above specifiers |
| **scope** | `Enum<'global' \| 'tenant' \| 'user'>` | optional (default: `"tenant"`) | Default scope for specifiers |
| **readPermission** | `string` | optional (default: `"setup.access"`) | Permission required to read |
| **writePermission** | `string` | optional (default: `"setup.write"`) | Permission required to write |
| **category** | `string` | optional | Settings hub category |
| **order** | `number` | optional | Display order |
| **specifiers** | `{ type: Enum<'group' \| 'child_pane' \| 'info_banner' \| 'title_value' \| 'text' \| 'textarea' \| …>; id?: string; key?: string; label: string \| Record<string, string>; … }[]` | ✅ | Page contents (ordered) |
| **visible** | `string \| { dialect: Enum<'cel' \| 'cron' \| 'template'>; source: string; ast?: any; meta?: object }` | optional | Whole-manifest visibility. Grammar is NOT CEL: root `data` with one-level member access, `\|\|` `&&` `!`, `===` `!==` `==` `!=` `>=` `<=` `>` `<`, parentheses and string/number/bool/null literals, optionally wrapped in `${...}`; bare string or `{ dialect, source }` envelope. |
| **featureFlag** | `string` | optional | Gate manifest visibility on a feature flag |
| **beta** | `boolean` | optional | Show a Beta chip on the page |

### Nested Shape: `SettingsManifest.specifiers[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'group' \| 'child_pane' \| 'info_banner' \| 'title_value' \| 'text' \| 'textarea' \| …>` | ✅ | Specifier variant |
| **id** | `string` | optional | Stable identifier (snake_case) |
| **key** | `string` | optional | Storage key (snake_case) |
| **label** | `string \| Record<string, string>` | ✅ | Display label |
| **description** | `string` | optional | Help text |
| **icon** | `string` | optional | Icon name (Lucide) |
| **default** | `any` | optional | Default value |
| **visible** | `string \| { dialect: Enum<'cel' \| 'cron' \| 'template'>; source: string; ast?: any; meta?: object }` | optional | Visibility expression evaluated against the namespace value map, e.g. `${data.provider === 'smtp'}`. Hidden specifiers are not rendered and their values are not validated. Grammar is NOT CEL: root `data` with one-level member access, `\|\|` `&&` `!`, `===` `!==` `==` `!=` `>=` `<=` `>` `<`, parentheses and string/number/bool/null literals, optionally wrapped in `${...}`; bare string or `{ dialect, source }` envelope. |
| **required** | `boolean` | optional (default: `false`) | Required field |
| **encrypted** | `boolean` | optional | Encrypt value at rest (forced true for password) |
| **scope** | `Enum<'global' \| 'tenant' \| 'user'>` | optional | Override manifest scope for this key |
| **availableScopes** | `Enum<'global' \| 'tenant' \| 'user'>[]` | optional | Scopes allowed to override this specifier |
| **lockable** | `boolean` | optional | Allow upper-scope locking of this specifier |
| **readPermission** | `string` | optional | Permission required to read this specifier |
| **writePermission** | `string` | optional | Permission required to write this specifier |
| **deprecated** | `boolean` | optional | Mark deprecated |
| **replacedBy** | `string` | optional | Replacement key (used when deprecated=true) |
| **options** | `{ value: string \| number \| boolean; label: string \| Record<string, string>; description?: string; icon?: string }[]` | optional | Options for select/radio/multiselect |
| **valueDomain** | `Enum<'iana_time_zone' \| 'iso_4217_currency' \| 'iso_3166_alpha2'>` | optional | Standard value domain enforced on write (options degrade to a UI suggestion list) |
| **min** | `number` | optional |  |
| **max** | `number` | optional |  |
| **step** | `number` | optional |  |
| **minLength** | `integer` | optional |  |
| **maxLength** | `integer` | optional |  |
| **pattern** | `string` | optional | Regex pattern (text only) |
| **rows** | `integer` | optional |  |
| **handler** | `{ kind: 'http'; method?: Enum<'GET' \| 'POST' \| 'PUT' \| 'DELETE' \| 'PATCH'>; url: string; body?: Record<string, any>; … } \| { kind: 'action'; name: string; params?: Record<string, any>; confirmText?: string \| Record<string, string> } \| { kind: 'navigate'; url: string; target?: Enum<'_self' \| '_blank'> }` | optional | Action handler (action_button) |
| **keyColumn** | `{ label: string \| Record<string, string>; description?: string }` | optional | Key column (map) |
| **columns** | `{ name: string; label: string \| Record<string, string>; description?: string; kind: Enum<'duration' \| 'positive_integer'> }[]` | optional | Value columns (map): one stores a scalar per key, several an object |
| **confirmOffText** | `string \| Record<string, string>` | optional | Confirm dialog text shown before a toggle's value changes to off (omit = no confirm) |
| **childNamespace** | `string` | optional | Sub-namespace (child_pane) |
| **bannerText** | `string` | optional | Markdown body (info_banner) |
| **bannerSeverity** | `Enum<'info' \| 'success' \| 'warning' \| 'error'>` | optional |  |


---

## SettingsNamespacePayload

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **manifest** | `{ namespace: string; version?: integer; label: string \| Record<string, string>; icon?: string; … }` | ✅ |  |
| **values** | `Record<string, { value: any; source: Enum<'env' \| 'global' \| 'tenant' \| 'user' \| 'default'>; locked: boolean; lockedReason?: string; … }>` | ✅ | Effective values keyed by specifier.key |
| **live** | `Record<string, { value: string \| null; source: Enum<'settings' \| 'environment' \| 'none'> }>` | optional | Values in use in the running system, keyed by specifier.key, as its runtime states them; absent = not stated |

### Nested Shape: `SettingsNamespacePayload.manifest`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **namespace** | `string` | ✅ | Namespace (snake_case, globally unique) |
| **version** | `integer` | optional (default: `1`) | Manifest schema version |
| **label** | `string \| Record<string, string>` | ✅ | Display label |
| **icon** | `string` | optional | Icon (Lucide) |
| **description** | `string` | optional | Short description |
| **helpText** | `string` | optional | Markdown help text shown above specifiers |
| **scope** | `Enum<'global' \| 'tenant' \| 'user'>` | optional (default: `"tenant"`) | Default scope for specifiers |
| **readPermission** | `string` | optional (default: `"setup.access"`) | Permission required to read |
| **writePermission** | `string` | optional (default: `"setup.write"`) | Permission required to write |
| **category** | `string` | optional | Settings hub category |
| **order** | `number` | optional | Display order |
| **specifiers** | `{ type: Enum<'group' \| 'child_pane' \| 'info_banner' \| 'title_value' \| 'text' \| 'textarea' \| …>; id?: string; key?: string; label: string \| Record<string, string>; … }[]` | ✅ | Page contents (ordered) |
| **visible** | `string \| { dialect: Enum<'cel' \| 'cron' \| 'template'>; source: string; ast?: any; meta?: object }` | optional | Whole-manifest visibility. Grammar is NOT CEL: root `data` with one-level member access, `\|\|` `&&` `!`, `===` `!==` `==` `!=` `>=` `<=` `>` `<`, parentheses and string/number/bool/null literals, optionally wrapped in `${...}`; bare string or `{ dialect, source }` envelope. |
| **featureFlag** | `string` | optional | Gate manifest visibility on a feature flag |
| **beta** | `boolean` | optional | Show a Beta chip on the page |

### Nested Shape: `SettingsNamespacePayload.values[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `any` | ✅ | Effective value (post-resolution) |
| **source** | `Enum<'env' \| 'global' \| 'tenant' \| 'user' \| 'default'>` | ✅ | Resolution source |
| **locked** | `boolean` | ✅ | Cannot be overridden from UI |
| **lockedReason** | `string` | optional | Reason for the lock (UI tooltip) |
| **outdatedValue** | `any` | optional | The saved value the declaration no longer admits; `value` is what counts instead |
| **cascadeChain** | `{ scope: Enum<'env' \| 'global' \| 'tenant' \| 'user' \| 'default'>; value: any; locked?: boolean; lockedReason?: string; … }[]` | optional | Full cascade trace (env → global → tenant → user → default) |

### Nested Shape: `SettingsNamespacePayload.live[string]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string \| null` | ✅ | The option in use; null when source is 'none', or when source is 'environment' and no option names what is in use. Read in-use from source, never from a null value |
| **source** | `Enum<'settings' \| 'environment' \| 'none'>` | ✅ | Where the running system took it from: these settings, its own boot environment or host, or nothing in use |


---

## Specifier

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **type** | `Enum<'group' \| 'child_pane' \| 'info_banner' \| 'title_value' \| 'text' \| 'textarea' \| 'password' \| 'email' \| 'url' \| 'phone' \| 'number' \| 'toggle' \| 'select' \| 'radio' \| … +6 more>` | ✅ | Specifier variant |
| **id** | `string` | optional | Stable identifier (snake_case) |
| **key** | `string` | optional | Storage key (snake_case) |
| **label** | `string \| Record<string, string>` | ✅ | Display label |
| **description** | `string` | optional | Help text |
| **icon** | `string` | optional | Icon name (Lucide) |
| **default** | `any` | optional | Default value |
| **visible** | `string \| { dialect: Enum<'cel' \| 'cron' \| 'template'>; source: string; ast?: any; meta?: object }` | optional | Visibility expression evaluated against the namespace value map, e.g. `${data.provider === 'smtp'}`. Hidden specifiers are not rendered and their values are not validated. Grammar is NOT CEL: root `data` with one-level member access, `\|\|` `&&` `!`, `===` `!==` `==` `!=` `>=` `<=` `>` `<`, parentheses and string/number/bool/null literals, optionally wrapped in `${...}`; bare string or `{ dialect, source }` envelope. |
| **required** | `boolean` | optional (default: `false`) | Required field |
| **encrypted** | `boolean` | optional | Encrypt value at rest (forced true for password) |
| **scope** | `Enum<'global' \| 'tenant' \| 'user'>` | optional | Override manifest scope for this key |
| **availableScopes** | `Enum<'global' \| 'tenant' \| 'user'>[]` | optional | Scopes allowed to override this specifier |
| **lockable** | `boolean` | optional | Allow upper-scope locking of this specifier |
| **readPermission** | `string` | optional | Permission required to read this specifier |
| **writePermission** | `string` | optional | Permission required to write this specifier |
| **deprecated** | `boolean` | optional | Mark deprecated |
| **replacedBy** | `string` | optional | Replacement key (used when deprecated=true) |
| **options** | `{ value: string \| number \| boolean; label: string \| Record<string, string>; description?: string; icon?: string }[]` | optional | Options for select/radio/multiselect |
| **valueDomain** | `Enum<'iana_time_zone' \| 'iso_4217_currency' \| 'iso_3166_alpha2'>` | optional | Standard value domain enforced on write (options degrade to a UI suggestion list) |
| **min** | `number` | optional |  |
| **max** | `number` | optional |  |
| **step** | `number` | optional |  |
| **minLength** | `integer` | optional |  |
| **maxLength** | `integer` | optional |  |
| **pattern** | `string` | optional | Regex pattern (text only) |
| **rows** | `integer` | optional |  |
| **handler** | `{ kind: 'http'; method?: Enum<'GET' \| 'POST' \| 'PUT' \| 'DELETE' \| 'PATCH'>; url: string; body?: Record<string, any>; … } \| { kind: 'action'; name: string; params?: Record<string, any>; confirmText?: string \| Record<string, string> } \| { kind: 'navigate'; url: string; target?: Enum<'_self' \| '_blank'> }` | optional | Action handler (action_button) |
| **keyColumn** | `{ label: string \| Record<string, string>; description?: string }` | optional | Key column (map) |
| **columns** | `{ name: string; label: string \| Record<string, string>; description?: string; kind: Enum<'duration' \| 'positive_integer'> }[]` | optional | Value columns (map): one stores a scalar per key, several an object |
| **confirmOffText** | `string \| Record<string, string>` | optional | Confirm dialog text shown before a toggle's value changes to off (omit = no confirm) |
| **childNamespace** | `string` | optional | Sub-namespace (child_pane) |
| **bannerText** | `string` | optional | Markdown body (info_banner) |
| **bannerSeverity** | `Enum<'info' \| 'success' \| 'warning' \| 'error'>` | optional |  |

### Allowed Values: `Specifier.type`

* `group`
* `child_pane`
* `info_banner`
* `title_value`
* `text`
* `textarea`
* `password`
* `email`
* `url`
* `phone`
* `number`
* `toggle`
* `select`
* `radio`
* `multiselect`
* `slider`
* `color`
* `json`
* `map`
* `action_button`

### Nested Shape: `Specifier.options[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string \| number \| boolean` | ✅ | Stored value |
| **label** | `string \| Record<string, string>` | ✅ | Display label |
| **description** | `string` | optional | Optional helper text |
| **icon** | `string` | optional | Optional Lucide icon name |

### Nested Shape: `Specifier.handler[kind='http']`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **kind** | `'http'` | ✅ |  |
| **method** | `Enum<'GET' \| 'POST' \| 'PUT' \| 'DELETE' \| 'PATCH'>` | optional (default: `"POST"`) |  |
| **url** | `string` | ✅ | Endpoint URL; supports $`{...}` interpolation |
| **body** | `Record<string, any>` | optional | Optional JSON body; supports $`{...}` interpolation |
| **confirmText** | `string \| Record<string, string>` | optional | Confirm dialog text before invoking (omit = no confirm) |

### Nested Shape: `Specifier.handler[kind='action']`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **kind** | `'action'` | ✅ |  |
| **name** | `string` | ✅ | Registered action machine name |
| **params** | `Record<string, any>` | optional |  |
| **confirmText** | `string \| Record<string, string>` | optional | Display label — the default-language string, or an inline locale map (`{ en, "zh-CN" }`) resolved at render time |

### Nested Shape: `Specifier.handler[kind='navigate']`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **kind** | `'navigate'` | ✅ |  |
| **url** | `string` | ✅ | Target URL or in-app route |
| **target** | `Enum<'_self' \| '_blank'>` | optional (default: `"_self"`) |  |

### Nested Shape: `Specifier.keyColumn`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **label** | `string \| Record<string, string>` | ✅ | Key column header |
| **description** | `string` | optional | Help text for the key column |

### Nested Shape: `Specifier.columns[number]`

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **name** | `string` | ✅ | Column identifier: the stored property name when the map has several value columns |
| **label** | `string \| Record<string, string>` | ✅ | Column header |
| **description** | `string` | optional | Help text for the column |
| **kind** | `Enum<'duration' \| 'positive_integer'>` | ✅ | Value kind: duration literal or positive integer |


---

## SpecifierHandler

### Union Options

This schema accepts one of the following structures:

#### Option 1

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **kind** | `'http'` | ✅ |  |
| **method** | `Enum<'GET' \| 'POST' \| 'PUT' \| 'DELETE' \| 'PATCH'>` | optional (default: `"POST"`) |  |
| **url** | `string` | ✅ | Endpoint URL; supports $`{...}` interpolation |
| **body** | `Record<string, any>` | optional | Optional JSON body; supports $`{...}` interpolation |
| **confirmText** | `string \| Record<string, string>` | optional | Confirm dialog text before invoking (omit = no confirm) |

---

#### Option 2

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **kind** | `'action'` | ✅ |  |
| **name** | `string` | ✅ | Registered action machine name |
| **params** | `Record<string, any>` | optional |  |
| **confirmText** | `string \| Record<string, string>` | optional | Display label — the default-language string, or an inline locale map (`{ en, "zh-CN" }`) resolved at render time |

---

#### Option 3

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **kind** | `'navigate'` | ✅ |  |
| **url** | `string` | ✅ | Target URL or in-app route |
| **target** | `Enum<'_self' \| '_blank'>` | optional (default: `"_self"`) |  |

---


---

## SpecifierOption

### Properties

| Property | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| **value** | `string \| number \| boolean` | ✅ | Stored value |
| **label** | `string \| Record<string, string>` | ✅ | Display label |
| **description** | `string` | optional | Optional helper text |
| **icon** | `string` | optional | Optional Lucide icon name |


---

## SpecifierScope

### Allowed Values

* `global`
* `tenant`
* `user`


---

## SpecifierType

### Allowed Values

* `group`
* `child_pane`
* `info_banner`
* `title_value`
* `text`
* `textarea`
* `password`
* `email`
* `url`
* `phone`
* `number`
* `toggle`
* `select`
* `radio`
* `multiselect`
* `slider`
* `color`
* `json`
* `map`
* `action_button`


---

## SpecifierValueDomain

### Allowed Values

* `iana_time_zone`
* `iso_4217_currency`
* `iso_3166_alpha2`


---

