// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Injected-system-column DEFINITIONS, and the [#7865] PROVENANCE derivation
 * over them — the one authoritative answer to *"is this column actually
 * provisioned by the platform?"*, readable by author-time tools.
 *
 * ## Why this lives in the spec (#8116)
 *
 * The provenance derivation landed in `@objectstack/metadata-core` (#7865 /
 * PR #8115) — structurally unreachable from `@objectstack/lint`, whose package
 * contract is *"depends on `@objectstack/spec`; never on a runtime"*. So an
 * author writing `record.owner_id` in an expression, view filter or highlight
 * on an ADR-0015 `external` object got a clean lint pass, and the failure
 * surfaced at query time, silently, on the default dev dialect (constant-false:
 * HTTP 200, zero rows, no error).
 *
 * The maintainer ruling on #8116 (2026-08-12) is option 1: sink the derivation
 * into the contract package rather than grant lint an exception to its
 * no-runtime rule — the exception would outlive its reason and become precedent
 * for the next runtime import. Every input here is a document-declared key
 * (`external`, `fields`, the `resolveInjectedSystemColumns` plan inputs), so
 * the derivation is spec-representable with no runtime dependency, exactly like
 * the WHICH-half derivation it sits beside.
 *
 * This is the WHAT-half move #3786 anticipated, scoped to the provenance
 * predicate and the definition tables it reads. The division of ownership is
 * now: **this module declares WHICH columns exist per object
 * (`injected-system-columns.ts`) and WHAT each one looks like (the tables
 * below); the runtime keeps the INJECTION** — `applySystemFields`
 * (`@objectstack/objectql`) spreads these tables at registration, and the
 * served-document injection/strip pair (#6562) stays in
 * `@objectstack/metadata-core`, which re-exports everything moved here so no
 * downstream import changes (#8116's "nothing downstream breaks" fence).
 *
 * Everything in this module is tolerant of bare / un-parsed metadata records
 * (same contract as `resolveInjectedSystemColumns`), so every consumer can call
 * it, including on input that has not been through Zod.
 */

import { AUDIT_PROVENANCE_FIELDS, type AuditProvenanceField } from './field-group-layout';
import { resolveInjectedSystemColumns, SYNC_PROVENANCE_COLUMNS, type SyncProvenanceColumn } from './injected-system-columns';
import { SystemFieldName } from '../system/constants/system-names';

/**
 * Column definitions for the audit-provenance family, keyed by
 * {@link AUDIT_PROVENANCE_FIELDS} — the canonical declaration of WHICH columns
 * exist (#3786). This table owns WHAT each column looks like.
 *
 * The `satisfies` clause is the sync mechanism: a name added to the tuple
 * without a definition here — or a definition for a name the tuple dropped —
 * is a compile error, not a silently diverging copy.
 *
 * Moved from `@objectstack/objectql`'s registry to `@objectstack/metadata-core`
 * by #6562 (so the `/meta` read path could reach it) and from there to the spec
 * by #8116 (so author-time tools can reach the provenance derivation below);
 * see the module header for the ruling. The subset of these keys that is forced
 * over a *declared* audit field lives with `applyAuditFieldGovernance`
 * (`@objectstack/metadata-core`), unchanged.
 */
export const AUDIT_FIELD_DEFS = {
  created_at: {
    type: 'datetime',
    label: 'Created At',
    required: false,
    readonly: true,
    system: true,
    description: 'Timestamp when the record was created (auto-populated by the driver).',
  },
  created_by: {
    type: 'lookup',
    reference: 'sys_user',
    label: 'Created By',
    required: false,
    readonly: true,
    system: true,
    description: 'User who created the record (populated when an authenticated session is present).',
  },
  updated_at: {
    type: 'datetime',
    label: 'Last Modified At',
    required: false,
    readonly: true,
    system: true,
    description: 'Timestamp of the most recent modification (auto-populated by the driver).',
  },
  updated_by: {
    type: 'lookup',
    reference: 'sys_user',
    label: 'Last Modified By',
    required: false,
    readonly: true,
    system: true,
    description: 'User who last modified the record (populated when an authenticated session is present).',
  },
} satisfies Record<AuditProvenanceField, Record<string, unknown>>;

/**
 * `organization_id` — THE tenant scope anchor, in its **authorable** shape.
 *
 * Spread verbatim by `applySystemFields` — nothing is layered on top of it.
 * (#6810 removed the `indexed: opts.multiTenant` that used to be; the tenant
 * index is declared in the object's `indexes[]` instead.)
 *
 * ADR-0131 D1: the column is NOT NULL, and nothing here says so on purpose
 * (ruling record 6269955919 on the v18 epic, ② A). The SQL driver creates a
 * fresh table's tenant column NOT NULL by itself, the organization-ownership
 * ceremony tightens an upgraded one, and the schema differ reads the column's
 * nullability as theirs, never as drift — so this shape keeps `required:
 * false` and no `storage`.
 */
export const TENANT_SCOPE_FIELD_DEF: Readonly<Record<string, unknown>> = {
  type: 'lookup',
  reference: 'sys_organization',
  label: 'Organization',
  required: false,
  hidden: true,
  readonly: true,
  system: true,
  description:
    'Tenant scope (stamped on insert by org-scoping; never NULL — a write that names no organization is refused).',
};

/**
 * `owner_id` — the canonical reassignable owner. `system: true` marks it
 * platform-provided (so tooling/migrations recognise it), but — unlike the audit
 * `*_by` lookups — it is NOT `readonly`: ownership is transferable, so it stays
 * editable in forms and assignable via the API. SecurityPlugin auto-stamps it to
 * the acting user on insert when left NULL.
 */
export const OWNER_FIELD_DEF: Readonly<Record<string, unknown>> = {
  type: 'lookup',
  reference: 'sys_user',
  label: 'Owner',
  required: false,
  readonly: false,
  system: true,
  description:
    'Record owner (auto-stamped to the creating user on insert; reassignable). ' +
    'Drives owner-scoped views, reports and notifications.',
};

/**
 * [ADR-0117] `owning_company_id` — the company a record belongs to: a business
 * unit of kind `company`, or empty. Shaped after `organization_id`; why each of `readonly` / `hidden` /
 * `required` is set so stays at the injection site in `@objectstack/objectql`'s
 * `applySystemFields`. The values are written by its `owning-company-stamp.ts`.
 */
export const OWNING_COMPANY_FIELD_DEF: Readonly<Record<string, unknown>> = {
  type: 'lookup',
  reference: 'sys_business_unit',
  label: 'Owning Company',
  required: false,
  // `restrict`, not the lookup default `set_null`: a company that records belong
  // to is not deleted (`409 DELETE_RESTRICTED`, naming the object, and the count
  // only to a caller whose own read returns those rows). Under `set_null` the
  // delete would answer 200 and empty the company of every record that named it.
  // A unit no longer in use is switched off.
  deleteBehavior: 'restrict',
  hidden: true,
  readonly: true,
  system: true,
  description:
    'The company this record belongs to: a business unit of kind company, or empty. Written when the record is ' +
    'created and not changed by an edit (ADR-0117).',
};

/**
 * [ADR-0142 D3] `queue` — the ownership queue a record sits in while its
 * `owner_id` is empty, and its home queue once an owner takes it. A text
 * column holding a queue MACHINE NAME, not a lookup: a declared queue is a
 * catalog item with no row to point at, and an organization's `sys_queue` row
 * is referenced by the same name.
 *
 * Shaped after `owner_id`, not after `organization_id`: `readonly: false`,
 * because claim, release and move are ordinary writes the ownership gate
 * adjudicates (and an assignment rule stamps it as the platform). `hidden:
 * true`, because a free-text box for a machine name on every user-owned
 * object's default layout would invite exactly the typo the gate refuses with
 * `QUEUE_NOT_FOUND`; a Console renders the queue through its own picker.
 */
export const QUEUE_FIELD_DEF: Readonly<Record<string, unknown>> = {
  type: 'text',
  label: 'Queue',
  required: false,
  hidden: true,
  readonly: false,
  system: true,
  description:
    'Ownership queue (a queue machine name). With no owner the record sits in this queue for its members to ' +
    'claim; with an owner it is the home queue a release returns the record to.',
};

/**
 * [ADR-0153 D4] The six sync-in provenance columns of a `managedBy: 'synced'`
 * object, keyed by {@link SYNC_PROVENANCE_COLUMNS} (the `satisfies` clause is
 * the sync, as on {@link AUDIT_FIELD_DEFS}).
 *
 * `readonly: true` and `system: true`: the pull, which writes as the system,
 * is their only writer, and the engine refuses any other write that names one
 * whatever its context. `hidden: true`: they are the kernel's operational
 * record of a copy, readable and filterable wherever the row is, never a
 * field a default layout needs. Text, not lookups: a run record is swept on
 * its own retention window and must never cascade into data.
 */
export const SYNC_PROVENANCE_FIELD_DEFS = {
  _sync_source: {
    type: 'text',
    label: 'Sync Source',
    required: false,
    hidden: true,
    readonly: true,
    system: true,
    description: 'The mapping whose pull wrote this row (ADR-0153 D4). Written by the pull only.',
  },
  _sync_external_id: {
    type: 'text',
    label: 'Sync External ID',
    required: false,
    hidden: true,
    readonly: true,
    system: true,
    description:
      "The row's key in the source, as text: the value the mapping writes to its upsertKey field (the source value "
      + 'for a plain copy), or for a key of several fields a JSON array of those values in upsertKey order '
      + '(ADR-0153 D4). Written by the pull only.',
  },
  _sync_pulled_at: {
    type: 'datetime',
    label: 'Sync Pulled At',
    required: false,
    hidden: true,
    readonly: true,
    system: true,
    description: 'When a pull last wrote this row (ADR-0153 D4). Written by the pull only.',
  },
  _sync_run_id: {
    type: 'text',
    label: 'Sync Run',
    required: false,
    hidden: true,
    readonly: true,
    system: true,
    description:
      'The sys_sync_run row of the pull that last wrote this row, as text, never a lookup (ADR-0153 D4, D7). '
      + 'Not written by a pull that keeps no run record (no run ledger is composed): empty on a row such a pull '
      + 'created, and left as it was on a row it updated. Written by the pull only.',
  },
  _sync_deleted_at: {
    type: 'datetime',
    label: 'Sync Deleted At',
    required: false,
    hidden: true,
    readonly: true,
    system: true,
    description:
      'When a pull found this row deleted at the source (ADR-0153 D3): gone from a complete full read, or carrying '
      + "the source's deletedField value. Cleared when a later pull reads the row again; empty under deletePolicy "
      + "'ignore'. Written by the pull only.",
  },
  _sync_source_package: {
    type: 'text',
    label: 'Sync Source Package',
    required: false,
    hidden: true,
    readonly: true,
    system: true,
    description:
      "The package that holds the mapping in _sync_source, or '_env' for a mapping no package holds (ADR-0153 D4, "
      + 'ADR-0150 D8). Two packages may each hold a mapping of one name. Empty on a row last written before this '
      + 'column existed. Written by the pull only.',
  },
} satisfies Record<SyncProvenanceColumn, Record<string, unknown>>;

/**
 * The injected columns THIS object carries, as `name -> definition`.
 *
 * Gated entirely by {@link resolveInjectedSystemColumns} — every opt-out row
 * (`systemFields: false`, `managedBy: 'better-auth'`, `systemFields.audit:
 * false`, `tenancy.enabled: false`, the per-tier `ownership` table) is answered
 * there and re-derived nowhere. `id` is deliberately absent although the plan
 * reports it: the primary key is provisioned by the DRIVER
 * (`table.string('id').primary()`), not by the injection pass, so no object
 * document declares it and neither `/meta` exit serves it.
 *
 * Tolerant of bare / un-parsed metadata records, the same contract the plan
 * itself carries.
 */
export function injectedSystemColumnDefs(def: unknown): Record<string, Readonly<Record<string, unknown>>> {
  const plan = resolveInjectedSystemColumns(def);
  const defs: Record<string, Readonly<Record<string, unknown>>> = {};
  if (plan.tenant) defs[SystemFieldName.ORGANIZATION_ID] = TENANT_SCOPE_FIELD_DEF;
  if (plan.audit) for (const name of AUDIT_PROVENANCE_FIELDS) defs[name] = AUDIT_FIELD_DEFS[name];
  if (plan.owner) defs[SystemFieldName.OWNER_ID] = OWNER_FIELD_DEF;
  if (plan.owningCompany) defs[SystemFieldName.OWNING_COMPANY_ID] = OWNING_COMPANY_FIELD_DEF;
  if (plan.queue) defs[SystemFieldName.QUEUE] = QUEUE_FIELD_DEF;
  if (plan.sync) for (const name of SYNC_PROVENANCE_COLUMNS) defs[name] = SYNC_PROVENANCE_FIELD_DEFS[name];
  return defs;
}

/**
 * Is this field definition byte-for-byte the platform's own — i.e. a column the
 * INJECTION put there, not something the author wrote?
 *
 * Shallow by construction: every value in the tables above is a primitive, so a
 * key-count check plus strict per-key equality is exact. A nested or extra key
 * therefore fails the comparison, and failure means "the author's field" — the
 * conservative direction, since `stripInjectedSystemColumns`
 * (`@objectstack/metadata-core`) only ever removes what matches. A declared
 * `owner_id` carrying the author's own label survives; one that happens to be
 * identical to the platform definition is removed and re-injected identically,
 * which is a no-op by inspection.
 *
 * Exported (it was private to `metadata-core` before #8116) because two
 * consumers on two sides of the package boundary need the SAME identity
 * verdict: the #4326 round-trip strip in `@objectstack/metadata-core`, and
 * {@link resolveInjectedColumnProvenance} below. It is also the convergence
 * target for the hand-rolled `equalsShippedDef` copies the #7865 ruling lists.
 * plugin-sharing's is gone (it reads {@link isOwnerAnchorUnprovable} now), so
 * plugin-security's is the one left, to converge when next touched.
 */
export function isInjectedColumnDefinition(
  value: unknown,
  def: Readonly<Record<string, unknown>>,
): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length !== Object.keys(def).length) return false;
  for (const key of keys) if (rec[key] !== def[key]) return false;
  return true;
}

// ---------------------------------------------------------------------------
// [#7865] Injected-column PROVENANCE — the one authoritative answer to
// "is this column actually provisioned by the platform?"
// ---------------------------------------------------------------------------

/**
 * [#7865] Does the platform provision storage for this object's schema?
 *
 * `false` exactly when the object carries an ADR-0015 `external` binding: the
 * remote database owns the schema, `Engine.syncObjectSchema` returns early and
 * issues no DDL, and `SqlDriver.registerExternalObject` is DDL-free by design.
 * This is the same `external != null` predicate `syncObjectSchema` routes a
 * federated object by — ONE spelling of "this schema is the remote's", exported
 * so consumers stop re-spelling it (`isFederated` in `Engine.buildDriverOptions`
 * / PR #7833 and `isFederatedObject` in plugin-security / PR #7859 are the two
 * existing hand-rolled copies; both converge here when next touched, per the
 * 2026-08-12 maintainer ruling on #7865).
 *
 * Tolerant of bare / un-parsed metadata records, like everything in this module.
 */
export function platformProvisionsStorage(def: unknown): boolean {
  if (!def || typeof def !== 'object' || Array.isArray(def)) return true;
  return (def as { external?: unknown }).external == null;
}

/**
 * [ADR-0117] Is `def`, found under `owning_company_id`, the platform's own
 * column coming back on a served or stored document? Read by its kind, not by
 * every key as {@link isInjectedColumnDefinition} does: a stored document may
 * carry the column as another version described it, and the registry puts the
 * current definition in its place.
 */
export function isPlatformOwningCompanyColumn(def: unknown): boolean {
  if (!def || typeof def !== 'object' || Array.isArray(def)) return false;
  const { type, reference, system } = def as { type?: unknown; reference?: unknown; system?: unknown };
  return type === 'lookup' && reference === 'sys_business_unit' && system === true;
}

/**
 * The description every version that added `owning_business_unit_id` (17.0.0 to
 * 19.0.0) gave the column, word for word.
 */
const WITHDRAWN_OWNING_BUSINESS_UNIT_DESCRIPTION =
  'Record-level business-unit ownership (ADR-0117 D1). Server-stamped scope anchor; ' +
  'NULL until the stamping middleware lands.';

/**
 * [ADR-0117] Is `def`, found under `owning_business_unit_id`, the column an
 * earlier version of the platform added, coming back on a document that version
 * served (a Studio tab opened before the upgrade and saved after it)? The
 * platform adds the column to no object any more
 * ({@link resolveInjectedSystemColumns}), so nothing compares it with a current
 * definition: this is the whole of what is remembered of it.
 *
 * Read by its marks, not by every key: the label was served translated, and
 * `deleteBehavior` differed between versions. The description was the same in
 * every released version and none of them translated it, so an author's own field of this name
 * is never taken for the platform's, unless it is a copy of it.
 */
export function isWithdrawnOwningBusinessUnitColumn(def: unknown): boolean {
  if (!def || typeof def !== 'object' || Array.isArray(def)) return false;
  const { type, reference, system, description } = def as Record<string, unknown>;
  return type === 'lookup' && reference === 'sys_business_unit' && system === true
    && description === WITHDRAWN_OWNING_BUSINESS_UNIT_DESCRIPTION;
}

/**
 * [ADR-0117] Does the object declare a field of its own under the name
 * `owning_company_id`, where the platform writes each record's company in the
 * column of that name? Such a declaration is refused, at parse and at
 * registration. Everywhere else the name is the author's: on an object the
 * platform adds no such column to (an `ownership` other than `'user'`, a
 * managed table), and on an `external` object, whose columns are the remote's.
 * Tolerant of an unparsed definition.
 */
export function declaresOwnOwningCompanyColumn(object: unknown): boolean {
  if (!object || typeof object !== 'object' || Array.isArray(object)) return false;
  const { fields } = object as { fields?: unknown };
  if (!fields || typeof fields !== 'object') return false;
  if (!Object.prototype.hasOwnProperty.call(fields, SystemFieldName.OWNING_COMPANY_ID)) return false;
  return !isPlatformOwningCompanyColumn((fields as Record<string, unknown>)[SystemFieldName.OWNING_COMPANY_ID])
    && platformProvisionsStorage(object)
    && resolveInjectedSystemColumns(object).owningCompany;
}

/** [ADR-0117] What every refusal of such a field says. `subject` starts the sentence, e.g. "Object `invoice`". */
export function owningCompanyColumnReserved(subject: string): string {
  return (
    `${subject} declares a field named \`${SystemFieldName.OWNING_COMPANY_ID}\`. The platform adds that column ` +
    'itself and writes in it the company each record belongs to when the record is created, so an app cannot ' +
    'declare it. Rename the field (for example `selling_company`) and copy its data. To choose which related ' +
    "record gives a new record its company, declare `owningCompany: { inheritFrom: ['sales_order'] }`."
  );
}

const WRITES_COMPANY_WHERE =
  "It does so where a record has a user owner (`ownership: 'user'`, the default) and the platform stores the table.";

/** One `unique: 'company'` that no key can enforce: where it stands, and what its refusal says. */
export interface CompanyUniqueWithoutCompany {
  /** `['fields', <name>, 'unique']` or `['indexes', <i>, 'unique']`, in the body that declares it. */
  readonly path: readonly [('fields' | 'indexes'), string | number, 'unique'];
  /** The whole refusal: {@link verdict}, why, then {@link remedy}. */
  readonly message: string;
  readonly verdict: string;
  readonly remedy: string;
}

/**
 * [ADR-0120, note of 2026-12-27 under D1] The `unique: 'company'` declarations
 * of `declaring` on an object whose records the platform writes no company on.
 * Empty where the object has the column `owning_company_id` with storage behind
 * it: an `ownership: 'user'` object, which is the default, that is not managed,
 * not `systemFields: false` and not `external`.
 *
 * `declaring` is the object's own body, or an extension's judged against the
 * object it extends: an extension's text does not say what that object is.
 *
 * ⛔ Never a fallback to another scope. The organization part of a key falls
 * away on an object without an organization; the company part does not, because
 * the author asked for a comparison this object cannot make.
 *
 * Tolerant of an unparsed definition.
 */
export function companyUniqueWithoutCompany(
  object: unknown,
  declaring: unknown = object,
  subject?: string,
): CompanyUniqueWithoutCompany[] {
  if (!object || typeof object !== 'object' || Array.isArray(object)) return [];
  if (!declaring || typeof declaring !== 'object' || Array.isArray(declaring)) return [];
  const { fields, indexes } = declaring as { fields?: unknown; indexes?: unknown };
  const found: Array<{ path: CompanyUniqueWithoutCompany['path']; where: string }> = [];
  const asksCompany = (entry: unknown): boolean =>
    !!entry && typeof entry === 'object' && (entry as { unique?: unknown }).unique === 'company';
  if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
    for (const [name, def] of Object.entries(fields)) {
      if (asksCompany(def)) found.push({ path: ['fields', name, 'unique'], where: `field \`${name}\`` });
    }
  }
  if (Array.isArray(indexes)) {
    indexes.forEach((index: unknown, i) => {
      if (!asksCompany(index)) return;
      const listed = (index as { fields?: unknown }).fields;
      const columns = Array.isArray(listed) ? listed.map(String).join(', ') : '';
      found.push({ path: ['indexes', i, 'unique'], where: `the index on (${columns})` });
    });
  }
  if (found.length === 0) return [];
  if (resolveInjectedSystemColumns(object).owningCompany && platformProvisionsStorage(object)) return [];
  const name = (object as { name?: unknown }).name;
  const who = subject ?? `Object \`${typeof name === 'string' ? name : '<unnamed>'}\``;
  const remedy = "Declare `unique: 'organization'` (one holder per organization), or make the records user-owned.";
  return found.map(({ path, where }) => {
    const verdict =
      `${who} declares \`unique: 'company'\` on ${where}, but the platform writes no company on that object's records.`;
    return { path, verdict, remedy, message: `${verdict} ${WRITES_COMPANY_WHERE} ${remedy}` };
  });
}

