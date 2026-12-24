// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PackageDependenciesEditor — the package dialog's editor for the manifest's
 * `dependencies` row, a `package name → version range` map (objectui#13278).
 *
 * The spec form has no renderer for a string map: `ManifestSchema`'s
 * `dependencies` serialises as `{ type: 'object', additionalProperties: {
 * type: 'string' } }`, SchemaForm infers the `object-fields` widget for it,
 * and with no `properties` to recurse into it fell back to a raw JSON
 * textarea under a developer hint. `PackageFormDialog` now hides that row from
 * the spec form and hosts this editor instead, the same way it hosts
 * `PackageIdInput` for the id.
 *
 * Why not the flow inspectors' `FlowKeyValueField`: it smart-parses each value
 * (`1` becomes a number, which `ManifestSchema` refuses for a version range),
 * commits `undefined` for an emptied map where the edit door clears the row
 * only on `{}` (objectui#13121), and silently skips an empty or duplicate key
 * where this row must say so.
 *
 * What it does and does not judge:
 *  - It emits the same flat map the dialog already sends: every row with a
 *    non-empty, not-yet-seen package name, its range kept as typed text.
 *  - An empty or duplicate package name is flagged under its row and reported
 *    through `onChange`'s `valid` flag, which keeps the dialog's save
 *    disabled; nothing with such a row is sent. An empty range is flagged the
 *    same way ({@link hasEmptyRange}).
 *  - The name box offers the installed packages by their names and, on a
 *    choice, fills in a range on the installed version (objectstack#44767);
 *    any other id can still be typed. The list is a help only: where it
 *    cannot be read the box takes a typed id, as before.
 *  - The ranges themselves are the server's to judge (`400 VALIDATION_ERROR`
 *    from the package doors, rendered by the dialog as before).
 */

import * as React from 'react';
import { Plus, X } from 'lucide-react';
import { Button, Input, Label } from '@object-ui/components';
import { useObjectLabel } from '@object-ui/i18n';
import { t, tFormat, type SupportedLocale } from './i18n.js';
import { InspectorComboField, type InspectorComboOption } from './inspectors/InspectorComboField.js';
import { usePickerLoad } from './loadState.js';
import { installedVersionRange } from './packageDependencyRange.js';
import type { ListedPackageSummary } from '../studio-design/packages-io.js';
import { fetchListedPackageSummaries } from '../studio-design/packageSummaryRead.js';

export type DependencyMap = Record<string, string>;

interface Row {
  /** Stable id, so renaming a package never remounts its row (caret survives). */
  id: number;
  name: string;
  range: string;
}

type RowProblem = 'empty' | 'duplicate' | 'range' | null;

const PROBLEM_TEXT = {
  empty: 'engine.packages.dependencies.nameRequired',
  duplicate: 'engine.packages.dependencies.duplicate',
  range: 'engine.packages.dependencies.rangeRequired',
} as const;

/** Row ids only need to be unique among one editor's rows; one sequence serves all. */
let rowSeq = 0;
const nextId = (): number => ++rowSeq;

/** Read the stored row into editable rows; a non-string range shows as its JSON. */
function toRows(value: unknown): Row[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>).map(([name, range]) => ({
    id: nextId(),
    name,
    range: typeof range === 'string' ? range : JSON.stringify(range) ?? '',
  }));
}

/** Each row's problem, in row order: the first row with a name keeps it. */
function rowProblems(rows: Row[]): RowProblem[] {
  const seen = new Set<string>();
  return rows.map((r) => {
    const name = r.name.trim();
    if (!name) return 'empty';
    if (seen.has(name)) return 'duplicate';
    seen.add(name);
    return r.range.trim() ? null : 'range';
  });
}

/** The flat map the rows stand for, leaving out every row whose name has a problem. */
function rowsToMap(rows: Row[], problems: RowProblem[]): DependencyMap {
  const out: DependencyMap = {};
  rows.forEach((r, i) => {
    if (problems[i] === null || problems[i] === 'range') out[r.name.trim()] = r.range;
  });
  return out;
}

/**
 * Whether a stored map declares a package with no version range. The package
 * doors store such a row, and the install check then refuses the package
 * (`unreadable-range`), so the dialog does not save it.
 */
export function hasEmptyRange(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).some((range) => typeof range === 'string' && !range.trim());
}

/** Order-insensitive signature of a stored map, to tell an outside change from our own. */
function signature(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '{}';
  const obj = value as Record<string, unknown>;
  return JSON.stringify(Object.keys(obj).sort().map((k) => [k, obj[k]]));
}

export interface PackageDependenciesEditorProps {
  /** The row's label, from the spec form's `dependencies` row. */
  label: string;
  /** The row's help line, from the spec form's row or the schema's description. */
  help?: string;
  /** The draft's `dependencies` value. */
  value: unknown;
  /**
   * Called with the next flat map after every edit, and whether every row has
   * a unique, non-empty package name and a range. The map leaves out the rows
   * whose name has a problem.
   */
  onChange: (next: DependencyMap, valid: boolean) => void;
  readOnly?: boolean;
  /** The package being edited: never offered as its own dependency. */
  packageId?: string;
  /** The listed packages, when the caller has read them. Absent, the editor reads them once it has a row. */
  installed?: InstalledPackages;
  locale?: SupportedLocale;
}

/** The listed packages by id: their names and installed versions. */
export type InstalledPackages = ReadonlyMap<string, ListedPackageSummary>;

/** Of the listed packages, the ones offered: the platform's own need no declaration (every package may use its objects). */
function isOffered(p: ListedPackageSummary): boolean {
  return p.manifest.scope !== 'system' && p.manifest.scope !== 'cloud';
}

