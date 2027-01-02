# ADR-0007: Settings — Manifest + K/V Store + Resolver (Apple-style)

**Status**: Accepted — backend implemented; UI pending (objectui) (proposed 2026-05-20 · calibrated 2026-06-12) · **Amended (2026-11-05, #30385)** — D6: a clear (`null`) of an env-pinned key is not refused; it clears the stored value beneath the override and changes nothing in force. · **Amended (2026-11-08, #30208)** — §Specifier set gains `map` (keyed rows with typed value columns); `json` stays for raw config and is no longer the home for maps. · **Amended (2026-11-28, #38098)** — §Resolution rung 4: what the running deployment declares for a key (`registerDeclaredDefault`), else the manifest `specifier.default`; still `source='default'`. · **Amended (2026-12-20, #42293)** — §Resolution rung 1: one key is excepted. Once the database has recorded an organization's home currency, `localization.currency` answers the recorded value above every rung, `OS_LOCALIZATION_CURRENCY` included, and a boot whose pin differs from a recorded value is refused (ADR-0144 D4, ruling record 7878579097). · **Amended (2027-01-02, #48395)** — §Service surface: an app package declares one settings page (`manifest.settings`), under a namespace made from its id with the reserved prefix `app_`; saved values stay when the page goes. §Resolution: on such a page a stored value that today's declaration does not admit answers as the nearest allowed number, or not at all when its type changed. §Permissions: the package's scripts read the page under the capability `settings.read` (design of #48395, ruling record 8307242369).
**Deciders**: ObjectStack Protocol Architects
**Builds on**: [ADR-0005](./0005-metadata-customization-overlay.md) (Metadata Customization Overlay), [ADR-0006 v4](./0006-project-environment-split.v4.md) (Project/Environment Split — this record was originally built on v3, superseded by v4)
**Consumers**: `@objectstack/spec`, `@objectstack/platform-objects`, new `@objectstack/service-settings`, `@objectstack/plugin-auth` (Setup app), `objectui` (Settings renderer)

---

## Context

The platform needs a uniform way for plugins and the runtime to expose **configurable settings** (Mail delivery, Branding, Feature flags, Storage, AI providers, SSO, etc.) without each plugin reinventing:

- a custom object/table,
- a hand-written admin form in `objectui`,
- its own encryption / audit / "test connection" plumbing,
- a bespoke nav entry under the Setup app.

Today the only related infrastructure is:

| Component | Status |
|---|---|
| `sys_user_preference` (per-user K/V) | ✅ exists |
| `sys_environment_credential` (rotatable encrypted creds) | ✅ exists (`managedBy: 'config'`) |
| Setup app shell with grouped nav | ✅ exists (`platform-objects/src/apps/setup.app.ts`) |
| `password` field type in spec | ✅ exists |
| Documented config-resolution hierarchy (Runtime > User > Tenant > Env) | ⚠️ documented in `sys-user-preference.object.ts` header but **no resolver service implements it** |
| Tenant-level config object | ❌ missing |
| Generic `SettingsService.get(ns, key)` | ❌ missing |
| Env-override semantics surfaced to UI | ❌ missing |
| Standard "test connection" action contract | ❌ missing |
| Singleton-form rendering mode in `objectui` | ❌ missing |

Without an opinionated answer, every new plugin will either (a) author a one-off `sys_*_config` object plus a custom UI page, or (b) abuse `sys_user_preference` for tenant-global state. Both break Setup-app consistency, audit, and Studio export.

## Survey of prior art

| Platform | Schema | Storage | UI | Notable |
|---|---|---|---|---|
| **Apple iOS/macOS** | `Settings.bundle/Root.plist` with ~9 `Specifier` types | `NSUserDefaults` (per-app plist K/V) | System-owned renderer; app never draws | Preference Pane = escape hatch; MDM = forced override |
| **Salesforce** | Custom Settings / Custom Metadata Types | Strongly-typed objects (Hierarchy/List) | Per-page metadata-generated | Org/Profile/User hierarchy baked into the object |
| **ServiceNow** | none (just K/V rows) | `sys_properties` table | Category-grouped pages | Wide but weakly typed; UX regularly criticised |
| **SAP / Oracle Fusion** | Configuration Object + Profile Options | Object + K/V (dual-track) | Domain pages | Business-semantic → object; tunables → K/V |
| **Atlassian (Jira/Confluence)** | `admin-page` plugin descriptor | Plugin-owned (mostly K/V w/ namespace) | Descriptor-rendered | Schema and storage decoupled |
| **Odoo / Dynamics** | Transient `res.config.settings` model + field defs | Mixed: real model fields + K/V params | Engine-rendered | One file = one settings page |
| **Shopify / Stripe** | Per-page hand-tuned strongly-typed forms | Few "big" objects + K/V for plugins | Category-hub homepage | Premium UX, hand-crafted top pages |
| **Notion / Linear / Slack** | None | Edit fields on the Workspace object | Standard object detail | "Settings" is just editing `workspace` |
| **AWS / Azure / GCP** | Resource definitions | Each setting = a resource | Resource pages | "Mail setting" = an SES Identity resource |

### Cross-platform invariants

1. **No-one uses a single mode.** All ship 2-3 storage shapes (typed object, generic K/V, business-object fields).
2. **Schema-driven rendering wins** wherever the surface is admin-facing and high-churn (Apple, Salesforce, Atlassian, Odoo).
3. **Escape hatch is mandatory.** Apple Preference Pane, Salesforce VF page, Atlassian custom servlet — all leave a door for OAuth dances, device pairing, visualisations.
4. **Override layer is universal.** MDM, Hierarchy Custom Settings, profile-level overrides, env vars in cloud consoles.
5. **Storage tends to be K/V.** Even Salesforce Hierarchy Custom Settings are conceptually `(scope_id, key) → value`.

### Apple model is the closest fit

ObjectStack's protocol-first DNA matches Apple's: a small set of declarative specifiers + a uniform K/V store + a system-owned renderer + an escape hatch. Adopt it.


## Decision

**Four layers, one source of truth per layer. No per-setting tables.**

```
 DECLARATION
   plugin code ──exports──► SettingsManifest                 (TS object, in-memory; bundled)
   manifests registered with MetadataService at boot

 STORAGE
   sys_setting K/V row    (namespace, key, scope, value, encrypted, source, updated_by, ...)
   one physical table; scope ∈ { 'env', 'tenant', 'user', 'runtime' }

 RESOLUTION   SettingsService.get(ns, key, ctx)
   1. process.env override         (source='env',     locked=true)        ← highest
      (`localization.currency` excepted once the home currency is recorded — note of 2026-12-20)
   2. sys_setting WHERE scope='tenant'                                    ← tenant
   3. sys_setting WHERE scope='user' AND user_id=ctx.user_id              ← user
   4. deployment-declared default, else manifest specifier.default        ← default
   returns: { value, source, locked }

 RUNTIME WRITE  SettingsService.set(ns, key, value, scope, ctx)
   - upsert sys_setting row (encrypt via KMS if specifier.encrypted)
   - audit row in sys_audit_log
   - reject if effective source='env' (env wins, UI shows locked) (a `null` clear excepted — D6)

 RENDER (UI)   SettingsView({ namespace })
   GET /api/settings/:namespace         → { manifest, values: { key: { value, source, locked } } }
   PUT /api/settings/:namespace         → { key: value, ... }
   POST /api/settings/:namespace/test   → { ok, message, details }    (optional, manifest-declared)
```

*Amended 2026-11-28 (#38098): rung 4 read "manifest specifier.default". A manifest default is the console's default; where a package's runtime takes a key from its own configuration while nothing is stored (plugin options, a host declaration), the manifest default is a value nothing applies, so the page read one thing while another ran, and a save of it was "no change" to the key's write predicates. The package now states that value (`SettingsService.registerDeclaredDefault(namespace, key, provider)`, asked on each use, never recorded); rung 4 answers it, else the manifest default. The answer stays `source='default'` (the published enum admits no other value, nothing is stored, and a clear returns to it); a stored row and an `OS_*` override still win.*

*Amended 2026-12-20 (#42293; [ADR-0144](./0144-multi-currency-record-currency-dated-rates-write-time-home-projection.md) D4, ruling record [`7878579097`](https://github.com/objectstack-ai/objectstack/issues/41036#issuecomment-7878579097)): rung 1 read "← highest" with no exception. One key is excepted: `localization.currency`, the home currency. The home currency an organization's amounts were converted into is recorded in the database, as a `sys_platform_setting` row under the `internal:home-currency` namespace: one row per organization, and one for the deployment (amounts that belong to no organization). A row is written from the value the rungs answer when the currency is first found in use (the `OS_LOCALIZATION_CURRENCY` pin where one is in force), and is never overwritten. Once a row is recorded, the resolver answers its value for that organization (or the deployment) above every rung, the pin included: `locked=true`, with a `lockedReason` that says why, and `source` `tenant` (`global` for the deployment's row), never `env`. A boot whose `OS_LOCALIZATION_CURRENCY` pin differs from a recorded value is refused. The header of `packages/services/service-settings/src/localization-currency-record.ts` states when a row is written and when it is dropped.*

> **Note (2026-12-21, card [#41425](https://github.com/objectstack-ai/objectstack/issues/41425); found by the L1 review of PR [#42418](https://github.com/objectstack-ai/objectstack/pull/42418), merge `81b3fcd6c`).** The sketch above, design principles 2, 3 and 6 below, §Storage schema, §Service surface and §Env override convention are out of step with `main` on the points below. No decision changes and none of that text is rewritten; it is read with this note.
>
> - **The cascade has a `global` rung.** The order is the env override, then global, tenant, user, then the default of rung 4 (`packages/services/service-settings/src/settings-service.ts#resolveKeyFromRows`; the env override is answered before the rows are read). A key declares one of three scopes, `global`, `tenant` or `user` (`packages/spec/src/system/settings-manifest.zod.ts#SpecifierScopeSchema`). Every key reads the global rung; a `tenant` or `user` key reads the tenant rung beneath it, and a `user` key the user rung beneath that.
> - **`source` has five values**: `env`, `global`, `tenant`, `user` and `default` (`packages/spec/src/system/settings-manifest.zod.ts#ResolvedSettingValueSchema`).
> - **`locked` is not only the env pin.** A stored row carries `locked` and `locked_reason` on the global and the tenant rung. A locked row at either rung makes the answer `locked: true`, whichever rung supplies the value. A write such a row refuses is answered `locked-by-global` or `locked-by-tenant`, where an env pin answers `locked-by-env` (`packages/services/service-settings/src/settings-service.ts#lockThatRefuses`). The recorded home currency of the note of 2026-12-20 is locked as well, with a `source` that is never `env`. So `locked` is not equivalent to `source === 'env'`, which is how §Service surface writes it.
> - **Two tables hold values.** `sys_setting` holds the tenant and the user rung, and its `scope` is `tenant` or `user` (`packages/platform-objects/src/system/sys-setting.object.ts`, pinned by `packages/platform-objects/src/system/sys-setting.scope-options.test.ts`). The global rung is in `sys_platform_setting`, which has no organization column (`packages/platform-objects/src/system/sys-platform-setting.object.ts`; [ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D7). That table also holds what the platform records once under a namespace that starts with `internal:`, the recorded home currency among it; those rows are not a rung. No row is stored at an `env` or a `runtime` scope. There is still no table per namespace.
> - **The service's file** is `packages/services/service-settings/src/settings-service.ts`, with its types in `packages/services/service-settings/src/settings-service.types.ts`. There is no `settings.service.ts`.
> - **An env variable's name starts with `OS_`.** The note of this date under §Env override convention gives the rule.

*Amended 2027-01-02 (#48395): the stored rungs read as if a row always answered its own value. On the page of an app package the row's value is first judged against the declaration of today: the note of this date under §Service surface says how. Every other page resolves as before.*

### Design principles (binding)

1. **One manifest, many namespaces.** Each plugin exports any number of `SettingsManifest`s. A manifest is a declarative tree of `Specifier`s — never a React component, never a SQL DDL.
2. **One storage table.** All settings persist into `sys_setting`. No per-namespace tables, no `sys_mail_config` / `sys_sso_config` / etc. unless the **escape hatch** clause applies (see §Escape hatch).
3. **One resolver.** All reads must go through `SettingsService.get()`. Plugins must not query `sys_setting` directly. This is what makes Env > Tenant > User layering a guarantee, not a convention.
4. **Schema lives with code, values live in DB.** Manifests are part of the plugin bundle (versioned with code). Values are runtime state. Never serialise manifest into `sys_setting`.
5. **Encryption is a manifest concern, not caller's.** `specifier.encrypted: true` ⇒ `SettingsService` calls KMS on write/read transparently. Callers see plaintext (subject to permission).
6. **Env override is first-class.** Whenever `process.env[NS_KEY_UPPER]` is set, the resolver returns it with `source='env', locked=true` (`localization.currency` excepted once the home currency is recorded — §Resolution, note of 2026-12-20). Writes from UI are rejected with HTTP 409 + reason `"locked-by-env"`. A clear (`null`) is the one exception: the pin does not refuse it — the row locks and the key's write predicates still judge it like any clear — it sets the stored value beneath the override to `null` and changes nothing in force (the resolver still answers `source='env', locked=true`). *Amended 2026-11-05 (#30385): this sentence read "Writes from UI are rejected with HTTP 409 + reason `"locked-by-env"`." with no exception.* The UI surfaces this as a badge — never silently overwritten.
7. **UI is system-owned.** Plugins must not ship custom React for normal settings. They get the standard `<SettingsView>` for free. Custom UI requires invoking the escape hatch.
8. **Test actions are declarative.** Manifests declare `actions` with an HTTP handler descriptor. The UI renders standard buttons + toast. No bespoke component code.

> **Note (2026-12-21, card [#41425](https://github.com/objectstack-ai/objectstack/issues/41425)).** Principles 2, 3 and 6 are read with the Note of this date under §Resolution: two tables hold values and none is per namespace; the layering principle 3 guarantees is env, global, tenant, user; and the variable principle 6 reads carries the `OS_` prefix. The principles are left as written.

## Specifier set

A small, **closed** set of specifier types. Borrowed from Apple's PreferenceSpecifiers and trimmed to what enterprise settings actually need. New types require an ADR amendment.

*Amended 2026-11-08 (#30208, ruling record 6715997428): `map` added. A setting whose value is a map of rows (an object → a window, an object → a row count) declares that shape as a `map`, so the console draws a table and both doors (the save and the `OS_*` override) judge each key against the running system's domain and each cell against its column's kind, as they judge `options` and `pattern`. Its stored value is the object a `json` key held, unchanged. `json` stays in the set for genuinely raw config; it is no longer the home for maps.*

| Specifier | Renders as | Persists | Notes |
|---|---|---|---|
| `group` | section header + divider | — | `visible` expression supported for conditional sections |
| `text` | `<input type=text>` | string | `pattern`, `minLength`, `maxLength` |
| `textarea` | `<textarea>` | string | `rows` |
| `password` | masked input | string (encrypted) | implicit `encrypted: true`; write="" means "don't change" |
| `email` / `url` / `phone` | typed input | string | format validation |
| `number` | `<input type=number>` | number | `min`, `max`, `step` |
| `toggle` | switch | boolean | |
| `select` | dropdown | string \| number | `options: [{value,label}]` |
| `radio` | radio group | string \| number | for ≤5 options |
| `multiselect` | checkbox list / tag picker | array | |
| `slider` | range slider | number | `min`, `max`, `step` |
| `color` | colour picker | hex string | |
| `json` | code editor | object | for advanced/raw config — not for maps (see `map`) |
| `map` | keyed rows: a key column + typed value columns | object: `Record<key, value>` with one value column, `Record<key, {column: value}>` with several | `keyColumn`, `columns: [{name, label, kind}]`, `kind` ∈ `duration` \| `positive_integer`; the keys a map admits are served by a runtime option source, never listed in the manifest |
| `title-value` | read-only label | — | display computed/derived values |
| `child-pane` | nav row → sub-page | — | references another manifest namespace |
| `action-button` | button | — | triggers `handler` (HTTP / built-in) |
| `info-banner` | callout | — | static guidance, supports markdown |

Common specifier fields:

```ts
interface Specifier {
  type: SpecifierType;
  key?: string;                          // required for value-bearing specifiers
  label: string;
  description?: string;
  default?: unknown;
  visible?: string;                      // expression: "${data.provider === 'smtp'}"
  required?: boolean;
  encrypted?: boolean;                   // forced true for password
  scope?: 'tenant' | 'user';             // default 'tenant'
  permission?: string;                   // e.g. 'setup.write'
  // type-specific:
  options?: Array<{ value: unknown; label: string }>;
  min?: number; max?: number; step?: number;
  pattern?: string;
  rows?: number;
  handler?: ActionHandler;               // action-button only
  href?: string;                         // child-pane only
}
```

## Manifest examples

### Example 1 — Mail Delivery (typical: provider switch + encrypted creds + test action)

```ts
// packages/plugin-mail/src/mail.settings-manifest.ts
export const MailSettingsManifest: SettingsManifest = {
  namespace: 'mail',
  label: 'Mail Delivery',
  icon: 'mail',
  description: 'Configure outbound email transport.',
  permission: 'setup.write',
  scope: 'tenant',
  specifiers: [
    { type: 'group', label: 'Provider' },
    { type: 'select', key: 'provider', label: 'Provider', default: 'smtp',
      options: [
        { value: 'smtp',     label: 'SMTP' },
        { value: 'sendgrid', label: 'SendGrid' },
        { value: 'ses',      label: 'Amazon SES' },
        { value: 'resend',   label: 'Resend' },
      ] },

    { type: 'group', label: 'SMTP', visible: "${data.provider === 'smtp'}" },
    { type: 'text',     key: 'smtp_host', label: 'Host',
      visible: "${data.provider === 'smtp'}", required: true },
    { type: 'number',   key: 'smtp_port', label: 'Port', default: 587,
      visible: "${data.provider === 'smtp'}" },
    { type: 'text',     key: 'smtp_username', label: 'Username',
      visible: "${data.provider === 'smtp'}" },
    { type: 'password', key: 'smtp_password', label: 'Password',
      visible: "${data.provider === 'smtp'}" },
    { type: 'toggle',   key: 'smtp_secure', label: 'Use TLS', default: true,
      visible: "${data.provider === 'smtp'}" },

    { type: 'group', label: 'API Credentials',
      visible: "${data.provider !== 'smtp'}" },
    { type: 'password', key: 'api_key', label: 'API Key',
      visible: "${data.provider !== 'smtp'}", required: true },

    { type: 'group', label: 'Identity' },
    { type: 'email', key: 'from_email', label: 'From Address', required: true },
    { type: 'text',  key: 'from_name',  label: 'From Name' },
    { type: 'email', key: 'reply_to',   label: 'Reply-To' },

    { type: 'group', label: 'Test' },
    { type: 'action-button', label: 'Send Test Email', icon: 'send',
      handler: { kind: 'http', method: 'POST',
                 url: '/api/settings/mail/test',
                 body: { to: '${ctx.user.email}' } } },
  ],
};
```

### Example 2 — Branding (simple)

```ts
export const BrandingSettingsManifest: SettingsManifest = {
  namespace: 'branding',
  label: 'Branding',
  icon: 'palette',
  scope: 'tenant',
  specifiers: [
    { type: 'text',  key: 'product_name', label: 'Product Name' },
    { type: 'text',  key: 'tagline',      label: 'Tagline' },
    { type: 'color', key: 'accent_color', label: 'Accent Colour', default: '#7c3aed' },
    { type: 'text',  key: 'logo_url',     label: 'Logo URL' },
    { type: 'select', key: 'theme', label: 'Default Theme', default: 'system',
      options: [{value:'light',label:'Light'},{value:'dark',label:'Dark'},{value:'system',label:'System'}] },
  ],
};
```

### Example 3 — Feature flags (long-tail booleans)

```ts
export const FeatureFlagsManifest: SettingsManifest = {
  namespace: 'feature_flags',
  label: 'Feature Flags',
  icon: 'flag',
  scope: 'tenant',
  specifiers: [
    { type: 'group', label: 'AI' },
    { type: 'toggle', key: 'ai_enabled',          label: 'Enable AI features',     default: false },
    { type: 'toggle', key: 'ai_auto_summarize',   label: 'Auto-summarise records', default: false,
      visible: "${data.ai_enabled}" },
    { type: 'group', label: 'Beta' },
    { type: 'toggle', key: 'beta_kanban_v2',      label: 'New Kanban (Beta)',      default: false },
    { type: 'toggle', key: 'beta_inline_editing', label: 'Inline editing (Beta)',  default: false },
  ],
};
```

### When NOT to use a manifest — escape hatch

Use a strongly-typed `sys_*_config` ObjectSchema + the existing object pipeline only if **all four** apply:

1. The settings have **lifecycle state** (active/inactive/pending) beyond what `value` can express.
2. Multiple records make sense (e.g. multiple SSO providers, multiple SMTP backups).
3. The UI needs **interactive flows** the specifier set can't express (OAuth callback dance, device pairing, visual editor).
4. The settings have **first-class actions** beyond test/save (rotate key, run migration, re-sync).

In that case, the manifest mechanism is not used; the plugin contributes a normal `sys_*_config` object + Setup nav entry pointing at it. Today this applies to **at most**: SSO, OAuth Applications (already exists), Webhooks (already exists). Mail / Branding / Feature flags / Storage / AI providers — **all manifest**.

## Storage schema

```ts
// packages/platform-objects/src/system/sys-setting.object.ts
export const SysSetting = ObjectSchema.create({
  name: 'sys_setting',
  label: 'Setting',
  pluralLabel: 'Settings',
  icon: 'sliders',
  isSystem: true,
  managedBy: 'system',
  description: 'Generic K/V store backing the SettingsManifest contract.',
  fields: [
    { name: 'namespace', type: 'text',     required: true, indexed: true },
    { name: 'key',       type: 'text',     required: true },
    { name: 'scope',     type: 'select',   required: true,
      options: ['tenant','user','runtime'], default: 'tenant' },
    { name: 'user_id',   type: 'lookup',   refersTo: 'sys_user' },     // when scope=user
    { name: 'value',     type: 'json' },                                // JSON-encoded
    { name: 'encrypted', type: 'boolean',  default: false },           // payload at rest
    { name: 'value_enc', type: 'text' },                                // ciphertext when encrypted=true; value is null
    { name: 'updated_by',type: 'lookup',   refersTo: 'sys_user' },
    { name: 'updated_at',type: 'datetime' },
  ],
  uniqueConstraints: [['namespace', 'key', 'scope', 'user_id']],
  // managedBy:system → admin list page is diagnostic-only; writes flow through SettingsService
});
```

`source='env'` is **not stored** — it is computed at resolve time. Env values never round-trip into the table.

## Service surface

```ts
// packages/services/service-settings/src/settings.service.ts
export interface ResolvedValue<T = unknown> {
  value: T;
  source: 'env' | 'tenant' | 'user' | 'default';
  locked: boolean;             // true ⇔ source === 'env' (a recorded `localization.currency` excepted — §Resolution)
}

export interface SettingsService {
  // Resolution
  get<T = unknown>(ns: string, key: string, ctx: RequestContext): Promise<ResolvedValue<T>>;
  getNamespace(ns: string, ctx: RequestContext): Promise<Record<string, ResolvedValue>>;

  // Write (rejected if effective source='env'; a `null` clear excepted — D6)
  set(ns: string, key: string, value: unknown, scope: 'tenant'|'user', ctx: RequestContext): Promise<void>;
  setMany(ns: string, values: Record<string, unknown>, scope: 'tenant'|'user', ctx: RequestContext): Promise<void>;

  // Manifest registry
  registerManifest(manifest: SettingsManifest): void;
  listManifests(): SettingsManifest[];
  getManifest(ns: string): SettingsManifest | undefined;

  // Test actions (declared in manifest)
  runAction(ns: string, actionId: string, input: unknown, ctx: RequestContext): Promise<ActionResult>;
}
```

> **Note (2026-12-21, card [#41425](https://github.com/objectstack-ai/objectstack/issues/41425)).** The block's first comment names `settings.service.ts`. The file is `packages/services/service-settings/src/settings-service.ts`. `source` has five values, and `locked` is not equivalent to `source === 'env'`: see the Note of this date under §Resolution. This note covers the file name and `ResolvedValue` only; the method signatures beneath it are outside it. The block is left as written.

*Amended 2027-01-02 (#48395; ruling record [`8307242369`](https://github.com/objectstack-ai/objectstack/issues/48395#issuecomment-8307242369); design: [`docs/design/48395-app-settings.md`](../design/48395-app-settings.md); built by PR [#48540](https://github.com/objectstack-ai/objectstack/pull/48540)). In the block above only code registers a manifest, and a page stays while the server runs. An app package can now declare one page, and the service registers a manifest for it (`serveAppSettings`):*

- **One page for each package.** `manifest.settings` lists `toggle` and `number` settings, each with a `default` (`packages/spec/src/system/app-settings.zod.ts#AppSettingsSchema`). The other specifier types are not open to an app. The page is served while the package is registered and enabled. `unregisterManifest` takes it out, and takes out no page but an app's.
- **The platform makes the namespace from the package id**: `app_`, the id with `-` as `__` and `.` as `_`, and a closing `_` (`appSettingsNamespace`, same file). Two ids that `MANIFEST_ID_PATTERN` admits never give one namespace. A package whose namespace would pass 64 characters, the width of `sys_setting.namespace`, cannot declare settings. `registerManifest` refuses a namespace that starts with `app_`. A key's variable follows §Env override convention: `OS_APP_<ID>__<KEY>`. A key of an app has no `__`, so the closing `_` keeps the variables of two such ids apart.
- **One value for each organization.** The platform sets what the app cannot declare: scope `tenant`, `setup.access` to read the page, `setup.write` to save it, and the hub category `Apps`. Saved values stay in `sys_setting` through an update, a disable and an uninstall, and count again when the page is back.
- **A stored value is judged against the declaration of today**, on these pages only (`packages/services/service-settings/src/app-setting-value.ts#countedAppSetting`). A number outside `min` and `max`, or off the grid of `step` (counted from `min`, or from 0 without one), answers as the nearest allowed number; halfway between two, the lower one. A value of another type does not count: the next rung answers, in the end rung 4. The row is not rewritten. Such an answer carries the row's value as `outdatedValue`, while no variable pins the key. A variable's text is first made a value of the declared type. For a `number` it is the number that `Number()` reads from it, and empty or blank text is 0; text that gives no finite number is not in force here and is reported, as a number outside the limits is on every page. For a `toggle` exactly `true`, `1` or `yes` is on and every other text is off: it is in force, locks the key and is not reported, as for a toggle with a default on every page.
- **A script reads one page: that of the package that shipped it**, with `ctx.settings.read()` under the capability `settings.read` (`packages/runtime/src/sandbox/body-settings.ts#buildSettingsDoor`). The platform names the package, and the organization: the record's own in a hook, the caller's in an action, the declared one in a job. A customized action ([ADR-0146](./0146-studio-designs-setup-administers-one-editor-per-item-paired-customize-package.md) D9) reads the page of the app whose action it replaces. Any other body that no package shipped is refused. So is a read for no organization where the platform derives none ([ADR-0131](./0131-total-organization-ownership-no-null-organization-id.md) D9): it is never answered with the defaults. The door only reads.

### REST surface

| Method | Path | Body | Returns |
|---|---|---|---|
| GET  | `/api/settings`                       | — | `SettingsManifest[]` (filtered by permission) |
| GET  | `/api/settings/:namespace`            | — | `{ manifest, values: Record<key, ResolvedValue> }` |
| PUT  | `/api/settings/:namespace`            | `{ key: value, ... }` | `{ values }` (409 if any key locked-by-env, except a `null` clear) |
| POST | `/api/settings/:namespace/:actionId`  | action input | `ActionResult` |

### Env override convention

`process.env[NS_KEY]` (uppercased, dot → underscore) takes precedence (`localization.currency` excepted once the home currency is recorded — §Resolution, note of 2026-12-20). Examples:

| Manifest key | Env var |
|---|---|
| `mail.smtp_host`     | `MAIL_SMTP_HOST` |
| `mail.smtp_password` | `MAIL_SMTP_PASSWORD` |
| `feature_flags.ai_enabled` | `FEATURE_FLAGS_AI_ENABLED` |

A `settings.env-overrides.json` allow-list MAY restrict which keys are eligible — by default all are.

> **Note (2026-12-21, card [#41425](https://github.com/objectstack-ai/objectstack/issues/41425); found by the L1 review of PR [#42418](https://github.com/objectstack-ai/objectstack/pull/42418)).** `main` reads none of the three variables in the table. A key's variable is `OS_` followed by the namespace and the key joined by `_`, uppercased, with every dot and hyphen turned into `_` (`packages/services/service-settings/src/settings-service.types.ts#envKeyOf`). By that rule the table's three keys are read from `OS_MAIL_SMTP_HOST`, `OS_MAIL_SMTP_PASSWORD` and `OS_FEATURE_FLAGS_AI_ENABLED`. A variable with no `OS_` prefix pins nothing: no code in this repository reads one of those three names, and the v9 release notes record that the unprefixed names stopped being accepted (`content/docs/releases/v9.mdx`, its section 3). The sentence and the table above are left as written.

## Audit & history

Every `set()` writes:
- a row to `sys_audit_log` (`{ object: 'sys_setting', action: 'update', namespace, key, scope, actor, before, after }`)
- a history snapshot if the parent `sys_setting` row has `trackHistory: true` (off by default; opt-in per namespace)

Plaintext values for `encrypted: true` fields are **never** written to audit/history — only `'<encrypted>'` placeholder + checksum.

## Permissions

- Reading a namespace requires `manifest.permission.read` (default: `setup.access`)
- Writing requires `manifest.permission.write` (default: `setup.write`)
- `scope: 'user'` specifiers are always readable/writable by the owning user (overrides the above for that scope)

*Amended 2027-01-02 (#48395): the page of an app package takes the two defaults above, and the app can declare no others. A script's `ctx.settings.read()` does not pass this gate: the body's capability `settings.read` admits it (§Service surface, note of this date).*

## UI contract (`objectui`)

### New components

- `@object-ui/types`: `SettingsManifestSchema`, `SpecifierSchema` (mirrors server zod)
- `@object-ui/views`: `<SettingsView namespace="mail" />` — fetches `/api/settings/:ns`, renders specifiers
- `@object-ui/components`: `<EnvLockBadge source="env" />` — small chip "Locked by environment"
- `@object-ui/views`: `<SettingsHub />` — category-card landing page listing all manifests

### Render rules

1. Each `specifier.key` reuses the existing field widget keyed by `type` (no new widgets needed; `password` widget already exists).
2. `visible` expression evaluated against the in-memory namespace value map (live, reactive).
3. If `ResolvedValue.locked === true` → field is read-only + `<EnvLockBadge>`.
4. Dirty fields surface a sticky "Save changes" bar at the bottom of the page (reuse existing dirty-bar component).
5. `action-button` specifiers render as buttons in their containing group; clicking POSTs to the manifest's action endpoint and shows toast + inline status.
6. `child-pane` specifiers render as nav rows that route to `<SettingsView namespace="${child.namespace}" />`.

### Setup app integration

A new nav node type joins the existing `'object' | 'dashboard' | 'group'`:

```ts
{ id: 'nav_mail', type: 'settings', label: 'Mail Delivery',
  namespace: 'mail', icon: 'mail' }
```

`setup.app.ts` will be reorganised so the **primary nav** is settings-namespace-based (Mail, Branding, Feature flags, …) and the existing object-list entries (sys_user, sys_role, …) move under a "People & Access" group as today.

### Search & deep-linking

Because manifests are declarative metadata served from `/api/settings`, the Settings Hub indexes every `(namespace, key, label, description)` tuple. The system-wide ⌘K palette gets a "Settings" provider that links directly to `/console/setup/:ns#key`.

## Migration plan

### Phase 0 — Infrastructure (this RFC, 3-4 days)

1. **spec**: add `SettingsManifestSchema` zod + `SpecifierSchema` zod
2. **platform-objects**: add `sys_setting` object
3. **service-settings**: new package with `SettingsService` impl + REST routes + env override resolver + KMS hook
4. **service-settings**: hook into existing audit log
5. **objectui**: `<SettingsView>`, `<SettingsHub>`, `<EnvLockBadge>`, `'settings'` nav type
6. **objectui**: add settings widgets to ⌘K palette
7. **plugin-auth (Setup app)**: rewire nav to lead with settings namespaces

### Phase 1 — First three manifests (0.5-1 day each)

8. `plugin-mail` (new or under existing transport package) — `MailSettingsManifest` + `POST /test` impl with nodemailer
9. `plugin-auth` — `BrandingSettingsManifest` (logo / colours / product name)
10. `plugin-core` — `FeatureFlagsManifest` (ai_enabled, beta_*)

### Phase 2 — Long-tail (as-needed)

- `storage` (S3/OSS endpoint/bucket/key)
- `ai` (provider/api-key/model/temperature)
- `notifications` (per-channel toggles, scope=user)

### Phase 3 — Escape-hatch consolidation

Review existing `sys_oauth_application`, `sys_webhook`, `sys_two_factor` — keep as objects (they meet the escape-hatch criteria). Document the criteria in `CONTRIBUTING.md` so future plugins know when to choose manifest vs object.

## Consequences

### Positive

- **Adding a new setting type = a few lines of TS in one file.** No new table, no migration, no UI, no nav surgery, no audit wiring.
- **Uniform UX.** Every settings page looks and behaves identically — visual, keyboard, accessibility, search, dark mode, mobile.
- **Single audit funnel.** Compliance review only needs to inspect one service, not N plugin-specific code paths.
- **Env override is enforced, not advisory.** Plugins cannot bypass it because they don't query `sys_setting` directly.
- **Studio-friendly.** Manifests are pure JSON-able metadata → editable from Studio in a future iteration.
- **Plugin-friendly.** Third-party plugins get the entire settings UI for free by exporting one TS constant.
- **K/V scales horizontally.** Adding 1000 feature flags is 1000 rows, not 1000 columns.

### Negative

- **Two ways to express "settings"** (manifest vs `sys_*_config` object). Mitigation: documented escape-hatch criteria + linter that warns when a new `sys_*_config` object is added without ADR amendment.
- **Loss of relational queries on settings.** `JOIN sys_setting ON setting.key = ...` is awkward. Mitigation: most settings are read by key, not queried in bulk; the few that need it (per-user prefs already accessed by scope+user_id index) are fine via composite index.
- **Encrypted field UX is asymmetric** (write="" means "don't change"). Documented in `SettingsView`; matches `sys_environment_credential` existing behaviour.
- **Manifest evolution requires versioning thinking.** Renaming a key is a breaking change. Mitigation: `Specifier.deprecated: boolean` + `Specifier.replacedBy: string` flags planned for v2.

### Neutral

- `sys_user_preference` continues to exist for now but its semantics overlap with `sys_setting` (scope=user). A follow-up RFC will fold it into `sys_setting` after one release cycle.
- The Setup app navigation will change shape (settings-first instead of object-first). Communicated via release notes.

## Open questions (resolve before implementation)

1. **Where do manifests live?** Each plugin exports its own (preferred) — or a central `settings-registry` package (one place to find them all)? Recommendation: per-plugin, with the registry auto-discovering via plugin manifest entries.
2. **KMS provider abstraction.** Reuse `sys_environment_credential`'s existing encryption path? Likely yes — extract to shared `CryptoService`.
3. **`scope: 'project'` vs `'tenant'`** in a multi-project tenant (per ADR-0006)? Recommendation: `'tenant'` actually means "project" in project-kernel mode, "tenant" in control-plane mode — wrap behind the resolver, keep the manifest API as `tenant`.
4. **Manifest hot-reload.** Studio editing a manifest at runtime — out of scope for Phase 0, revisit after the K/V infrastructure is stable.
5. **i18n.** `label` / `description` accept `{ en: '…', zh: '…' }` map vs t() key? Match how the rest of the platform handles object labels — defer to whatever spec already chose.

## References

- `packages/platform-objects/src/identity/sys-user-preference.object.ts` — original config-resolution comment
- `packages/services/service-tenant/src/objects/sys-environment-credential.object.ts` — encrypted-creds reference impl
  *(Path note, 2026-09: historical and deliberately unlinked — the `packages/services/service-tenant/` package left this repository with the control-plane split to `objectstack-ai/cloud` (`473fce590`, 2026-05-21).)*
- `packages/spec/src/data/field.zod.ts` — existing field type catalogue
- `packages/platform-objects/src/apps/setup.app.ts` — Setup app shell
- Apple "Implementing an iOS Settings Bundle" — https://developer.apple.com/documentation/foundation/userdefaults/implementing_an_ios_settings_bundle
- Salesforce Custom Settings — https://developer.salesforce.com/docs/atlas.en-us.apexcode.meta/apexcode/cs_about.htm
- ADR-0005 (Metadata Overlay) — pattern for "schema in code, deltas in DB"
