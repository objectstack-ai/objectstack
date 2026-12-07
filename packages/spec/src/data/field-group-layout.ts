// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Field-group layout derivation — the single source of the `fieldGroups`
 * rendering semantics (ADR-0085 §5).
 *
 * An object's `fieldGroups` (each group's own `fields` list, or else each
 * field's older `Field.group`) are a
 * cross-surface semantic role: forms, detail pages, drawers and the designer
 * all render the SAME grouping. The rules live here — a pure, dependency-free
 * helper next to the schema that defines the keys (the ADR-0078 §2
 * shared-predicate pattern) — so renderers consume one implementation instead
 * of re-deriving it (two near-identical copies in `@object-ui` predate this
 * module and are retired by it).
 *
 * Rules (per the ObjectFieldGroupSchema contract):
 *   - sections come back in declared-group order;
 *   - a group that lists `fields` holds those fields in list order (names the
 *     object does not declare are skipped), then any field whose `Field.group`
 *     names it that the list leaves out, in field declaration order; a group
 *     without `fields` holds the fields whose `Field.group` names it, in field
 *     declaration order (the older spelling, unchanged);
 *   - un-parsed input that breaks the parse's agreement rules resolves
 *     first-listing-wins: a field listed by two groups joins the first, and a
 *     listed field joins the listing group whatever its own `group` says;
 *   - declared groups no visible field references are dropped;
 *   - fields without a (declared) group collect into a trailing untitled
 *     bucket, preserving field declaration order — EXCEPT audit/system
 *     fields, which only surface when an author EXPLICITLY groups them
 *     (explicit listing wins, same as authored page sections);
 *   - hidden fields never surface;
 *   - `collapse` passes through (deprecated `defaultExpanded` /
 *     `collapsible`+`collapsed` aliases are honoured for pre-ADR-0085
 *     metadata that reaches consumers un-normalized, e.g. bare DB rows);
 *   - `columns` (1 or 2, #39711) passes through when declared, and is absent
 *     otherwise, so a renderer keeps its own choice for a group that said
 *     nothing; any other value is dropped, as the parse would refuse it;
 *   - `visibleWhen` passes through verbatim (bare CEL string or Expression
 *     envelope — the ADR-0049 re-introduction with enforcement): EVALUATION
 *     is the renderer's section-gating contract (FALSE hides the whole
 *     group, header included, fail-closed), not this helper's — grouping is
 *     static layout, visibility is per-record state.
 *
 * Returns `null` when grouping does not apply — no declared groups, or no
 * visible field references one — so callers fall back to their existing
 * flat/auto layout.
 */

/**
 * The field-group KEY grammar — lowercase snake_case, one declaration.
 *
 * Declared here rather than inline on `ObjectFieldGroupSchema.key` because the
 * key is now written on TWO surfaces: the group that DECLARES it
 * (`ObjectFieldGroupSchema.key`) and the layout sections that REFERENCE it
 * (`FormSectionSchema.group`, `RecordDetailsProps.sections[].group` — #13855).
 * Two spellings of one grammar is the failure `identifiers.zod.ts` records from
 * the other side: the reference surface would accept a key the declaring
 * surface refuses, so the reference could never resolve and the section would
 * render nothing with nothing reported. This module is the ADR-0085 §5 single
 * source for the grouping semantics, so it is where the key's shape belongs.
 */
export const FIELD_GROUP_KEY_PATTERN = /^[a-z_][a-z0-9_]*$/;

/** Collapse behaviour of a derived section (mirrors ObjectFieldGroupSchema.collapse). */
export type FieldGroupCollapse = 'none' | 'expanded' | 'collapsed';

/**
 * Carried section predicate (mirrors `ObjectFieldGroupSchema.visibleWhen`):
 * a bare CEL string (author/bare-DB form) or an Expression envelope
 * (`{ dialect, source, … }`, the post-parse form). Passed through verbatim —
 * the renderer's section-gating contract evaluates it; this module only
 * carries it. Structural on purpose: the helper stays dependency-free and
 * tolerant of un-parsed metadata, same as its `collapse`-alias handling.
 */
export type FieldGroupVisibleWhen = string | { readonly [key: string]: unknown };

/** A field group's declared column count (mirrors `ObjectFieldGroupSchema.columns`). */
export type FieldGroupColumns = 1 | 2;

/** One derived section. `key` is absent on the trailing ungrouped bucket. */
export interface FieldGroupSection {
  /** Group machine key; i18n anchor (`…objects.{obj}._sections.{key}.label`). Absent = ungrouped bucket. */
  key?: string;
  /** Group display label (default text; i18n overrides at render time). */
  label?: string;
  /** Optional icon name declared on the group. */
  icon?: string;
  /** Optional description declared on the group. */
  description?: string;
  /** Collapse behaviour; 'none' when the group declared nothing. */
  collapse: FieldGroupCollapse;
  /** The group's declared column count (#39711); absent when it declared none, and on the ungrouped bucket. */
  columns?: FieldGroupColumns;
  /** Section visibility predicate, passed through verbatim; absent = always visible. Never present on the ungrouped bucket. */
  visibleWhen?: FieldGroupVisibleWhen;
  /** Member field NAMES in display order (the group's `fields` list first, else field-declaration order). Renderers resolve defs themselves. */
  fields: string[];
}

