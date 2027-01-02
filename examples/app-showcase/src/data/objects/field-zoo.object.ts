// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { cel } from '@objectstack/spec';

/**
 * Field Zoo — one field of (almost) every `FieldType` the protocol defines.
 *
 * This is a synthetic "standard" object whose only job is exhaustive
 * data-layer coverage: the {@link COVERAGE} manifest and the coverage test
 * assert that every member of `FieldTypeSchema` appears at least once across
 * the stack, and this object carries the bulk of them. Builder helpers
 * (`Field.text(...)`) are used where they exist; the remaining types are
 * declared as raw `{ type, ... }` literals (the field input is
 * `Omit<Partial<Field>, 'type'>`, so any valid type string is accepted).
 *
 * Relationship types (`lookup`, `master_detail`) point at the other showcase
 * objects so $expand has real targets; `tree` points at THIS object — a
 * `tree` field's `reference` is optional and, if given, must be the declaring
 * object (#14892), so `f_tree` is the zoo's own parent pointer.
 */
export const FieldZoo = ObjectSchema.create({
  name: 'showcase_field_zoo',
  // [ADR-0090 D1] Explicit grandfather stamp: record isolation for this demo
  // object is RLS-owned / intentionally public; without this the new secure
  // default (unset OWD => private) would owner-filter it.
  sharingModel: 'public_read_write',
  label: 'Field Zoo',
  pluralLabel: 'Field Zoo',
  icon: 'shapes',
  color: 'amber',
  description: 'One field of every supported type — exhaustive data-layer coverage.',
  // The record's picture: the record page header draws `f_image` beside the
  // title. It must name an `image` or `avatar` field of this object; anything
  // else is refused at validate/publish. Not seeded, like `showcase_task.cover`
  // (see the note in `../seed/index.ts`): a stored image value is a managed
  // `sys_file` id, so it comes from an upload, and a specimen without one shows
  // no picture rather than a placeholder.
  imageField: 'f_image',

  fields: {
    // ── Core text ───────────────────────────────────────────────────────
    name: Field.text({ label: 'Name', required: true, searchable: true, maxLength: 200, group: 'core_text' }),
    f_textarea: Field.textarea({ label: 'Textarea', group: 'core_text' }),
    f_email: Field.email({ label: 'Email', searchable: true, group: 'core_text' }),
    f_url: Field.url({ label: 'URL', group: 'core_text' }),
    f_phone: Field.phone({ label: 'Phone', group: 'core_text' }),
    // field-zoo intentionally exercises every field type, so the generic
    // `password` contract (plaintext at rest, masked on read — ADR-0100) is
    // deliberate here. Affirm it so the official example boots warning-free (#3420).
    f_password: Field.password({ label: 'Password (masked on read)', ackPlaintextMasking: true, group: 'core_text' }),
    f_secret: Field.secret({ label: 'Secret (encrypted at rest)', group: 'core_text' }),

    // ── Rich content ─────────────────────────────────────────────────────
    f_markdown: Field.markdown({ label: 'Markdown', group: 'rich_content' }),
    f_html: Field.html({ label: 'HTML', group: 'rich_content' }),
    f_richtext: Field.richtext({ label: 'Rich Text', group: 'rich_content' }),

    // ── Numbers ──────────────────────────────────────────────────────────
    f_number: Field.number({ label: 'Number', min: 0, max: 1000, group: 'numbers' }),
    f_currency: Field.currency({ label: 'Currency', min: 0, currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' }, group: 'numbers' }),
    f_percent: Field.percent({ label: 'Percent', min: 0, max: 100, defaultValue: 50, group: 'numbers' }),

    // ── Date & time ──────────────────────────────────────────────────────
    f_date: Field.date({ label: 'Date', group: 'date_time' }),
    f_datetime: Field.datetime({ label: 'Date / Time', group: 'date_time' }),
    f_time: Field.time({ label: 'Time', group: 'date_time' }),

    // ── Logic ────────────────────────────────────────────────────────────
    f_boolean: Field.boolean({ label: 'Boolean', group: 'logic' }),
    f_toggle: { type: 'toggle', label: 'Toggle', defaultValue: false, group: 'logic' },

    // ── Selection ────────────────────────────────────────────────────────
    f_select: Field.select({
      label: 'Select',
      options: [
        { label: 'Low', value: 'low', default: true, color: '#94A3B8' },
        { label: 'Medium', value: 'medium', color: '#F59E0B' },
        { label: 'High', value: 'high', color: '#EF4444' },
      ],
      group: 'selection',
    }),
    f_multiselect: {
      type: 'multiselect',
      label: 'Multi-select',
      options: [
        { label: 'Red', value: 'red' },
        { label: 'Green', value: 'green' },
        { label: 'Blue', value: 'blue' },
      ],
      group: 'selection',
    },
    f_radio: {
      type: 'radio',
      label: 'Radio',
      options: [
        { label: 'Yes', value: 'yes' },
        { label: 'No', value: 'no' },
      ],
      group: 'selection',
    },
    f_checkboxes: {
      type: 'checkboxes',
      label: 'Checkboxes',
      options: [
        { label: 'Email', value: 'email' },
        { label: 'SMS', value: 'sms' },
        { label: 'Push', value: 'push' },
      ],
      group: 'selection',
    },
    f_tags: { type: 'tags', label: 'Tags', group: 'selection' },

    // ── Relational ───────────────────────────────────────────────────────
    f_lookup: Field.lookup('showcase_account', { label: 'Lookup → Account', group: 'relational' }),
    // Multi-value reference — stores an ARRAY of account ids (JSON column).
    // Seeded from an array of natural keys, one per element (framework#3911);
    // this is the seedable half of the `multiple: true` reference surface —
    // see `f_users` below for the half that a fresh boot cannot seed.
    f_lookups: Field.lookup('showcase_account', { label: 'Lookup → Accounts (multiple)', multiple: true, group: 'relational' }),
    f_master_detail: Field.masterDetail('showcase_project', { label: 'Master-Detail → Project', required: true, group: 'relational' }),
    f_tree: { type: 'tree', label: 'Tree (self-reference)', reference: 'showcase_field_zoo', group: 'relational' },

    // ── User (lookup specialized to sys_user) ────────────────────────────
    // NOT seeded, and deliberately so: `sys_user` rows are created by SIGN-UP,
    // not by seeds (see security/seed-approval-demo.ts — "users can't be
    // seeded (they sign up)"), so on a fresh boot there is no human user for a
    // natural key to resolve against. Authoring one here would make the whole
    // showcase seed load report `success: false` on every first boot. The
    // multi-value REFERENCE mechanics these fields share are demonstrated by
    // `f_lookups` above; assign these two in the UI once you have signed up.
    f_user: Field.user({ label: 'User → sys_user (single)', group: 'user' }),
    f_users: Field.user({ label: 'Users (multiple)', multiple: true, group: 'user' }),
    f_owner: Field.user({ label: 'Owner (current_user default)', defaultValue: 'current_user', group: 'user' }),

    // ── Media ────────────────────────────────────────────────────────────
    f_image: Field.image({ label: 'Image', group: 'media' }),
    f_file: Field.file({ label: 'File', group: 'media' }),
    f_avatar: Field.avatar({ label: 'Avatar', group: 'media' }),
    f_video: { type: 'video', label: 'Video', group: 'media' },
    f_audio: { type: 'audio', label: 'Audio', group: 'media' },

    // ── Calculated / system ──────────────────────────────────────────────
    f_formula: Field.formula({
      label: 'Formula (number × percent)',
      expression: cel`(record.f_number == null ? 0 : record.f_number) * (record.f_percent == null ? 0 : record.f_percent) / 100`,
      group: 'calculated',
    }),
    // NO `summary` field here, deliberately — it is the one type this zoo
    // cannot demonstrate. A roll-up aggregates a CHILD object into its parent,
    // and the zoo is a leaf: `f_master_detail` below makes it a child of
    // `showcase_project`, and nothing is a child of the zoo. A `Field.summary`
    // with no `summaryOperations` is not a demo of the type — the engine's
    // summary index skips it, so it reads 0 forever.
    //
    // It sat here as exactly that until the ADR-0078 completeness gate flagged
    // it on its first run against a real app (#4544). Worth noting where it
    // was: in the object whose whole job is to show what each field type looks
    // like, one line below an `f_formula` that IS complete. The canonical
    // example of a roll-up in this repo computed nothing — and the rule it
    // broke was this file's own: "relationship types point at the other
    // showcase objects so they have REAL targets".
    //
    // `summary` stays covered stack-wide (`collectFieldTypes` walks every
    // object): `showcase_invoice.total` is the plain sum, and
    // `showcase_expense_report.total_amount` / `approved_amount` show the
    // `summaryOperations.filter` variant that rolls ONE child object into two
    // different totals.
    f_autonumber: Field.autonumber({ label: 'Auto Number', group: 'calculated' }),

    // ── Embedded structured values (stored as JSON on the row) ───────────
    f_composite: { type: 'composite', label: 'Composite (embedded object)', group: 'embedded' },
    f_repeater: { type: 'repeater', label: 'Repeater (embedded array)', group: 'embedded' },
    f_record: { type: 'record', label: 'Record (name-keyed map)', group: 'embedded' },

    // ── Enhanced types ───────────────────────────────────────────────────
    f_location: Field.location({ label: 'Location (GPS)', group: 'enhanced' }),
    f_address: Field.address({ label: 'Address', group: 'enhanced' }),
    // A list filters and groups by a field, not by a part of an address. So a
    // part worth filtering by gets a field of its own, which every save of the
    // address fills in and nobody types.
    f_address_country: Field.text({
      label: 'Address Country',
      valueDomain: 'iso_3166_alpha2',
      expression: cel`record.f_address.?countryCode.orValue(null)`,
      group: 'enhanced',
    }),
    f_address_city: Field.text({
      label: 'Address City',
      expression: cel`isBlank(trim(record.f_address.?city.orValue(""))) ? null : trim(record.f_address.city)`,
      group: 'enhanced',
    }),
    f_code: Field.code('json', { label: 'Code Editor', group: 'enhanced' }),
    f_json: Field.json({ label: 'JSON', group: 'enhanced' }),
    f_color: Field.color({ label: 'Color', group: 'enhanced' }),
    f_rating: { type: 'rating', label: 'Rating', max: 5, group: 'enhanced' },
    f_slider: Field.slider({ label: 'Slider', min: 0, max: 100, step: 5, group: 'enhanced' }),
    f_signature: Field.signature({ label: 'Signature', group: 'enhanced' }),
    f_qrcode: Field.qrcode({ label: 'QR / Barcode', group: 'enhanced' }),
    f_progress: { type: 'progress', label: 'Progress', min: 0, max: 100, group: 'enhanced' },

    // ── AI / ML ──────────────────────────────────────────────────────────
    // A write holds exactly `dimensions` numbers. Four keep the specimen readable;
    // a real embedding field declares its model's size, 1536 for example.
    f_vector: { type: 'vector', label: 'Embedding Vector', dimensions: 4, group: 'ai_ml' },
  },

  // ADR-0085 §5: the form, detail and drawer layout is derived from these
  // groups, so each field is placed in a named section rather than left to the
  // untitled fallback, which the field-no-consumers rule credits to no one (#32168).
  fieldGroups: [
    { key: 'core_text', label: 'Core Text' },
    { key: 'rich_content', label: 'Rich Content' },
    { key: 'numbers', label: 'Numbers' },
    { key: 'date_time', label: 'Date & Time' },
    { key: 'logic', label: 'Logic' },
    { key: 'selection', label: 'Selection' },
    { key: 'relational', label: 'Relational' },
    { key: 'user', label: 'User' },
    { key: 'media', label: 'Media' },
    { key: 'calculated', label: 'Calculated / System' },
    { key: 'embedded', label: 'Embedded Structured Values' },
    { key: 'enhanced', label: 'Enhanced Types' },
    { key: 'ai_ml', label: 'AI / ML' },
  ],
});
