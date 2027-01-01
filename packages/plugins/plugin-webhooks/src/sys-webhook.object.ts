// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { P } from '@objectstack/spec';

/**
 * Stored `triggers` text that names no trigger: empty or blank, a JSON list of
 * nothing (`[]`, `[""]`), or commas alone. The auto-enqueuer reads text by the
 * same rules (`AutoEnqueuer.parseRow`) and finds no trigger in any of them.
 */
const NO_TRIGGER_TEXT = '^[\\s,\\[\\]"]*$';

/**
 * sys_webhook — Outbound HTTP integration configuration (runtime).
 *
 * Persists a single {@link Webhook} envelope per row so administrators
 * can author, enable/disable, and edit webhook subscriptions from the
 * Studio UI without code changes. The canonical Zod schema for the
 * `definition_json` envelope lives at `@objectstack/spec/automation/webhook`.
 *
 * ## Rows are the webhooks an organization authors (ADR-0131 D2)
 * `managed_by` tells two kinds of row apart:
 *   - **admin** — created/edited directly through this object's CRUD UI.
 *   - **package** — a copy of a webhook declared in code (`defineStack({
 *     webhooks })` / `defineWebhook()`), written by the 18.0 boot seeder
 *     `bootstrapDeclaredWebhooks`. That seeder is retired: a declared webhook
 *     is read from the registry (`declared-webhooks.ts`) and no boot writes
 *     such a row any more. The ownership ceremony settles the copies an 18.0
 *     install left under a declared name before the database is certified;
 *     what stays is a row whose name no package declares, which dispatches as
 *     itself. A row holding a declared name answers as itself, and the
 *     declaration is withheld (regime C).
 *
 * One row per `name`. This plugin's {@link AutoEnqueuer} loads active rows,
 * and the declared webhooks, on boot + on `sys_webhook:changed` events, and turns matching `data.record.*`
 * events into deliveries on the shared `service-messaging` HTTP outbox
 * (ADR-0018 M3 — `sys_http_delivery`, drained by the messaging dispatcher).
 *
 * Ownership (ADR-0029 K2.a): this object is **owned by
 * `@objectstack/plugin-webhooks`** — the plugin that consumes these rows. It
 * used to live in the `@objectstack/platform-objects` monolith and be imported
 * here; the definition now lives with its owner so the plugin ships both data
 * and behavior as one unit.
 *
 * Platform-wide on purpose: every project (standalone, single-tenant,
 * cloud) can integrate with external systems (Slack, Stripe, internal
 * services) the same way.
 *
 * @namespace sys
 */