/**
 * The audit-provenance family: the four columns `applySystemFields`
 * (`@objectstack/objectql` registry) auto-injects on every audit-tracked
 * business object, in injection order.
 *
 * THE canonical declaration (#3786). Before it existed this four-name list was
 * hand-copied at least four times across two repos — the registry's injection
 * if-chain, the rule-validator's `preserveAudit` allowlist, and two objectui
 * render surfaces — each under a comment asking to be kept in sync with one of
 * the others. The registry's injection table and the rule-validator now derive
 * from this tuple (with `satisfies` making an undeclared member a compile
 * error); objectui's `AUDIT_FIELD_BY_ROLE` pins itself to the superset below
 * by subset assertion.
 */
export const AUDIT_PROVENANCE_FIELDS = Object.freeze([
  'created_at', 'created_by', 'updated_at', 'updated_by',
] as const);

/** One audit-provenance column name. */
export type AuditProvenanceField = (typeof AUDIT_PROVENANCE_FIELDS)[number];

/**
 * Audit/system fields excluded from the derived UNGROUPED bucket (they carry
 * no business meaning in a default layout). A field an author explicitly
 * assigns to a group is kept. Exported so renderers filtering flat layouts
 * agree with the derivation.
 *
 * The audit prefix derives from {@link AUDIT_PROVENANCE_FIELDS} — one
 * declaration even inside this file.
 */
export const FIELD_GROUP_SYSTEM_FIELDS: ReadonlySet<string> = new Set([
  ...AUDIT_PROVENANCE_FIELDS,
  'organization_id', 'tenant_id', 'is_deleted', 'deleted_at',
]);

type AnyRec = Record<string, unknown>;

/** Normalize one declared group entry; null for malformed/keyless entries. */
function readGroup(g: unknown): { key: string; label?: string; icon?: string; description?: string; collapse: FieldGroupCollapse; columns?: FieldGroupColumns; visibleWhen?: FieldGroupVisibleWhen; members?: string[] } | null {
  if (!g || typeof g !== 'object' || Array.isArray(g)) return null;
  const grp = g as AnyRec;
  if (typeof grp.key !== 'string' || grp.key.length === 0) return null;
  // Tolerant passthrough, same posture as the collapse aliases below: a bare
  // CEL string or an Expression envelope rides through; any other shape is
  // dropped rather than handed to a renderer as a malformed predicate (which
  // would fail-closed and hide the group for a value that was never a
  // predicate at all).
  const vw = grp.visibleWhen;
  const visibleWhen: FieldGroupVisibleWhen | undefined =
    (typeof vw === 'string' && vw.length > 0) || (typeof vw === 'object' && vw !== null && !Array.isArray(vw))
      ? (vw as FieldGroupVisibleWhen)
      : undefined;
  let collapse: FieldGroupCollapse = 'none';
  if (grp.collapse === 'expanded' || grp.collapse === 'collapsed' || grp.collapse === 'none') {
    collapse = grp.collapse;
  } else if (typeof grp.collapsible === 'boolean' || typeof grp.collapsed === 'boolean') {
    // Deprecated UI-dialect pair (pre-ADR-0085 designer metadata).
    collapse = grp.collapsed === true ? 'collapsed' : grp.collapsible === true ? 'expanded' : 'none';
  } else if (typeof grp.defaultExpanded === 'boolean') {
    // Deprecated spec flag.
    collapse = grp.defaultExpanded ? 'expanded' : 'collapsed';
  }
  // A group's own member list (`fields`). A group placing a related list holds
  // no fields (the parse refuses a list there), so a list on one is not read.
  const members = Array.isArray(grp.fields) && typeof grp.relatedList !== 'string'
    ? grp.fields.filter((n): n is string => typeof n === 'string' && n.length > 0)
    : undefined;
  return {
    key: grp.key,
    ...(members !== undefined ? { members } : {}),
    label: typeof grp.label === 'string' ? grp.label : undefined,
    icon: typeof grp.icon === 'string' ? grp.icon : undefined,
    description: typeof grp.description === 'string' ? grp.description : undefined,
    collapse,
    ...(grp.columns === 1 || grp.columns === 2 ? { columns: grp.columns } : {}),
    ...(visibleWhen !== undefined ? { visibleWhen } : {}),
  };
}