/**
 * [#7865] Provenance verdict for one column on one object document — the
 * machine-readable marker the 2026-08-12 maintainer ruling ordered (direction
 * B: keep injecting, mark the injected anchors), in its API spelling.
 *
 *  - `'injected-provisioned'` — the platform's own injected anchor, with real
 *    storage behind it: the object's storage is platform-provisioned, so the
 *    column exists in the table exactly as registered.
 *  - `'injected-unprovisioned'` — **the marker**: the platform's own injected
 *    anchor on an object the platform provisions NO storage for (ADR-0015
 *    `external`). The column exists in the registered schema and nowhere else;
 *    a predicate over it can never resolve — on SQLite it degrades to a string
 *    literal and the query goes constant-false (HTTP 200, zero rows, no error).
 *  - `'author'` — the author declared this field; the platform makes no storage
 *    claim about it. On a local object it is provisioned like any declared
 *    field; on a federated object it maps a remote column the author vouches
 *    for. Consumers must treat it as REAL — a federated object may legitimately
 *    expose a real remote `organization_id`, and its tenant wall must keep
 *    working (#7859's recorded reasoning).
 *  - `'absent'` — not a column the injection provides on this object, and not
 *    declared either. (Note `id` always answers `'absent'`: the primary key is
 *    the DRIVER's, not this pass's — `resolveInjectedSystemColumns` reports it
 *    as addressable, but no injected definition exists for it, and on a
 *    federated object the remote's own primary key backs it via the binding.)
 *
 * ## Why an exported derivation and NOT a `provisioned: false` key in the data
 *
 * The ruling's literal illustration ("`provisioned: false` or an equivalent")
 * cannot land as a key on the injected field definitions without moving
 * surfaces the ruling fenced off, so this API is the equivalent:
 *
 *  1. `FieldSchema` is `strictObject` — an undeclared key on a served document
 *     is rejected BY NAME, and `/meta` serves the post-injection document, so
 *     the key would stamp `_diagnostics: { valid: false }` on every federated
 *     object (the exact #6810 defect, closed once already). Declaring the key
 *     instead would make it AUTHORABLE, handing authors a switch that turns
 *     their own tenant wall off — the shape plugin-security's
 *     `federated-phantom-anchors.ts` records as deliberately rejected.
 *  2. Three consumers read the anchor definitions by EXACT identity — the
 *     #4326 round-trip strip (`stripInjectedSystemColumns`,
 *     `@objectstack/metadata-core`), the #7859 Layer-0 guard
 *     (`equalsShippedDef`, key-count strict), and the stored-vs-shipped no-op
 *     check in {@link isInjectedColumnDefinition}'s doc. A new key on the
 *     external-object anchors flips every one of them from "the platform's
 *     anchor" to "the author's field" — for the Layer-0 guard that re-emits the
 *     phantom tenant predicate, resurrecting the measured zero-rows defect this
 *     family of fixes closed.
 *  3. The #7865 fence: the marker must not change what any consumer accepts.
 *     This derivation changes no document byte anywhere — registered, served,
 *     stored — which is what makes the three no-regression proofs exact.
 *
 * ## Convergence map (opportunistic, per the ruling — NOT rewritten here)
 *
 *  - #7833 (engine): `isFederated` ⇒ `!platformProvisionsStorage(schema)`.
 *  - #7859 (plugin-security): `hasPhantomTenantAnchor(schema)` ⇒
 *    `resolveInjectedColumnProvenance(schema, 'organization_id') === 'injected-unprovisioned'`.
 *  - #7858 (plugin-sharing): the `owner_id` twin of #7859, with one arm the
 *    tenant guard has no counterpart for. Since #27425 the owner question is
 *    "is an owner provable from declared metadata?", and an
 *    `external.columnMap` entry targeting `owner_id` is a declaration too, so
 *    `hasPhantomOwnerAnchor(schema)` ⇒ {@link isOwnerAnchorUnprovable} — the
 *    provenance verdict plus that arm — not the bare verdict. Lint's
 *    `hasUnprovableOwnerAnchor` reads the same function, and its
 *    `security-external-owner-unmapped` wording reads
 *    {@link externalColumnMapTargets}.
 *  - #8116 (lint): the author-time consumer this module moved to the spec for —
 *    expression / semantic-role validation reads the marker and warns.
 *
 * ## Fail direction
 *
 * Any mismatch — an extra key, a stamped default, an unrecognisable shape —
 * answers `'author'`: the consumer keeps enforcing exactly as it does today.
 * Toward isolation, never toward exposure; the same direction the #7859 guard
 * documents.
 *
 * Accepts both registered `fields` shapes (record and array); the array shape's
 * extra `name` key is excluded from the identity comparison, exactly as the
 * #7859 guard excludes it, so both shapes reach the same verdict.
 */