export function PackageDependenciesEditor({
  label,
  help,
  value,
  onChange,
  readOnly = false,
  packageId,
  installed,
  locale,
}: PackageDependenciesEditorProps) {
  const labelId = React.useId();
  const [rows, setRows] = React.useState<Row[]>(() => toRows(value));

  // Resync only on a change that did not come from this editor (the dialog
  // reseeding its draft on open). Decided by the value's signature string,
  // never by an object identity (AGENTS.md #10).
  const external = signature(value);
  const lastEmitted = React.useRef(external);
  React.useEffect(() => {
    if (external !== lastEmitted.current) {
      lastEmitted.current = external;
      setRows(toRows(value));
    }
  }, [external, value]);

  const problems = rowProblems(rows);

  const commit = (next: Row[]) => {
    setRows(next);
    const nextProblems = rowProblems(next);
    const map = rowsToMap(next, nextProblems);
    lastEmitted.current = signature(map);
    onChange(map, nextProblems.every((p) => p === null));
  };

  const reads = !installed && !readOnly && rows.length > 0;
  const read = usePickerLoad(reads ? fetchListedPackageSummaries : null);
  const packages = installed ?? (read.status === 'loaded' ? read.data : undefined);
  const { packageName } = useObjectLabel();

  /** What one row's name box offers: the installed packages no other row names, by name. */
  const optionsFor = (row: Row): InspectorComboOption[] => {
    const taken = new Set(rows.filter((r) => r.id !== row.id).map((r) => r.name.trim()));
    return [...(packages?.values() ?? [])]
      .filter((p) => p.id === row.name || (isOffered(p) && p.id !== packageId && !taken.has(p.id)))
      .map((p) => ({ value: p.id, label: packageName(p) }))
      .sort((a, b) => a.label.localeCompare(b.label) || a.value.localeCompare(b.value));
  };
  const rangeFor = (name: string) => installedVersionRange(packages?.get(name)?.manifest.version);
  /** Take a package; its range follows unless the author wrote one of their own. */
  const choose = (row: Row, name: string) =>
    update(row.id, { name, ...(row.range === '' || row.range === rangeFor(row.name) ? { range: rangeFor(name) } : {}) });

  const update = (id: number, patch: Partial<Row>) =>
    commit(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const nameLabel = t('engine.packages.dependencies.package', locale);
  const rangeLabel = t('engine.packages.dependencies.range', locale);
  const removeLabel = t('engine.packages.dependencies.remove', locale);

  return (
    <div className="space-y-2" data-testid="package-form-dependencies">
      <Label id={labelId} className="text-sm font-medium">
        {label}
      </Label>
      <div role="group" aria-labelledby={labelId} className="space-y-2">
        {rows.length === 0 && (
          <p className="text-xs italic text-muted-foreground" data-testid="package-dependencies-empty">
            {t('engine.packages.dependencies.empty', locale)}
          </p>
        )}
        {rows.map((row, i) => {
          // An empty range is the author's to fill in, not a reader's.
          const problem = readOnly && problems[i] === 'range' ? null : problems[i];
          return (
            <div key={row.id} className="space-y-1" data-testid="package-dependency-row">
              <div className="flex items-center gap-2">
                {readOnly ? (
                  <Input aria-label={nameLabel} value={row.name} readOnly className="h-9 flex-1 font-mono text-xs" />
                ) : (
                  <div className="w-0 min-w-0 flex-1">
                    <InspectorComboField
                      ariaLabel={nameLabel}
                      triggerAria={problem && problem !== 'range' ? { 'aria-invalid': true } : undefined}
                      value={row.name}
                      onCommit={(name) => choose(row, name)}
                      options={optionsFor(row)}
                      loading={read.status === 'loading'}
                      placeholder={t('engine.packages.dependencies.pick', locale)}
                      searchPlaceholder={t('engine.packages.dependencies.search', locale)}
                      emptyText={t('engine.packages.dependencies.noMatch', locale)}
                      nameOnHover
                      mono
                      className="h-9"
                    />
                  </div>
                )}
                <Input
                  aria-label={rangeLabel}
                  aria-invalid={problem === 'range' ? true : undefined}
                  value={row.range}
                  onChange={(e) => update(row.id, { range: e.target.value })}
                  placeholder="^1.0.0"
                  readOnly={readOnly}
                  className="h-9 w-24 shrink-0 font-mono text-xs sm:w-32"
                />
                {!readOnly && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-9 w-9 shrink-0 p-0 text-muted-foreground"
                    onClick={() => commit(rows.filter((r) => r.id !== row.id))}
                    aria-label={removeLabel}
                    title={removeLabel}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
              {!readOnly && packages?.has(row.name) && (
                <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[11px] text-muted-foreground" data-testid="package-dependency-installed">
                  <span className="truncate font-mono">{row.name}</span>{' '}
                  {packages.get(row.name)?.manifest.version && (
                    <span>
                      {tFormat('engine.packages.dependencies.installed', locale, {
                        version: packages.get(row.name)?.manifest.version ?? '',
                      })}
                    </span>
                  )}
                </p>
              )}
              {problem && (
                <p className="text-xs text-destructive" role="alert" data-testid="package-dependency-problem">
                  {t(PROBLEM_TEXT[problem], locale)}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {!readOnly && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => commit([...rows, { id: nextId(), name: '', range: '' }])}
        >
          <Plus className="me-1 h-3.5 w-3.5" />
          {t('engine.packages.dependencies.add', locale)}
        </Button>
      )}
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  );
}