/** Which declared group each field belongs to, and each group's members in display order. */
export interface FieldGroupMembership {
  /** Group key → member field names in display order (hidden fields included). */
  members: Map<string, string[]>;
  /** Field name → the key of the group it belongs to. A field absent here is ungrouped. */
  groupOf: Map<string, string>;
}

function resolveFieldGroupMembership(
  declared: ReadonlyArray<{ key: string; members?: string[] }>,
  fields: Record<string, AnyRec | undefined>,
): FieldGroupMembership {
  const members = new Map<string, string[]>();
  const groupOf = new Map<string, string>();
  for (const g of declared) members.set(g.key, []);
  // The lists speak first: a listed name joins its first listing group.
  for (const g of declared) {
    if (!g.members) continue;
    for (const name of g.members) {
      if (groupOf.has(name) || !Object.prototype.hasOwnProperty.call(fields, name)) continue;
      groupOf.set(name, g.key);
      members.get(g.key)!.push(name);
    }
  }
  // Then the older spelling, in field declaration order: a field no list names
  // joins the group its `group` names — after that group's listed members.
  for (const [name, f] of Object.entries(fields)) {
    if (groupOf.has(name)) continue;
    const g = typeof f?.group === 'string' ? f.group : undefined;
    if (g === undefined || !members.has(g)) continue;
    groupOf.set(name, g);
    members.get(g)!.push(name);
  }
  return { members, groupOf };
}

/**
 * Field-group membership of an object definition (or any bare metadata record
 * shaped like one): each declared group's members in display order, and the
 * group of each member. The same resolution {@link deriveFieldGroupLayout}
 * places sections from, before it filters hidden fields and drops empty
 * groups, so an editor that shows every field (hidden ones included) agrees
 * with the rendered layout on who belongs where and in what order.
 */
export function readFieldGroupMembership(def: unknown): FieldGroupMembership {
  const obj = def && typeof def === 'object' && !Array.isArray(def) ? (def as AnyRec) : {};
  const declared = (Array.isArray(obj.fieldGroups) ? obj.fieldGroups : [])
    .map(readGroup)
    .filter((g): g is NonNullable<ReturnType<typeof readGroup>> => g !== null);
  const fields = (obj.fields && typeof obj.fields === 'object' && !Array.isArray(obj.fields))
    ? (obj.fields as Record<string, AnyRec | undefined>)
    : {};
  return resolveFieldGroupMembership(declared, fields);
}

/**
 * Derive the grouped layout for an object definition (or any bare metadata
 * record shaped like one — the helper is deliberately tolerant of
 * un-parsed/legacy input so every consumer can call it).
 */
export function deriveFieldGroupLayout(def: unknown): FieldGroupSection[] | null {
  if (!def || typeof def !== 'object' || Array.isArray(def)) return null;
  const obj = def as AnyRec;

  const declared = (Array.isArray(obj.fieldGroups) ? obj.fieldGroups : [])
    .map(readGroup)
    .filter((g): g is NonNullable<ReturnType<typeof readGroup>> => g !== null);
  if (declared.length === 0) return null;

  const fields = (obj.fields && typeof obj.fields === 'object' && !Array.isArray(obj.fields))
    ? (obj.fields as Record<string, AnyRec | undefined>)
    : {};

  const membership = resolveFieldGroupMembership(declared, fields);
  const buckets = new Map<string, string[]>();
  for (const g of declared) buckets.set(g.key, []);
  const ungrouped: string[] = [];
  let anyGrouped = false;
  for (const [key, names] of membership.members) {
    const visible = names.filter((name) => fields[name]?.hidden !== true);
    buckets.set(key, visible);
    if (visible.length > 0) anyGrouped = true;
  }
  for (const [name, f] of Object.entries(fields)) {
    if (f?.hidden === true || membership.groupOf.has(name)) continue;
    if (!FIELD_GROUP_SYSTEM_FIELDS.has(name)) ungrouped.push(name);
  }
  // No visible field references a declared group → grouping doesn't apply.
  if (!anyGrouped) return null;

  const sections: FieldGroupSection[] = [];
  for (const g of declared) {
    const names = buckets.get(g.key)!;
    if (names.length === 0) continue; // declared-but-empty groups are dropped
    sections.push({
      key: g.key,
      label: g.label ?? g.key,
      ...(g.icon !== undefined ? { icon: g.icon } : {}),
      ...(g.description !== undefined ? { description: g.description } : {}),
      collapse: g.collapse,
      ...(g.columns !== undefined ? { columns: g.columns } : {}),
      ...(g.visibleWhen !== undefined ? { visibleWhen: g.visibleWhen } : {}),
      fields: names,
    });
  }
  // Trailing untitled bucket: ungrouped fields render flat (no key/label →
  // renderers show no card chrome) after the declared groups.
  if (ungrouped.length > 0) {
    sections.push({ collapse: 'none', fields: ungrouped });
  }
  return sections.length > 0 ? sections : null;
}