export const SysWebhook = ObjectSchema.create({
  name: 'sys_webhook',
  label: 'Webhook',
  pluralLabel: 'Webhooks',
  icon: 'webhook',
  color: 'teal',
  isSystem: true,
  managedBy: 'config',
  // Authoring a webhook from the UI requires a structured form for the
  // headers / auth / retry / payload blocks — the generic JSON textarea
  // is acceptable as a v1 until a dedicated builder lands. Re-enable
  // create/edit/delete so admins can at least toggle `active` and edit
  // simple URL/method fields without round-tripping through code.
  userActions: { create: true, edit: true, delete: true, import: false },
  // [ADR-0131 D2] A row is an organization's own subscription; a declared
  // webhook is read from the metadata registry (`declared-webhooks.ts`) and
  // writes no row. The description says so to every Setup/Studio reader, in
  // an administrator's words: a webhook declared in code (`defineStack({
  // webhooks })` / `defineWebhook()`) is the one "built into an app", and the
  // "delivery queue" is the auto-enqueuer's shared HTTP outbox.
  description: 'An outbound HTTP webhook your organization creates here or through the API. Webhooks that come built into an app are not listed here. Both kinds are sent through the same delivery queue.',
  displayNameField: 'name',
  nameField: 'name', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['name', 'object_name', 'url', 'active', 'updated_at'],

  // [#40712] The webhook's own deliveries, newest first (the child's default
  // list sort), through `sys_http_delivery.webhook_id`, the lookup the outbox
  // writes on each delivery of a stored webhook. Its title and columns are the
  // parent's to say (the FK's `relatedListColumns` retired in 19.1, #41415).
  // `'*'` keeps every other list (the record's built-in tabs) after it, in
  // default order.
  relatedLists: [
    {
      list: 'sys_http_delivery.webhook_id',
      label: 'Recent deliveries',
      columns: ['event', 'status', 'response_code', 'attempts', 'updated_at'],
    },
    '*',
  ],

  // [#40711] "Send test" on a webhook's record: one test delivery to its URL
  // through the delivery queue, so an administrator can check the receiving
  // system before a real record change fires (item 1 of the ruling on #39526).
  // The door is `POST /api/v1/webhooks/test` (`webhook-test-send.ts`); it
  // judges the caller as the redeliver door does (entitled to administer
  // webhooks) and answers the first attempt's result as an `outcome`, whose
  // copy is below. `record` only: a test is about one webhook, opened.
  actions: [
    {
      name: 'send_test',
      label: 'Send Test',
      icon: 'send',
      variant: 'secondary',
      mode: 'custom',
      locations: ['record'],
      type: 'api',
      method: 'POST',
      target: '/api/v1/webhooks/test',
      recordIdParam: 'webhookId',
      confirmText: 'Send a test delivery to this webhook\'s URL now? It carries no record, and the receiving system sees it as a test (event webhook.test).',
      outcomeMessages: {
        delivered: 'Test delivered: the receiving system answered {{ result.responseCode }}.',
        not_delivered: 'Test not delivered. See HTTP Deliveries for every attempt. Reason: {{ result.error }}',
        sending: 'Test sent, but the receiving system has not answered yet. See HTTP Deliveries for the result.',
      },
      // #40960 (ruling B, record 7636978050) — the toast tone per outcome:
      // `not_delivered` red, `sending` neutral; `delivered` stays success.
      // `error` for not delivered is the analysis' proposal the maintainer may
      // still strike for `warning` (the outbox keeps retrying a retryable miss).
      outcomeSeverity: {
        not_delivered: 'error',
        sending: 'info',
      },
      refreshAfter: false,
    },
  ],

  listViews: {
    active: {
      type: 'grid',
      name: 'active',
      label: 'Active',
      data: { provider: 'object', object: 'sys_webhook' },
      columns: ['label', 'object_name', 'url', 'method', 'active', 'updated_at'],
      filter: [{ field: 'active', operator: 'equals', value: true }],
      sort: [{ field: 'label', order: 'asc' }],
      pagination: { pageSize: 50 },
    },
    inactive: {
      type: 'grid',
      name: 'inactive',
      label: 'Inactive',
      data: { provider: 'object', object: 'sys_webhook' },
      columns: ['label', 'object_name', 'url', 'method', 'active', 'updated_at'],
      filter: [{ field: 'active', operator: 'equals', value: false }],
      sort: [{ field: 'label', order: 'asc' }],
      pagination: { pageSize: 50 },
    },
    by_object: {
      type: 'grid',
      name: 'by_object',
      label: 'By Object',
      data: { provider: 'object', object: 'sys_webhook' },
      columns: ['object_name', 'label', 'url', 'active', 'updated_at'],
      // [#24701] Ordered by the target object, not grouped on it: a group header
      // draws `object_name` as its stored API name, while the Object cell draws
      // the object's icon and label (its `object-ref` widget). No column stores
      // the label, so no grouping key could carry it. The sort keeps one
      // object's webhooks together (`sys-webhook.by-object.test.ts`).
      sort: [{ field: 'object_name', order: 'asc' }, { field: 'label', order: 'asc' }],
      pagination: { pageSize: 100 },
    },
    all_webhooks: {
      type: 'grid',
      name: 'all_webhooks',
      label: 'All',
      data: { provider: 'object', object: 'sys_webhook' },
      columns: ['label', 'object_name', 'url', 'method', 'active', 'updated_at'],
      sort: [{ field: 'label', order: 'asc' }],
      pagination: { pageSize: 50 },
    },
  },

  fields: {
    id: Field.text({ label: 'Webhook ID', required: true, readonly: true, group: 'System' }),

    name: Field.text({
      label: 'Name',
      required: true,
      maxLength: 100,
      // [#8554] "unique per organization", not bare "unique" — the bare wording
      // described the installation-wide index this card removed. The help is
      // an administrator's words (#39423): "lowercase letters, numbers and
      // underscores" is the snake_case the spec's `WebhookSchema.name` asks for.
      description:
        'A unique name for this webhook within your organization, in lowercase letters, numbers and '
        + 'underscores. It identifies the webhook in logs and the audit trail.',
      group: 'Definition',
      // Suggested from the display label on a create form until the admin edits it (ruling A on #39156).
      suggestFrom: { field: 'label', transform: 'slugify' },
    }),

    label: Field.text({
      label: 'Display Label',
      required: false,
      maxLength: 200,
      group: 'Definition',
    }),

    object_name: Field.text({
      label: 'Object',
      required: false,
      maxLength: 100,
      // Object picker (same widget as sys_sharing_rule) instead of a free-text
      // machine name. Falls back to a text input when the widget is unavailable.
      widget: 'object-ref',
      description: 'The object whose record changes send this webhook.',
      group: 'Definition',
    }),

    /**
     * [#44090] The one company whose records this webhook sends, compared with
     * the record's own `owning_company_id`. Empty: the records of every company
     * and of none, as before the field existed. A unit no record can belong to
     * is refused at save (`bindWebhookCompanyGate`). `restrict`: clearing it when
     * the company is deleted would make this webhook send every other company's
     * records to an address meant for one.
     *
     * Served `hidden`, as `owning_company_id` is: an organization with one
     * company or none has nothing to choose. The Console shows it from the
     * second company on (`applyOwningCompanyOffer`, `@object-ui/core`), and the
     * data API accepts it either way.
     *
     * ⛔ Not named `company_id`: the Console reserves that name for a tenant
     * column, and its forms neither show nor send one.
     */
    record_company_id: Field.lookup('sys_business_unit', {
      label: 'Company',
      required: false,
      hidden: true,
      deleteBehavior: 'restrict',
      // The Console's form also leaves out the top unit of a group, which no fixed filter can tell.
      widget: 'record-company-choice',
      lookupFilters: [{ field: 'kind', operator: 'eq', value: 'company' }],
      description:
        'Send only the changes of records that belong to this company, not to the companies below it. Leave it '
        + 'empty to send the changes of every record. The top unit of a group cannot be chosen.',
      group: 'Definition',
    }),

    triggers: Field.select(
      ['create', 'update', 'delete', 'bulk_update', 'bulk_delete'],
      {
        label: 'Triggers',
        required: false,
        // Multi-select instead of a hand-typed comma-separated string. Stored as
        // an array; the auto-enqueuer parser also tolerates the legacy
        // comma-separated / JSON-string forms so existing rows keep working.
        multiple: true,
        // [#4639] `bulk_*` fire on predicate writes (`multi: true`), whose
        // delivery carries `matched` instead of a record — opt-in precisely
        // because that body is a different shape. Kept in step with
        // `WebhookTriggerType` (`@objectstack/spec/automation`), which is the
        // contract the auto-enqueuer validates against. The help names the
        // `bulk_update` / `bulk_delete` options by what an administrator sees
        // (#39423), never by their stored values.
        description:
          'Which record changes send this webhook. The bulk options fire when many records are updated or '
          + 'deleted at once, and send how many records changed instead of the records themselves.',
        group: 'Definition',
      },
    ),

    url: Field.text({
      label: 'Target URL',
      required: true,
      maxLength: 2048,
      // [#39423] Not "the POST": `method` below also offers PUT, PATCH and DELETE.
      description: 'The address of the outside system that receives each delivery.',
      group: 'Definition',
    }),

    method: Field.select(
      ['POST', 'PUT', 'PATCH', 'DELETE'],
      {
        label: 'HTTP Method',
        required: true,
        // Select instead of free text. Option values are lowercased by the
        // Field.select helper (post/put/…); the auto-enqueuer upper-cases the
        // resolved method before delivery, so existing 'POST' rows and the
        // lowercase option values both normalise correctly.
        //
        // No `GET` (ADR-0049 enforce-or-remove, the spec's `WebhookSchema`
        // `method` in step): every delivery carries the event as its body, so
        // a GET webhook never delivered, and the select refusing it is what
        // refuses it at save. A row stored with `get` before the option left
        // is PARKED by the auto-enqueuer with the reason on a dead delivery
        // row (`retiredMethodParkReason`); its method is never rewritten.
        defaultValue: 'post',
        description: 'HTTP method used for the callback request',
        group: 'Definition',
      },
    ),

    description: Field.textarea({ label: 'Description', required: false, group: 'Definition' }),

    active: Field.boolean({
      label: 'Active',
      required: true,
      defaultValue: true,
      description: 'An inactive webhook sends nothing.',
      group: 'Definition',
    }),

    /**
     * [#39423] Optional. The serialised `Webhook` envelope
     * (`@objectstack/spec/automation/webhook`); of its keys only `timeoutMs`
     * (and `method`, under the row's own `method` column) is read, by
     * `AutoEnqueuer`'s row parser, which reads an absent or empty value as
     * `{}`. Every other reader (the legacy-credential door and sweep, the
     * ownership ceremony) reads absent the same way. So the column bought a
     * first-time administrator nothing but a refusal: typing `{}` passed.
     *
     * No credential is stored here: the signing secret lives in the encrypted
     * `signing_secret` column and the custom headers in the encrypted
     * `headers_secret` column (#7799 / #7986). The help says that in an
     * administrator's words; the technical names stay in this comment.
     *
     * No migration entry: ADR-0113 binds the physical NOT NULL to
     * `storage.notNull`, never to `required`, so every column the platform
     * creates is already nullable. A column a pre-ADR-0113 driver created
     * NOT NULL is now reported by the drift differ (`nullability_mismatch`,
     * `needs_confirm`, relaxed through `os migrate apply`) instead of staying
     * silent behind the old `required: true`.
     */
    definition_json: Field.textarea({
      label: 'Definition',
      required: false,
      description:
        'Optional advanced settings, written as JSON, such as the request timeout. Leave it empty to use '
        + 'the defaults. Passwords, tokens and custom headers do not belong here: use Custom Headers and '
        + 'Signing Secret.',
      group: 'Definition',
    }),

    /**
     * [#7986] Custom HTTP headers, in the engine's ENCRYPTED credential channel.
     *
     * The sibling passenger #7799 left on the blob it emptied. That card was
     * framed as "the signing secret is in cleartext" and was fixed exactly as
     * framed — but the COLUMN was the problem, and `headers` is the ordinary
     * place an `Authorization: Bearer …` goes. `definition_json` is an ordinary
     * textarea on an admin-authorable object with no restrictive
     * `enable.apiMethods` at all, so `GET /api/v1/data/sys_webhook` returned the
     * header map to every persona that can read the object, with none of the
     * retention bound that eventually ages out `sys_http_delivery`'s copies.
     *
     * The WHOLE map moves rather than the credential-looking entries, because
     * only some entries are credentials and the platform cannot tell which:
     * guessing from the header name is fail-OPEN on exactly the custom spellings
     * (`X-Acme-Token`) most likely to be one, and letting the author declare
     * which are sensitive is a change to the authoring envelope
     * (`webhook.zod.ts`) that belongs to the spec seat. See
     * `webhook-headers.ts` for the full comparison.
     *
     * Stored as the SERIALIZED map (the encrypted channel carries a string);
     * the enqueuer recovers and re-parses it server-side through
     * `engine.resolveSecretField()` when it refreshes its subscription cache,
     * on the same refresh that recovers the signing secret.
     *
     * Fail-closed by construction, the same way `signing_secret` is: with no
     * CryptoProvider the engine REFUSES the write rather than falling back to
     * cleartext, and a stored map that cannot be decrypted DROPS the
     * subscription rather than delivering it with its headers silently missing.
     */
    headers_secret: Field.secret({
      label: 'Custom Headers',
      required: false,
      // [#39423] Help in an administrator's words: "stored encrypted" is the
      // `sys_secret` channel described above.
      description:
        'Extra HTTP headers sent with every delivery, written as JSON, for example '
        + '{"Authorization": "Bearer …"}. Stored encrypted and never shown again; leave the masked value '
        + 'unchanged to keep the current headers.',
      group: 'Definition',
    }),

    /**
     * [#7799] HMAC signing key, in the engine's ENCRYPTED credential channel.
     *
     * It used to ride inside `definition_json` as cleartext, because that column
     * is where the seeder parked the whole authored envelope. `definition_json`
     * is an ordinary textarea on an admin-authorable object with no restrictive
     * `enable.apiMethods`, so `GET /api/v1/data/sys_webhook` handed the key back
     * to every persona that can read the object — and that key is the receiver's
     * ONLY proof a delivery came from us. Same exposure class as #7722's
     * per-attempt copies, minus the retention window that eventually aged those
     * out.
     *
     * `type: 'secret'` moves it onto the channel built for this: the engine
     * encrypts on write via the registered `ICryptoProvider`, stores the
     * ciphertext as a `sys_secret` row, keeps only an opaque `secret:<id>` ref
     * on this column, and returns the mask on every read path. The enqueuer
     * recovers the plaintext server-side through `engine.resolveSecretField()`
     * when it refreshes its subscription cache.
     *
     * Fail-closed by construction: with no CryptoProvider wired the engine
     * REFUSES the write rather than falling back to cleartext, so the seeder
     * skips that webhook loudly instead of re-opening the hole in a new column.
     */
    signing_secret: Field.secret({
      label: 'Signing Secret',
      required: false,
      // [#39423] Help in an administrator's words: the HMAC-SHA256 signature
      // travels in the `X-Objectstack-Signature` header, and "stored
      // encrypted" is the `sys_secret` channel described above.
      description:
        'A shared secret used to sign every delivery, so the receiving system can check that it came from '
        + 'you. Stored encrypted and never shown again; leave the masked value unchanged to keep the current '
        + 'secret.',
      group: 'Definition',
    }),

    // ── Provenance (#3461 — record-authoritative seed-not-clobber) ──
    // Mirrors sys_sharing_rule (#2909). Both columns are `readonly`: the
    // engine strips them from non-system payloads (forge/clear-proof), while
    // the provenance stamp hook writes with isSystem (as the retired 18.0 seeder
    // did). Deliberately NOT a write gate: webhooks are a first-class admin
    // authoring/tuning surface — admins may edit or deactivate a package row;
    // `customized` records that for the ownership ceremony, which settles an
    // edited copy of a declaration as a clone rather than deleting it.
    managed_by: Field.select(
      ['platform', 'package', 'admin'],
      {
        label: 'Managed By',
        required: false,
        readonly: true,
        defaultValue: 'admin',
        // [#39423] Help in an administrator's words: `package` rows are the
        // copies the retired 18.0 boot seeder wrote; a declared webhook is now
        // read from the metadata registry and writes no row.
        description:
          'Where this webhook came from: admin = created in Setup or through the API; package = a copy of a '
          + 'webhook built into an app, left behind by an older version (none are created any more); '
          + 'platform = reserved.',
        group: 'System',
      },
    ),

    customized: Field.boolean({
      label: 'Customized',
      required: false,
      readonly: true,
      defaultValue: false,
      // [#39423] Help in an administrator's words: the "upgrade" is the
      // ownership ceremony, which keeps an edited copy under a declared name
      // as a clone and deletes a pristine one.
      description:
        'Set when someone edits a webhook copied from an app (Managed By is package). During an upgrade an '
        + 'edited copy is kept as its own webhook and an unedited one is removed. Not used on other webhooks.',
      group: 'System',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),

    updated_at: Field.datetime({ label: 'Updated At', required: false, group: 'System' }),
  },

  // An active webhook with no trigger never sends anything: the auto-enqueuer
  // drops such a row with a warning only the server log shows (rule
  // `webhook/without-triggers`), while Setup lists it as active. Refused at the
  // record door, as the metadata door (`webhook/without-triggers` in
  // `validateFunctionalCompleteness`) refuses it at save and publish.
  //
  // Declared, not a hook: the engine evaluates validation rules on every write
  // path, the form and the data API alike, and a `cross_field` error attaches to
  // its first listed field, so the form shows it on Triggers.
  //
  // ⛔ The `previous` clause is what keeps old rows writable. A row stored
  // before this rule existed, active with no trigger, can still be read,
  // repaired, switched off, deleted and edited on another key; the boot's
  // secret migration updates such rows too, and must not start to fail. The
  // rule judges only the writes that MAKE the shape: an insert (`previous` is
  // null there), switching a webhook on, or clearing the triggers of an active
  // one. The same answer the metadata door gives a webhook already live.
  //
  // "No trigger" covers every stored form the auto-enqueuer reads: absent,
  // an empty list, and the older text forms when they name nothing (empty or
  // blank text, `[]`, a bare comma list). Text naming a trigger
  // (`create,update`, `["create"]`) counts as having one. The test is spelled
  // so it cannot fault on any of those forms: a rule that faults refuses the
  // write.
  validations: [
    {
      type: 'cross_field',
      name: 'active_webhook_has_trigger',
      label: 'An active webhook has at least one trigger',
      description:
        'An active webhook with no trigger never sends anything. Judged on insert, on switching a webhook on, '
        + 'and on clearing the triggers of an active one.',
      fields: ['triggers', 'active'],
      condition: P`record.active == true && (isBlank(record.triggers) || (type(record.triggers) == string && matches(record.triggers, ${NO_TRIGGER_TEXT}))) && (previous == null || previous.active != true || !(isBlank(previous.triggers) || (type(previous.triggers) == string && matches(previous.triggers, ${NO_TRIGGER_TEXT}))))`,
      severity: 'error',
      message:
        'Choose at least one trigger. An active webhook with no trigger never sends anything. '
        + 'To keep it without triggers, switch Active off.',
    },
    // [#44090] A bulk event says how many records changed and names no company,
    // so a webhook limited to one never receives it. Refused here rather than
    // left as a trigger that looks armed. Both stored forms of `triggers`: a
    // list, and the older text.
    {
      type: 'cross_field',
      name: 'company_webhook_has_no_bulk_trigger',
      label: 'A webhook limited to a company has no bulk trigger',
      description: 'A bulk event names no company, so a webhook limited to one company would never send it.',
      fields: ['triggers', 'record_company_id'],
      condition: P`!isBlank(record.record_company_id) && !isBlank(record.triggers) && (type(record.triggers) == string ? matches(record.triggers, 'bulk_') : record.triggers.exists(t, t in ['bulk_update', 'bulk_delete']))`,
      severity: 'error',
      message:
        'A webhook limited to a company cannot use the bulk triggers: a bulk change says how many records changed, '
        + 'not whose they are. Remove the bulk triggers, or leave Company empty.',
    },
  ],

  indexes: [
    // [#8554] Scope spelled EXPLICITLY (ADR-0120 D1). On a DECLARED index bare
    // `unique: true` is the positional spelling of `'global'` — the listed
    // columns verbatim — so this was an installation-wide key on a tenant-scoped
    // object. Measured live before the fix: org_jia 201 / org_yi 409
    // UNIQUE_VIOLATION on the same name / org_yi unused name 201 / org_yi's own
    // GET on the colliding name 0 rows. Webhooks are named by admins from the
    // UI, so two organizations both wanting `order_created_hook` is ordinary.
    { fields: ['name'], unique: 'organization' },
    { fields: ['object_name'] },
    { fields: ['active', 'object_name'] },
  ],

  /**
   * [#9756] The data-API exposure of this object, declared EXPLICITLY.
   *
   * ## Why the block exists
   *
   * Three cards observed that `sys_webhook` declared no `enable` block at all
   * and each named narrowing its read surface as the next step — #7799 (the
   * signing secret), #7986 (the custom headers) and #8025 option 2 (the URL) —
   * and each assumed a later one would write the line. None did. The condition
   * held not because anyone judged the full default API correct here, but
   * because the omission was never anybody's deliverable. That is the standard
   * #8025 set and #9756 quotes back: *an omission is not a decision unless
   * someone wrote it down.* This block is that decision, written down.
   *
   * ## The census the set is derived from (#9756, measured before writing)
   *
   * | consumer | reaches this object through | needs |
   * |:---|:---|:---|
   * | Setup/Studio console — `nav_webhooks` (`webhook-outbox-plugin.ts`), the four list views above, `userActions` create/edit/delete | REST `/api/v1/data/sys_webhook` — the gated data API | `get` `list` `create` `update` `delete` |
   * | Operator predicate write — "deactivate every webhook on an object" (#4639, for which `AutoEnqueuer.handleSelfHealEvent` carries a `data.records.*` branch built expressly for this gesture) | REST `updateMany` / `deleteMany`, both gated on the `bulk` primitive | `bulk` |
   * | `AutoEnqueuer` cache refresh, `stampWebhookProvenance`, `redeliver-guard`, `migrateLegacyWebhookSecrets`, the `headers_secret` write gate | `engine.find/findOne/insert/update` and lifecycle hooks — ObjectQL directly, which never consults `enable.apiMethods` | ungated: unaffected by anything declared here |
   *
   * ⇒ every primitive is required by a real, measured consumer, so the set is
   * all six. No consumer outside the admin/operator surface was found.
   *
   * ## ⛔ This narrows NOTHING — do not read it as if it did
   *
   * `resolveEffectiveApiMethods` (`@objectstack/spec/data`) seeds the
   * `unrestricted` branch with the very same `API_PRIMITIVES` set, so the six
   * primitives resolve to the operation closure the *absent* block already
   * produced. The serialized effective set (`/me/permissions`, the 405
   * `allowed` array) is byte-identical, and no route or `callData` action
   * reaches an operation whose answer differs. Only `mode` changes,
   * `unrestricted` → `restricted`.
   *
   * So the presence of this block is NOT evidence that the reachable cleartext
   * on this object was reduced. It was not, and `apiMethods` is the wrong
   * instrument for it: `url` (#8025 — won't-fix on masking, because the URL is
   * the routing key an operator must be able to see, search, sort and edit) and
   * a legacy row's un-migrated `definition_json.headers` (#7986 — no longer
   * delivered from, and refused at the write door, since
   * `webhook-legacy-cleartext.ts`; a row the boot sweep could not convert
   * still holds them until it does) are
   * both served by `get`/`list`, which is exactly what the console requires.
   * Any set that removes them removes the admin surface with them. A survey
   * that greps this file for `enable:` and stops is measuring the wrong thing;
   * #9756's report carries the census that says so.
   *
   * Contrast the sibling `sys_http_delivery` (`['get','list']`,
   * `service-messaging`), whose narrowing is real: that table is engine-owned —
   * written only by `SqlHttpOutbox` through context-less raw-engine writes,
   * never authored — so closing its write surface costs nothing. `sys_webhook`
   * is a first-class admin authoring surface. That is the whole difference, and
   * it is why the sibling's shape could not simply be copied here.
   *
   * Pinned — the census, the no-narrowing equality, and the registration-time
   * survival of every write verb — in `sys-webhook-api-exposure.test.ts`.
   */
  enable: {
    apiMethods: ['get', 'list', 'create', 'update', 'delete', 'bulk'],
  },
});

/**
 * [#40712] The link from a delivery to the webhook that sent it, as a real
 * reference, so the webhook's record lists its own deliveries (the
 * `relatedLists` entry above). `ref_id` cannot key that list: it is
 * polymorphic text (a flow id, a declared webhook's `declared:…` slot).
 *
 * It is an extension this plugin contributes to messaging's
 * `sys_http_delivery`, not a field messaging declares, because `sys_webhook`
 * exists only where this plugin is loaded, and messaging is mounted for every
 * app. A lookup into an object a deployment does not register serves no record
 * title to anyone, and the audit plugin's activity-text guard reads that as a
 * withheld field: declared on messaging's object, it refused even the platform
 * admin every activity, ledger and approval query that named no parent, in any
 * app without webhooks (dogfood battery, `activity-text-predicate`).
 *
 * Written once, at insert, by the outbox from the producer's
 * `EnqueueHttpInput.webhookId`: the auto-enqueuer and the test-send door pass
 * the stored `sys_webhook` row's id; a declared webhook has no row and a flow
 * call is no webhook, so both leave it null. `readonly`: the outbox's
 * system-context insert is the only writer. `set_null` (the default, spelled
 * out): deleting a webhook keeps its delivery history in HTTP Deliveries,
 * unlinked, until the 30-day retention ages it out.
 *
 * No backfill: earlier rows still name their webhook in `ref_id`, show in HTTP
 * Deliveries, and age out within the same 30 days, so the list fills from the
 * upgrade onward (the `event` column's precedent, #39526).
 */
export const SysHttpDeliveryWebhookLink = {
  extend: 'sys_http_delivery',
  fields: {
    webhook_id: Field.lookup('sys_webhook', {
      label: 'Webhook',
      required: false,
      readonly: true,
      deleteBehavior: 'set_null',
      description:
        'The webhook that sent this delivery. Empty for a flow call and for a webhook declared in code, '
        + 'which has no record of its own.',
    }),
  },
  // A webhook's related list, and the `set_null` walk when one is deleted.
  indexes: [{ fields: ['webhook_id'] }],
};
