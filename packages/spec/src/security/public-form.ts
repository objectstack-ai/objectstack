// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0056 Option A / #3022] Server-managed columns on the anonymous
 * PUBLIC-FORM write surface.
 *
 * A public form submission (`POST /forms/:slug/submit`) is an UNAUTHENTICATED
 * internet-facing insert authorized by the declaration-derived
 * `publicFormGrant`. That grant short-circuits the security middleware
 * (CRUD/FLS/owner/tenant gates), and the engine's static-`readonly` strip
 * (#2948; since the 2026-09-03 ruling, #14147, it runs inside `engine.insert`
 * for a non-system caller as well as on UPDATE) is not a policy over these
 * columns: it reaches whatever a field declares `readonly: true` and nothing
 * else, never a column by NAME. So this surface denies them by name: they are
 * server-managed here, never client-suppliable, regardless of what the
 * FormView declares.
 *
 * Shared by the REST form routes (`@objectstack/rest` — the writable-field
 * allow-list and the resolved form/schema exposure) and the data-layer grant
 * branch (`@objectstack/plugin-security` — strips them from every insert row
 * before the grant admits the write), so the route filter and the engine
 * boundary can never drift apart.
 *
 * Scope: this is the ANONYMOUS-surface rule only. Authenticated writes keep
 * their existing semantics: a non-system insert has its static-`readonly`
 * columns stripped inside `engine.insert` (the 2026-09-03 ruling, #14147 —
 * the same `isSystem`-gated strip as UPDATE), so an import seeds read-only
 * columns only under a system context (`preserveAudit` is UPDATE-only, commit 2ab1257c9);
 * `owner_id` transfers are governed by the transfer grant.
 */
export const PUBLIC_FORM_SERVER_MANAGED_FIELDS: ReadonlySet<string> = new Set([
  // Row identity — a visitor-chosen primary key invites collision/squatting.
  'id',
  // Ownership anchor (OWD/RLS owner scoping keys off it; #3004-class forge).
  'owner_id',
  // Business-unit ownership anchor (ADR-0117 D1, name reserved by #4611).
  // Not injected by open-core yet — denied here BEFORE it exists, because once
  // stamped a forged value moves the row behind another department's wall, and
  // a denylist entry added after the column ships is a hole with a release in it.
  'owning_business_unit_id',
  // The company the record belongs to (ADR-0117): the engine writes it when the
  // record is created, and a guest names no company, as it names no owner.
  'owning_company_id',
  // Queue anchor (ADR-0142 D3): with `owner_id` empty, a forged value parks
  // the row in a queue the visitor chose — readable and editable by its
  // members. A guest never supplies it; the endpoint doors refuse it in the
  // ownership gate's guest branch, this door strips it.
  'queue',
  // Tenant anchors — a forged value lands the row in another tenant.
  'organization_id',
  'tenant_id',
  // Audit provenance + timestamps.
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  // Soft-delete state.
  'is_deleted',
  'deleted_at',
  // Hidden search-normalization companion column (#2486).
  '__search',
]);

/**
 * Field types a public form never serves (objectstack#21180, ruling E on
 * #21079): a `lookup`, `master_detail` or `user` field would put record (or
 * user-directory) search on the internet, so the form route
 * (`GET /forms/:slug`) drops every such field the object defines from the
 * sections it serves, whatever the form declares.
 */
export const PUBLIC_FORM_NEVER_SERVED_FIELD_TYPES: ReadonlySet<string> = new Set([
  'lookup',
  'master_detail',
  'user',
]);

/**
 * Whether a public form serves a field it declares: neither a server-managed
 * column ({@link PUBLIC_FORM_SERVER_MANAGED_FIELDS}) nor a field of a type in
 * {@link PUBLIC_FORM_NEVER_SERVED_FIELD_TYPES}. The one rule the form route
 * strips by and the Studio form editor tells the author by (objectstack#39422),
 * so the two cannot drift apart. A field with no definition (`def`
 * undefined) is judged by its name alone.
 */
export function isPublicFormServedField(name: string, def: { type?: unknown } | undefined): boolean {
  if (PUBLIC_FORM_SERVER_MANAGED_FIELDS.has(name)) return false;
  const type = def?.type;
  return !(typeof type === 'string' && PUBLIC_FORM_NEVER_SERVED_FIELD_TYPES.has(type));
}