export type InjectedColumnProvenance =
  | 'author'
  | 'injected-provisioned'
  | 'injected-unprovisioned'
  | 'absent';

/** See {@link InjectedColumnProvenance} — the verdict, and the doc, live together. */
export function resolveInjectedColumnProvenance(
  def: unknown,
  column: string,
): InjectedColumnProvenance {
  const injectedDef = injectedSystemColumnDefs(def)[column];
  const declared = readDeclaredFieldDef(def, column);
  if (injectedDef === undefined) {
    return declared.present ? 'author' : 'absent';
  }
  // Absent from the document ⇒ the injection provides it at registration
  // (pre-injection input); identical to the platform's definition ⇒ the
  // injection wrote it (post-injection input), or the author typed a
  // byte-identical copy — indistinguishable and semantically equivalent, the
  // same reasoning `stripInjectedSystemColumns` records. Anything else —
  // including a present-but-unrecognisable value — is the author's field (the
  // fail direction above).
  const isPlatformAnchor =
    !declared.present ||
    (declared.def !== undefined && isInjectedColumnDefinition(declared.def, injectedDef));
  if (!isPlatformAnchor) return 'author';
  return platformProvisionsStorage(def) ? 'injected-provisioned' : 'injected-unprovisioned';
}

/**
 * [#7865] The injected columns this object carries with NO storage behind them
 * — the enumerable form of the marker. Empty for every object whose storage
 * the platform provisions, and for a federated object exactly the injected
 * anchors whose registered definition is the platform's own (an
 * author-declared column of the same name is the author's and is excluded, in
 * both `fields` shapes). Order follows {@link injectedSystemColumnDefs}.
 */
