// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The field-name → field-metadata map the bulk-import runner and its cell
 * coercion read. Moved here unchanged from `@objectstack/rest`
 * (`export-format.ts`), which re-exports both names: the runner moved beside
 * {@link bulkWrite} so the connector sync executor in
 * `@objectstack/service-automation` can write through it without depending on
 * the HTTP layer, and this map is the half of the export formatter the runner
 * needs. The export renderers stay in `rest`.
 */

import { referenceTargetOf } from '@objectstack/spec/data';

export interface ExportFieldMeta {
  name: string;
  type?: string;
  label?: string;
  options?: Array<{ label?: string; value?: unknown; color?: string }>;
  /**
   * Target object of a reference field: WHICH fields are references, and their
   * target, are both the spec's one arbiter `referenceTargetOf`'s answer — so a
   * non-reference type names none, and a `user` field written without
   * `reference` names `sys_user`, as `$expand` reads it (#22785). The import's
   * reference resolution matches cells against it and asks it its exposure
   * first (#22739).
   */
  reference?: string;
  /** Field on the referenced record to show as its label. */
  displayField?: string;
  /** Field holds multiple values (an array), e.g. a `multiple: true` lookup. */
  multiple?: boolean;
  /**
   * A reference field's declared `dependsOn`, normalised: each entry names a
   * sibling field of the same record (`field`) and the target field its value
   * filters the candidates by (`param`; the string form uses one name for
   * both). The record picker scopes its candidate query by it, and the
   * import's reference resolution scopes a cell's lookup by it the same way
   * when the row sets that sibling. Absent on a field that declares none.
   */
  dependsOn?: Array<{ field: string; param: string }>;
  /**
   * Set on a `text` field that holds a unit code (`unitMode: 'code'`, or the
   * one a quantity's `unitField` names), with the dimension its codes must be
   * of when one is declared. The import reads a unit's name or symbol in such
   * a cell into the code (#44370).
   */
  unitCode?: { dimension?: string };
  // Every key above is a PRESENTATION key: each one is read to turn a storage
  // value into a readable cell (or a readable cell back into a storage value).
  //
  // ── retired: the eight constraint keys (#6536) ──────────────────────
  //
  // `required` / `system` / `readonly` / `hasDefault` / `min` / `max` /
  // `minLength` / `maxLength` used to sit here. They were added for the import
  // dry run's hand-copied pre-check mirror (`firstMissingRequiredField` /
  // `firstConstraintViolation`, framework#3956); #4633 ruling D retired that
  // mirror (PR #6532) — the dry run now asks the engine for its verdict through
  // `DataProtocol.validateData`, which reads the object's own schema. That left
  // all eight computed on every import and read by nothing, so ADR-0049
  // enforce-or-remove retires them rather than leaving a constraint vocabulary
  // standing next to the presentation one with no enforcer behind it.
  //
  // They were never a source of truth: `buildFieldMetaMap` derived each one
  // from the very `schema` its caller passed in, so a caller that wants a
  // field's constraints reads them off that schema (`fields[name].required`, …)
  // — the same place the engine reads them.
}

/**
 * Build a field-name → metadata map from an object schema (best-effort).
 *
 * Accepts both shapes `fields` appears in across the stack: the runtime
 * `ObjectSchema.fields` is a `Record<fieldName, FieldDefinition>` object map
 * (the form served by the engine registry / `getMetaItem`), while some callers
 * and fixtures hand back a plain `FieldDefinition[]` array. A field's name is
 * taken from its own `name`, falling back to the map key.
 */
export function buildFieldMetaMap(schema: unknown): Map<string, ExportFieldMeta> {
  const map = new Map<string, ExportFieldMeta>();
  const fields = (schema as { fields?: unknown })?.fields;

  // Normalize either shape to a list of [name, definition] entries.
  let entries: Array<[string, any]>;
  if (Array.isArray(fields)) {
    entries = fields
      .filter((f) => f && typeof f === 'object')
      .map((f) => [typeof f.name === 'string' ? f.name : '', f] as [string, any]);
  } else if (fields && typeof fields === 'object') {
    entries = Object.entries(fields as Record<string, any>).map(
      ([key, def]) => [
        def && typeof def === 'object' && typeof def.name === 'string' ? def.name : key,
        def,
      ] as [string, any],
    );
  } else {
    return map;
  }

  const unitCodes = unitCodeFieldsOf(entries);
  for (const [name, f] of entries) {
    if (!name || !f || typeof f !== 'object') continue;
    const unitCode = f.type === 'text' ? unitCodes.get(name) : undefined;
    const dependsOn = dependsOnOf(f);
    map.set(name, {
      name,
      type: typeof f.type === 'string' ? f.type : undefined,
      label: typeof f.label === 'string' ? f.label : undefined,
      options: Array.isArray(f.options) ? f.options : undefined,
      // A present non-string carrier stays out of the arbiter, which throws on
      // it: such a field names no target here, as before.
      reference: f.reference == null || typeof f.reference === 'string' ? referenceTargetOf(f) : undefined,
      displayField: typeof f.displayField === 'string' ? f.displayField : undefined,
      multiple: f.multiple === true,
      ...(dependsOn ? { dependsOn } : {}),
      ...(unitCode ? { unitCode } : {}),
    });
  }
  return map;
}

/**
 * The fields that hold a unit code, by name, each with the first dimension
 * declared for it: the engine's own reading (`unitCodeSources` in
 * `@objectstack/objectql`, which this package cannot import).
 */
function unitCodeFieldsOf(entries: ReadonlyArray<[string, any]>): Map<string, { dimension?: string }> {
  const out = new Map<string, { dimension?: string }>();
  for (const [name, f] of entries) {
    const unit = f?.unitConfig;
    if (!unit || typeof unit !== 'object') continue;
    const codeField = f.type === 'number' && unit.unitMode === 'record' ? unit.unitField
      : f.type === 'text' && unit.unitMode === 'code' ? name : undefined;
    if (typeof codeField !== 'string' || codeField === '') continue;
    const held = out.get(codeField) ?? {};
    if (held.dimension === undefined && typeof unit.unitDimension === 'string' && unit.unitDimension) {
      held.dimension = unit.unitDimension;
    }
    out.set(codeField, held);
  }
  return out;
}

/**
 * A field's `dependsOn` as `{ field, param }` pairs, or `undefined` when it
 * declares none. The spec's two spellings: a string names the same field on
 * both sides; `{ field, param }` names the target field separately. An entry of
 * neither shape is skipped.
 */
function dependsOnOf(f: { dependsOn?: unknown }): Array<{ field: string; param: string }> | undefined {
  if (!Array.isArray(f.dependsOn)) return undefined;
  const out: Array<{ field: string; param: string }> = [];
  for (const entry of f.dependsOn as unknown[]) {
    if (typeof entry === 'string' && entry) {
      out.push({ field: entry, param: entry });
    } else if (entry && typeof entry === 'object' && typeof (entry as { field?: unknown }).field === 'string') {
      const { field, param } = entry as { field: string; param?: unknown };
      if (!field) continue;
      out.push({ field, param: typeof param === 'string' && param ? param : field });
    }
  }
  return out.length > 0 ? out : undefined;
}
