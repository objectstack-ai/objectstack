// A shared import mapping made in the import wizard (objectstack#37359): the
// columns the person mapped on a real file, the write mode and the match fields,
// turned into the `mapping` metadata item (`MappingSchema` in
// `@objectstack/spec/data`) that every later import of the object can pick by
// name. The wizard builds the draft; the host saves it through its own
// metadata door (`ImportWizardProps.onSaveSharedMapping`).

import { SnakeCaseIdentifierSchema } from '@objectstack/spec/shared';
import type { ImportWriteMode } from '@object-ui/types';

/** The body of a new shared `mapping` item, in the spec's own key names. */
export interface SharedMappingDraft {
  /** The item's name: lowercase snake_case (`SnakeCaseIdentifierSchema`). */
  name: string;
  /** The name people pick it by in the wizard's Saved mapping list. */
  label: string;
  targetObject: string;
  /** Always `csv`: the import door applies a `csv` mapping to a CSV file, an
   *  Excel sheet and a paste alike, and the wizard sends such a mapping's rows
   *  as CSV text from every source (`assembleImportRequest`). */
  sourceFormat: 'csv';
  /** One rename per mapped column: the column's header text, trimmed as the import door trims it → the field. */
  fieldMapping: Array<{ source: string; target: string }>;
  mode: ImportWriteMode;
  /** The match fields; present exactly when `mode` consults them. */
  upsertKey?: string[];
}

/** Why the current wizard state cannot be saved as a shared mapping. */
export type SharedMappingRefusal =
  /** No column is mapped to a field. */
  | { kind: 'nothing-mapped' }
  /** Update or upsert with no match field chosen. */
  | { kind: 'no-match-fields' }
  /** A mapped column whose header is blank, or shared with another column: the
   *  import door finds a column by its header text, so such a mapping could
   *  not say which column it means. `headers` names each one once. */
  | { kind: 'ambiguous-headers'; headers: string[] };

export type SharedMappingDraftResult =
  | { ok: true; draft: SharedMappingDraft }
  | { ok: false; refusal: SharedMappingRefusal };

/**
 * Build the shared mapping the wizard's current state describes, or say why it
 * cannot be one. `mapping` is the wizard's own column index → field map. The
 * draft carries only what a `mapping` item can hold: the per-import toggles
 * (create missing options, skip blank match keys, background job) stay with
 * the import that set them.
 */
export function buildSharedMappingDraft(input: {
  objectName: string;
  headers: readonly string[];
  mapping: Readonly<Record<number, string>>;
  writeMode: ImportWriteMode;
  matchFields: readonly string[];
  name: string;
  label: string;
}): SharedMappingDraftResult {
  const mapped = Object.entries(input.mapping)
    .filter(([, field]) => typeof field === 'string' && field.length > 0)
    .map(([idx, field]) => ({ idx: Number(idx), field }))
    .sort((a, b) => a.idx - b.idx);
  if (mapped.length === 0) return { ok: false, refusal: { kind: 'nothing-mapped' } };

  const headerCount = new Map<string, number>();
  for (const h of input.headers) {
    const key = (h ?? '').trim();
    headerCount.set(key, (headerCount.get(key) ?? 0) + 1);
  }
  const ambiguous: string[] = [];
  for (const { idx } of mapped) {
    const header = (input.headers[idx] ?? '').trim();
    if ((header === '' || (headerCount.get(header) ?? 0) > 1) && !ambiguous.includes(header)) {
      ambiguous.push(header);
    }
  }
  if (ambiguous.length > 0) return { ok: false, refusal: { kind: 'ambiguous-headers', headers: ambiguous } };

  const needsMatch = input.writeMode !== 'insert';
  const mappedFields = new Set(mapped.map((m) => m.field));
  const upsertKey = input.matchFields.filter((f) => mappedFields.has(f));
  if (needsMatch && upsertKey.length === 0) return { ok: false, refusal: { kind: 'no-match-fields' } };

  return {
    ok: true,
    draft: {
      name: input.name,
      label: input.label.trim(),
      targetObject: input.objectName,
      sourceFormat: 'csv',
      // The import door trims each header before it looks one up
      // (`import-prepare.ts`), so the saved header is trimmed too.
      fieldMapping: mapped.map(({ idx, field }) => ({ source: (input.headers[idx] ?? '').trim(), target: field })),
      mode: input.writeMode,
      ...(needsMatch ? { upsertKey } : {}),
    },
  };
}

/** Is `name` a name a `mapping` item may carry (`SnakeCaseIdentifierSchema`)? */
export function isSharedMappingName(name: string): boolean {
  return SnakeCaseIdentifierSchema.safeParse(name).success;
}

/**
 * The name the save offers for a label: its Latin letters and digits in
 * lowercase snake_case, or `<object>_import` when the label has none (a label
 * in Chinese, say). The person can change it before saving.
 */
export function suggestSharedMappingName(label: string, objectName: string): string {
  const slug = label
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[0-9_]+/, '');
  if (isSharedMappingName(slug)) return slug;
  const fallback = `${objectName}_import`.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[0-9_]+/, '');
  return isSharedMappingName(fallback) ? fallback : 'import_mapping';
}