export function unprovisionedInjectedColumns(def: unknown): string[] {
  if (platformProvisionsStorage(def)) return [];
  return Object.keys(injectedSystemColumnDefs(def)).filter(
    (name) => resolveInjectedColumnProvenance(def, name) === 'injected-unprovisioned',
  );
}

/**
 * [#27425] Does this object's ADR-0015 `external.columnMap` (remote column →
 * local field) map some remote column onto `field`? The author naming which
 * remote column backs a local field — a declaration, read off the document
 * like every input in this module. Whether a driver honours it is the driver's
 * (the built-in SQL drivers apply the map; a plugin driver must return the
 * field itself), so a consumer judging a WRITE path reads this as a fact about
 * the document, never as proof the column is served.
 *
 * Tolerant of bare / un-parsed metadata records: anything that is not a plain
 * `external` object carrying a plain `columnMap` object answers `false`.
 */
export function externalColumnMapTargets(def: unknown, field: string): boolean {
  if (!def || typeof def !== 'object' || Array.isArray(def)) return false;
  const external = (def as { external?: unknown }).external;
  if (!external || typeof external !== 'object' || Array.isArray(external)) return false;
  const columnMap = (external as { columnMap?: unknown }).columnMap;
  if (!columnMap || typeof columnMap !== 'object' || Array.isArray(columnMap)) return false;
  return Object.values(columnMap as Record<string, unknown>).includes(field);
}

