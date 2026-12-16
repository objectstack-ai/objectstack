// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The field types as a plain array, grouped by kind, with what each kind means
 * beside it.
 *
 * Declared here (#40029, the enum twins) so a browser consumer can read the
 * types without linking zod: `./field.zod.ts` builds `FieldType` from this
 * array (`z.enum(FIELD_TYPES)`, one declaration of the values) and re-exports
 * it, so `@objectstack/spec/data` serves the SAME array
 * `@objectstack/spec/browser-safe` does, and `FieldType.options` keeps listing
 * the same types in the same order. This module is in the `./browser-safe`
 * graph, which `check:browser-reachable-entries` holds zod-free across every
 * chunk it reaches — ⛔ no `zod` import here, direct or through a relative hop.
 */

/** The values of `FieldType` (`./field.zod.ts`), in its order. */
export const FIELD_TYPES = [
  // Core Text. 'password' on a generic (non-better-auth) object is plaintext at
  // rest but masked to SECRET_MASK on read — the auth subsystem's one-way
  // hashing applies only to its own identity tables, never to an authored
  // 'password' field. Prefer 'secret' for reversible machine credentials. See
  // ADR-0100. Which types are masked on read, and the `managedBy: 'better-auth'`
  // exemption for 'password', is DECLARED in `MASKED_ON_READ_FIELD_TYPES`
  // (`./masked-field-types`) — this prose describes it, the table decides it.
  // 'url' accepts `scheme://…`, `/…`, `data:` and `blob:`, and a bare domain,
  // which every write stores with `https://` (`acme.example` →
  // `https://acme.example`) by the one rule in `./url-value`
  // (`normalizeUrlFieldValue`), shared with the Console's `UrlField`.
  'text', 'textarea', 'email', 'url', 'phone', 'password',
  // Secret — reversible, encrypted-at-rest value (DB password, API key, token).
  // UNLIKE 'password' (masked-on-read but plaintext at rest, or one-way hashed
  // inside the auth subsystem), a 'secret' is round-tripped: the engine encrypts
  // it on write via the registered ICryptoProvider, stores the ciphertext handle
  // in `sys_secret`, persists only an opaque ref on the row, and masks it on
  // read (always — `MASKED_ON_READ_FIELD_TYPES`). Fail-closed: no provider ⇒
  // writes throw rather than persist cleartext. See ADR-0100.
  'secret',
  // Rich Content
  'markdown', 'html', 'richtext',
  // Numbers
  'number', 'currency', 'percent', 
  // Date & Time
  'date', 'datetime', 'time',
  // Logic
  'boolean', 'toggle', // Toggle is a distinct UI from checkbox
  // Selection
  'select',       // Single select dropdown
  'multiselect',  // Multi select (often tags)
  'radio',        // Radio group
  'checkboxes',   // Checkbox group
  // Relational
  'lookup', 'master_detail', // Dynamic reference
  'tree',         // Hierarchical reference
  // User reference — a lookup specialized to the `sys_user` system object (person
  // picker; single, or multiple for collaborators/watchers). Stored IDENTICALLY to
  // 'lookup' (FK string column → sys_user.id; `multiple` ⇒ JSON) and resolved via the
  // same $expand machinery. The distinct type exists for modelling discoverability
  // (Studio/AI field palette), the user-search picker, and `current_user` defaults —
  // NOT a separate storage primitive. Ownership stays the existing `owner_id`
  // convention (plugin-security); a declarative `owner` is a possible future flag.
  'user',
  // Media
  'image', 'file', 'avatar', 'video', 'audio',
  // Calculated / System
  'formula', 'summary', 'autonumber',
  // Embedded structured values (stored as JSON on the parent row — no separate table / FK).
  // On an OBJECT field, `composite` / `repeater` are UNTYPED JSON containers of CMS lineage
  // (≈ Strapi component / ACF group / ACF repeater): `FieldSchema` declares no sub-field
  // member, so nothing types, labels, validates or addresses the inner keys or rows.
  // A list that needs typed columns is a CHILD OBJECT whose `master_detail` field points
  // back at the parent; a parent field group naming it edits its rows inline on the parent's form
  // (ruling 6386744473).
  // A form view's `fields` sub-rows (`ui/view.zod.ts`) are a different surface.
  'composite',    // Single embedded JSON object, untyped — no declared sub-fields
  'repeater',     // Array of embedded JSON objects, untyped — no declared sub-fields or columns
  'record',       // Name-keyed map of embedded sub-objects (Record<string, SubObject>). Insertion order = display order. Used for collections where each item has a stable machine name (e.g. object.fields). See ADR-0007.
  // Enhanced Types
  'location',     // GPS coordinates
  'address',      // Structured address
  'code',         // Code editor (JSON/SQL/JS)
  'json',         // Structured JSON data (untyped escape hatch)
  'color',        // Color picker
  'rating',       // Star rating
  'slider',       // Numeric slider
  'signature',    // Digital signature
  'qrcode',       // QR code / Barcode
  'progress',     // Progress bar
  'tags',         // Simple tag list
  // AI/ML Types
  'vector',       // Vector embeddings for AI/ML (semantic search, RAG)
] as const;