/**
 * [#27425] Is NO owner provable for this object from its declared metadata —
 * the one reader of "can record-level ownership scope this object at all?"
 *
 * `true` exactly when `owner_id` is the platform's injected anchor with no
 * storage behind it (`resolveInjectedColumnProvenance(def, 'owner_id') ===
 * 'injected-unprovisioned'`) AND no `external.columnMap` entry targets
 * `owner_id` ({@link externalColumnMapTargets}). Either declaration — a
 * declared `owner_id` field, or a map entry naming the remote column that
 * carries it — is the author vouching for an owner; with neither, a predicate
 * over `owner_id` can only be answered by a driver's accident. Record sharing
 * then admits no row by ownership below `org` (plugin-sharing
 * `hasPhantomOwnerAnchor`), and lint warns on owner-scoped models.
 *
 * Deliberately NOT folded into {@link resolveInjectedColumnProvenance}: a
 * `columnMap` entry does not change WHO wrote the `owner_id` field — the
 * registered definition is still the platform's — and a consumer judging the
 * write gates (lint `security-external-owner-unmapped`) needs exactly that
 * distinction, because on a plugin driver the map is not applied and the
 * declared field is what holds. Provenance answers "who wrote the column";
 * this answers "is an owner provable", and only the owner anchor asks it.
 *
 * Fail direction: `true` narrows (no owner predicate, no row by ownership),
 * `false` keeps ordinary owner scoping, which on a column the remote lacks
 * matches no row or raises (Postgres and MySQL raise on the unknown column,
 * SQLite matches no row); neither widens to every row.
 */
export function isOwnerAnchorUnprovable(def: unknown): boolean {
  if (externalColumnMapTargets(def, SystemFieldName.OWNER_ID)) return false;
  return resolveInjectedColumnProvenance(def, SystemFieldName.OWNER_ID) === 'injected-unprovisioned';
}

/**
 * Read one declared field definition off either `fields` shape — the record
 * shape (`fields: { organization_id: {...} }`) or the array shape
 * (`fields: [{ name: 'organization_id', ... }]`). The array element's `name`
 * key duplicates what the record shape expresses as the map key, so it is
 * removed before the identity comparison — the same exclusion the #7859
 * guard's `equalsShippedDef` applies, for the same reason: both shapes must
 * reach the same verdict about the same column.
 *
 * `present` distinguishes "the document does not mention this column" (the
 * injection provides it) from "the document mentions it in a shape this module
 * cannot read" (the author's — {@link resolveInjectedColumnProvenance}'s fail
 * direction requires the two to answer differently).
 */
function readDeclaredFieldDef(
  doc: unknown,
  name: string,
): { present: boolean; def?: Record<string, unknown> } {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { present: false };
  const fields = (doc as { fields?: unknown }).fields;
  if (Array.isArray(fields)) {
    const found = fields.find(
      (f) => !!f && typeof f === 'object' && (f as { name?: unknown }).name === name,
    );
    if (found === undefined) return { present: false };
    const copy = { ...(found as Record<string, unknown>) };
    delete copy.name;
    return { present: true, def: copy };
  }
  if (!fields || typeof fields !== 'object') return { present: false };
  const value = (fields as Record<string, unknown>)[name];
  if (value === undefined) return { present: false };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { present: true };
  return { present: true, def: value as Record<string, unknown> };
}
