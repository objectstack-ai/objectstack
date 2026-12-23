// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The permission-set editor's four content tabs (objectstack#41280, mockup
 * `set:NAME:obj|sys|rls|menu`): object permissions, system functions, record
 * access rules and app visibility.
 *
 * Each tab is a controlled view over one definition: it draws `definition`
 * and, when `onChange` is given, hands back the next definition through the
 * pure edits of `permissionSetsModel.ts`. Without `onChange` it is read-only.
 * The tabs hold no data reads of their own beyond the registries they label
 * from (objects, capabilities, apps), so Studio's set editor can mount the
 * same tabs over its own draft (epic objectstack#41276, #41283). The one
 * exception is asked only where Setup edits: in 「调整」 mode, and on an own set
 * (`enforcedScopesOnly`, objectstack#42658), the object tab reads whether the
 * server enforces the hierarchy depths (`useHierarchyScopesEnforced`).
 *
 * objectstack#41801 — an app's set passes `adjust`: changed cells are framed
 * with the app's value and, in 「调整」 mode, offer 「恢复」; edits stay within
 * what the adjustment door accepts (nothing the app names is taken out, no
 * platform object added, only enforced scope depths, rules read-only).
 */

import * as React from 'react';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from '@object-ui/components';
import { useCapabilityDescription, useCapabilityLabel } from '@object-ui/fields';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { hasPlatformObjectPrefix } from '@objectstack/spec/browser-safe';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import type { PositionSource } from '../positions/positionsModel.js';
import { ConfirmWriteDialog } from '../positions/ConfirmWriteDialog.js';
import { usePermissionSetsCopy, type PermissionSetsC, type PermissionSetsCopyKey } from './permissionSetsCopy.js';
import {
  APP_VISIBILITY,
  OBJECT_EXTRA_COLUMNS,
  OBJECT_FLAG_COLUMNS,
  RECORD_SCOPES,
  appVisibilityOf,
  fieldRowsOf,
  newRuleName,
  objectGrantsOf,
  recordRulesOf,
  restrictedFieldCount,
  simpleRuleOf,
  systemPermissionsOf,
  usingOf,
  withAppVisibility,
  withFieldAccess,
  withObject,
  withObjectFlag,
  withObjectScope,
  withRecordRule,
  withSystemPermission,
  withoutRecordRule,
  type ObjectFlag,
  type RecordRule,
  type RecordScope,
  type SetDefinition,
  type SimpleRule,
} from './permissionSetsModel.js';
import { useObjectLabels } from './permissionSetsUi.js';
import {
  appCarriesField,
  appNamesTab,
  appSetsScope,
  rowMarkOf,
  scopeChoicesOf,
  withCellRestored,
  withFieldCells,
  withRowRestored,
} from './permissionSetAdjustment.js';
import { MarkedCell, RowMarkLine, type AdjustView } from './permissionSetAdjustmentUi.js';
import { useHierarchyScopesEnforced } from './useHierarchyScopesEnforced.js';

export interface EditorTabProps {
  definition: SetDefinition;
  /** The next definition after an edit; absent: the tab is read-only. */
  onChange?: (next: SetDefinition) => void;
  /** objectstack#41801 — an app's set: its marks, and the rules of an adjustment while editing. */
  adjust?: AdjustView;
}

const SELECT_CLASS = 'h-8 rounded-md border border-input bg-background px-1.5 text-xs disabled:opacity-70';

/**
 * The Objects table in a box too narrow for its twelve columns at their full
 * padding (objectstack#43387): the inner columns move closer and a heading may
 * wrap between words, so the last column, Fields, is not cut off. It reads the
 * box and not the window: menus and panels beside the table take room from it.
 * Only this table's own cells (`>`), not the field list inside an expanded row.
 * `break-keep`: Chinese wraps between words too, never one character to a line.
 */
const NARROW_OBJECTS_TABLE =
  '@max-7xl:[&>*>tr>*]:px-1.5 @max-7xl:[&>*>tr>*:first-child]:ps-4 @max-7xl:[&>*>tr>*:last-child]:pe-4 @max-7xl:[&>thead>tr>th]:whitespace-normal [&>thead>tr>th]:break-keep';

/** The fields of one object, by name, from the object registry. */
function useObjectFields(object: string): Array<{ name: string; label: string }> {
  const { items } = useMetadataType('object');
  return React.useMemo(() => {
    const item = (Array.isArray(items) ? items : []).find((o) => o && o.name === object);
    const raw = item?.fields;
    const out: Array<{ name: string; label: string }> = [];
    const push = (name: unknown, def: any) => {
      if (typeof name !== 'string' || !name) return;
      out.push({ name, label: typeof def?.label === 'string' && def.label ? def.label : name });
    };
    if (Array.isArray(raw)) for (const f of raw) push(f?.name, f);
    else if (raw && typeof raw === 'object') for (const [name, f] of Object.entries(raw)) push(name, f);
    return out;
  }, [items, object]);
}

// ─── Object permissions ────────────────────────────────────────────────────

const FLAG_KEY: Record<ObjectFlag, PermissionSetsCopyKey> = {
  allowRead: 'obj.allowRead',
  allowCreate: 'obj.allowCreate',
  allowEdit: 'obj.allowEdit',
  allowDelete: 'obj.allowDelete',
  allowExport: 'obj.allowExport',
  allowTransfer: 'obj.allowTransfer',
  viewAllRecords: 'obj.viewAllRecords',
  modifyAllRecords: 'obj.modifyAllRecords',
};

function ScopeSelect({
  value,
  disabled,
  onChange,
  c,
  testId,
  choices = RECORD_SCOPES,
  offerDefault = true,
}: {
  value: unknown;
  disabled: boolean;
  onChange: (scope: RecordScope | undefined) => void;
  c: PermissionSetsC;
  testId: string;
  /** The depths offered (Setup offers only the enforced ones, risk R12). */
  choices?: readonly RecordScope[];
  /** Whether 「按对象默认」 is offered (not for a scope the app's set sets). */
  offerDefault?: boolean;
}) {
  return (
    <select
      className={SELECT_CLASS}
      value={typeof value === 'string' ? value : ''}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value ? (e.target.value as RecordScope) : undefined)}
      data-testid={testId}
    >
      {(offerDefault || typeof value !== 'string') && <option value="">{c('scope.default')}</option>}
      {choices.map((s) => (
        <option key={s} value={s}>
          {c(`scope.${s}` as PermissionSetsCopyKey)}
        </option>
      ))}
    </select>
  );
}

function FieldRows({
  definition,
  object,
  onChange,
  adjust,
}: {
  definition: SetDefinition;
  object: string;
  onChange?: (next: SetDefinition) => void;
  adjust?: AdjustView;
}) {
  const { c } = usePermissionSetsCopy();
  const fields = useObjectFields(object);
  const rows = fieldRowsOf(definition, object);
  const labelOf = (f: string) => fields.find((x) => x.name === f)?.label ?? f;
  const unrestricted = fields.filter((f) => !rows.has(f.name));
  const [picking, setPicking] = React.useState(false);
  const app = adjust?.editing ? adjust.app : null;
  const edit = (field: string, access: 'edit' | 'read' | 'none') =>
    onChange?.(app ? withFieldCells(definition, app, object, field, access) : withFieldAccess(definition, object, field, access));
  const restore = (field: string, cell: 'readable' | 'editable') =>
    app && onChange?.(withCellRestored(definition, app, 'field', `${object}.${field}`, cell));
  return (
    <div className="space-y-2 py-1 pl-4" data-testid="permission-set-field-rows">
      <table className="w-full max-w-lg text-xs">
        <thead>
          <tr className="text-muted-foreground">
            <th className="py-1 text-left font-normal">{c('obj.field')}</th>
            <th className="py-1 font-normal">{c('obj.fieldReadable')}</th>
            <th className="py-1 font-normal">{c('obj.fieldEditable')}</th>
            {onChange && <th />}
          </tr>
        </thead>
        <tbody>
          {rows.size === 0 ? (
            <tr>
              <td className="py-1 text-muted-foreground">{c('obj.fieldDefault')}</td>
              <td className="text-center">
                <Checkbox checked disabled aria-label={c('obj.fieldReadable')} />
              </td>
              <td className="text-center">
                <Checkbox checked disabled aria-label={c('obj.fieldEditable')} />
              </td>
              {onChange && <td />}
            </tr>
          ) : (
            [...rows.entries()].map(([field, row]) => (
              <tr key={field} data-field={field}>
                <td className="py-1">
                  {labelOf(field)}
                  {adjust && (
                    <RowMarkLine
                      mark={rowMarkOf(adjust.marks, 'field', `${object}.${field}`)}
                      editing={!!app && !!onChange}
                      onRestore={() => app && onChange?.(withRowRestored(definition, app, 'field', `${object}.${field}`))}
                    />
                  )}
                </td>
                <td className="text-center">
                  <MarkedCell adjust={adjust} kind="field" target={`${object}.${field}`} cell="readable" onRestore={() => restore(field, 'readable')}>
                    <Checkbox
                      checked={row.readable}
                      disabled={!onChange}
                      aria-label={`${labelOf(field)} ${c('obj.fieldReadable')}`}
                      onCheckedChange={(v) => edit(field, v === true ? (row.editable ? 'edit' : 'read') : 'none')}
                    />
                  </MarkedCell>
                </td>
                <td className="text-center">
                  <MarkedCell adjust={adjust} kind="field" target={`${object}.${field}`} cell="editable" onRestore={() => restore(field, 'editable')}>
                    <Checkbox
                      checked={row.editable}
                      disabled={!onChange}
                      aria-label={`${labelOf(field)} ${c('obj.fieldEditable')}`}
                      onCheckedChange={(v) => edit(field, v === true ? 'edit' : row.readable ? 'read' : 'none')}
                    />
                  </MarkedCell>
                </td>
                {onChange && (
                  <td className="text-right">
                    {/* A field entry the app's set names is restored, never taken out (the door refuses it). */}
                    {!(app && appCarriesField(app, object, field)) && (
                      <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => edit(field, 'edit')}>
                        {c('obj.fieldRemove')}
                      </Button>
                    )}
                  </td>
                )}
              </tr>
            ))
          )}
        </tbody>
      </table>
      {onChange &&
        (picking ? (
          <select
            autoFocus
            className={SELECT_CLASS}
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) edit(e.target.value, 'read');
              setPicking(false);
            }}
            onBlur={() => setPicking(false)}
            data-testid="permission-set-field-pick"
          >
            <option value="">{c('obj.restrictPick')}</option>
            {unrestricted.map((f) => (
              <option key={f.name} value={f.name}>
                {f.label}
              </option>
            ))}
          </select>
        ) : (
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPicking(true)}>
            {c('obj.restrictField')}
          </Button>
        ))}
    </div>
  );
}

/**
 * objectstack#41283 — what Studio's Access group narrows on the shared editor:
 * the objects 「添加对象」 offers (the package's closure) and the groups it
 * lists them in, the apps 应用可见 lists (the package's own), and the line
 * under 「添加对象」. Setup passes none.
 */
export interface EditorTabNarrowing {
  /** Whether 「添加对象」 offers this object; absent: every object. */
  offerObject?: (name: string) => boolean;
  /** Said beside 「添加对象」. */
  addObjectHint?: string;
  /**
   * Which group 「添加对象」 lists this object under: groups by ascending
   * `rank`, each an optgroup titled `label`, objects in served order inside
   * one. Absent: one flat list, as before.
   */
  groupObject?: (name: string) => ObjectPickGroup;
  /** Whether 应用可见 lists this app (one the set already names is always listed); absent: every app. */
  offerApp?: (name: string) => boolean;
}

/** One optgroup of 「添加对象」: where it sorts, and its title. */
export interface ObjectPickGroup {
  rank: number;
  label: string;
}

/** `candidates` as optgroups: ascending rank, served order kept inside a group, empty groups absent. */
function groupedCandidates<T extends { name: string }>(
  candidates: readonly T[],
  groupObject: (name: string) => ObjectPickGroup,
): Array<{ group: ObjectPickGroup; members: T[] }> {
  const groups = new Map<number, { group: ObjectPickGroup; members: T[] }>();
  for (const o of candidates) {
    const group = groupObject(o.name);
    const entry = groups.get(group.rank) ?? { group, members: [] };
    entry.members.push(o);
    groups.set(group.rank, entry);
  }
  return [...groups.values()].sort((a, b) => a.group.rank - b.group.rank);
}

export function ObjectPermissionsTab({
  definition,
  onChange,
  offerObject,
  addObjectHint,
  groupObject,
  adjust,
  enforcedScopesOnly = false,
}: EditorTabProps &
  Pick<EditorTabNarrowing, 'offerObject' | 'addObjectHint' | 'groupObject'> & {
    /**
     * objectstack#42658 — offer only the record depths this deployment
     * enforces, plus the one a cell already holds. Setup passes it: its save
     * publishes at once, and the publish refuses the others. Studio does not:
     * it saves a draft, which the server only warns on.
     */
    enforcedScopesOnly?: boolean;
  }): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const { label, objects } = useObjectLabels();
  const [open, setOpen] = React.useState<string | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const rows = objectGrantsOf(definition);
  const ro = !onChange;
  const app = adjust?.editing ? adjust.app : null;
  // ADR-0168 R12: the hierarchy depths are offered only once the server says they are enforced.
  const hierarchyEnforced = useHierarchyScopesEnforced(app !== null || (enforcedScopesOnly && !ro));
  const columns: ObjectFlag[] = [...OBJECT_FLAG_COLUMNS];
  // An adjustment may not add a platform object or the all-objects entry (the door refuses both).
  const candidates = objects.filter(
    (o) =>
      !rows.some(([name]) => name === o.name) &&
      (!offerObject || offerObject(o.name)) &&
      (!app || (o.name !== '*' && !hasPlatformObjectPrefix(o.name))),
  );
  const needle = search.trim().toLowerCase();
  const found = app ? candidates.filter((o) => !needle || o.label.toLowerCase().includes(needle) || o.name.toLowerCase().includes(needle)) : candidates;
  const flag = (object: string, f: ObjectFlag, on: boolean) => onChange?.(withObjectFlag(definition, object, f, on));
  const restore = (object: string, cell: string) => app && onChange?.(withCellRestored(definition, app, 'object', object, cell));
  const scopeSelect = (object: string, key: 'readScope' | 'writeScope', value: unknown, testId: string) => (
    <MarkedCell adjust={adjust} kind="object" target={object} cell={key} onRestore={() => restore(object, key)}>
      <ScopeSelect
        value={value}
        disabled={ro}
        c={c}
        testId={testId}
        {...(app || enforcedScopesOnly ? { choices: scopeChoicesOf(value, hierarchyEnforced) } : {})}
        {...(app ? { offerDefault: !appSetsScope(app, object, key) } : {})}
        onChange={(s) => onChange?.(withObjectScope(definition, object, key, s))}
      />
    </MarkedCell>
  );

  return (
    <div className="space-y-2" data-testid="permission-set-objects">
      {rows.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{c('obj.empty')}</p>
      ) : (
        <div className="@container overflow-x-auto rounded-md border">
          <Table className={cn('text-xs', NARROW_OBJECTS_TABLE)}>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[8rem]">{c('obj.object')}</TableHead>
                {columns.map((f) => (
                  <TableHead key={f} className="whitespace-nowrap text-center">
                    {c(FLAG_KEY[f])}
                  </TableHead>
                ))}
                <TableHead className="whitespace-nowrap">{c('obj.readScope')}</TableHead>
                <TableHead className="whitespace-nowrap">{c('obj.writeScope')}</TableHead>
                {OBJECT_EXTRA_COLUMNS.map((f) => (
                  <TableHead
                    key={f}
                    className={cn('whitespace-nowrap text-center', (f === 'viewAllRecords' || f === 'modifyAllRecords') && 'text-red-700 dark:text-red-300')}
                    title={f === 'viewAllRecords' || f === 'modifyAllRecords' ? c('obj.allTitle') : undefined}
                  >
                    {c(FLAG_KEY[f])}
                  </TableHead>
                ))}
                <TableHead className="whitespace-nowrap">{c('obj.fields')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(([object, grant]) => {
                const restricted = restrictedFieldCount(definition, object);
                const expanded = open === object;
                const cell = (f: ObjectFlag) => (
                  <TableCell key={f} className="text-center">
                    <MarkedCell adjust={adjust} kind="object" target={object} cell={f} onRestore={() => restore(object, f)}>
                      <Checkbox
                        checked={grant[f] === true}
                        disabled={ro}
                        aria-label={`${label(object)} ${c(FLAG_KEY[f])}`}
                        onCheckedChange={(v) => flag(object, f, v === true)}
                        data-testid={`permission-set-flag-${f}`}
                      />
                    </MarkedCell>
                  </TableCell>
                );
                return (
                  <React.Fragment key={object}>
                    <TableRow data-object={object} data-testid="permission-set-object-row">
                      <TableCell className="font-medium">
                        {label(object)}
                        {adjust && (
                          <RowMarkLine
                            mark={rowMarkOf(adjust.marks, 'object', object)}
                            editing={!!app && !!onChange}
                            onRestore={() => app && onChange?.(withRowRestored(definition, app, 'object', object))}
                          />
                        )}
                      </TableCell>
                      {columns.map(cell)}
                      <TableCell>
                        {grant.viewAllRecords ? (
                          <span className="text-muted-foreground">{c('obj.all')}</span>
                        ) : (
                          scopeSelect(object, 'readScope', grant.readScope, 'permission-set-read-scope')
                        )}
                      </TableCell>
                      <TableCell>
                        {!(grant.allowEdit || grant.allowDelete) ? (
                          <span className="text-muted-foreground">—</span>
                        ) : grant.modifyAllRecords ? (
                          <span className="text-muted-foreground">{c('obj.all')}</span>
                        ) : (
                          scopeSelect(object, 'writeScope', grant.writeScope, 'permission-set-write-scope')
                        )}
                      </TableCell>
                      {OBJECT_EXTRA_COLUMNS.map(cell)}
                      <TableCell>
                        {object === '*' ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <button
                            type="button"
                            className="inline-flex items-center gap-0.5 break-keep text-start text-primary hover:underline"
                            onClick={() => setOpen(expanded ? null : object)}
                            aria-expanded={expanded}
                            data-testid="permission-set-fields-toggle"
                          >
                            {expanded ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
                            {restricted > 0 ? c('obj.fieldsRestricted', { n: restricted }) : c('obj.fieldsAll')}
                          </button>
                        )}
                      </TableCell>
                    </TableRow>
                    {expanded && (
                      <TableRow>
                        <TableCell colSpan={columns.length + OBJECT_EXTRA_COLUMNS.length + 4}>
                          <FieldRows definition={definition} object={object} onChange={onChange} adjust={adjust} />
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {onChange && app && adding && (
        <div className="max-w-md space-y-1 rounded-md border p-2" data-testid="permission-set-object-search">
          <input
            autoFocus
            type="search"
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
            placeholder={c('adj.addSearch')}
            aria-label={c('adj.addSearch')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="permission-set-object-search-input"
          />
          {found.length === 0 ? (
            <p className="px-1 text-xs text-muted-foreground">{c('adj.addNone')}</p>
          ) : (
            <ul className="max-h-48 overflow-auto text-sm">
              {found.slice(0, 50).map((o) => (
                <li key={o.name}>
                  <button
                    type="button"
                    className="w-full rounded px-2 py-1 text-left hover:bg-muted"
                    onClick={() => {
                      onChange(withObject(definition, o.name));
                      setAdding(false);
                      setSearch('');
                    }}
                    data-testid="permission-set-object-search-option"
                    data-object={o.name}
                  >
                    {o.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground" data-testid="permission-set-object-add-hint">
              {c('adj.addHint')}
            </span>
            <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setAdding(false)}>
              {c('adj.addCancel')}
            </Button>
          </div>
        </div>
      )}
      {onChange &&
        !(app && adding) &&
        (adding ? (
          <select
            autoFocus
            className={SELECT_CLASS}
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) onChange(withObject(definition, e.target.value));
              setAdding(false);
            }}
            onBlur={() => setAdding(false)}
            data-testid="permission-set-object-pick"
          >
            <option value="">{c('obj.addPick')}</option>
            {groupObject
              ? groupedCandidates(candidates, groupObject).map(({ group, members }) => (
                  <optgroup key={group.rank} label={group.label} data-testid="permission-set-object-pick-group">
                    {members.map((o) => (
                      <option key={o.name} value={o.name}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                ))
              : candidates.map((o) => (
                  <option key={o.name} value={o.name}>
                    {o.label}
                  </option>
                ))}
          </select>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="permission-set-object-add">
              {c('obj.add')}
            </Button>
            {(addObjectHint ?? (app ? c('adj.addHint') : undefined)) && (
              <span className="text-xs text-muted-foreground">{addObjectHint ?? c('adj.addHint')}</span>
            )}
          </div>
        ))}
      <p className="text-xs text-muted-foreground">{c('obj.hint')}</p>
    </div>
  );
}

// ─── System functions ──────────────────────────────────────────────────────

export interface CapabilityRow {
  name: string;
  label: string;
  description: string;
  source: PositionSource;
}

export function SystemFunctionsTab({
  definition,
  onChange,
  capabilities,
  adjust,
}: EditorTabProps & { capabilities: readonly CapabilityRow[] }): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  // A platform capability is named and described from the locale pack, any other by its registry entry (objectstack#41608).
  const capabilityLabel = useCapabilityLabel();
  const capabilityDescription = useCapabilityDescription();
  const granted = systemPermissionsOf(definition);
  const known = new Set(capabilities.map((cap) => cap.name));
  const rows: CapabilityRow[] = [
    ...capabilities,
    ...granted
      .filter((g) => !known.has(g))
      .map((name) => ({ name, label: name, description: c('sys.unknown'), source: { kind: 'platform' } as PositionSource })),
  ].map((cap) => ({
    ...cap,
    label: capabilityLabel(cap.name, cap.label),
    description: capabilityDescription(cap.name, cap.description) ?? '',
  }));
  return (
    <div className="space-y-2" data-testid="permission-set-system">
      <p className="text-xs text-muted-foreground">{c('sys.hint')}</p>
      {rows.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{c('sys.empty')}</p>
      ) : (
        <div className="divide-y rounded-md border">
          {rows.map((cap) => (
            <div key={cap.name} className="flex items-start gap-3 px-3 py-2" data-capability={cap.name}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-sm">
                  <span className="font-medium">{cap.label}</span>
                  {cap.source.kind === 'app' && (
                    <Badge
                      variant="outline"
                      className="border-transparent bg-blue-50 text-[11px] font-normal text-blue-700 dark:bg-blue-950 dark:text-blue-300"
                    >
                      {c('sys.declaredBy', { app: cap.source.app })}
                    </Badge>
                  )}
                </div>
                {cap.description && <div className="text-xs text-muted-foreground">{cap.description}</div>}
              </div>
              <MarkedCell
                adjust={adjust}
                kind="systemPermission"
                target={cap.name}
                onRestore={() => adjust?.editing && onChange?.(withCellRestored(definition, adjust.app, 'systemPermission', cap.name))}
              >
                <Switch
                  checked={granted.includes(cap.name)}
                  disabled={!onChange}
                  aria-label={cap.label}
                  onCheckedChange={(v) => onChange?.(withSystemPermission(definition, cap.name, v === true))}
                  data-testid="permission-set-capability-switch"
                />
              </MarkedCell>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Record access rules ───────────────────────────────────────────────────

const USER_ATTRS = ['id', 'email', 'organization_id'] as const;

function ruleKind(rule: RecordRule): 'select' | 'check' | 'other' {
  if (rule.operation === 'select') return 'select';
  if (typeof rule.check === 'string' && rule.check.trim()) return 'check';
  return 'other';
}

function ruleText(rule: RecordRule, c: PermissionSetsC, fieldLabel: (object: string, field: string) => string): string {
  const simple = simpleRuleOf(rule);
  if (!simple) return String(rule.using ?? rule.check ?? '');
  const attr = (USER_ATTRS as readonly string[]).includes(simple.userField)
    ? c(`rules.attr.${simple.userField}` as PermissionSetsCopyKey)
    : simple.userField;
  return `${fieldLabel(rule.object, simple.field)} ${c(simple.op === '==' ? 'rules.equals' : 'rules.notEquals')} ${c('rules.currentAttr', { attr })}`;
}

function RuleDialog({
  definition,
  editing,
  onClose,
  onSave,
}: {
  definition: SetDefinition;
  editing: RecordRule | null;
  onClose: () => void;
  onSave: (rule: RecordRule) => void;
}) {
  const { c } = usePermissionSetsCopy();
  const { label } = useObjectLabels();
  const objects = objectGrantsOf(definition)
    .map(([name]) => name)
    .filter((n) => n !== '*');
  const simple = editing ? simpleRuleOf(editing) : null;
  const [object, setObject] = React.useState(editing?.object ?? objects[0] ?? '');
  const [kind, setKind] = React.useState<'select' | 'check'>(editing && ruleKind(editing) === 'check' ? 'check' : 'select');
  const [field, setField] = React.useState(simple?.field ?? '');
  const [op, setOp] = React.useState<SimpleRule['op']>(simple?.op ?? '==');
  const [attr, setAttr] = React.useState(simple?.userField ?? 'id');
  const fields = useObjectFields(object);
  const fieldLabel = (o: string, f: string) => (o === object ? fields.find((x) => x.name === f)?.label ?? f : f);
  const ready = object !== '' && field !== '';

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="permission-set-rule-dialog">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            const using = usingOf({ field, op, userField: attr });
            const name = editing?.name ?? newRuleName(definition, object, field);
            onSave({
              ...(editing ?? {}),
              name,
              object,
              operation: kind === 'select' ? 'select' : 'update',
              using,
              ...(kind === 'check' ? { check: using } : { check: undefined }),
            } as RecordRule);
          }}
        >
          <DialogHeader>
            <DialogTitle>{c(editing ? 'rules.editTitle' : 'rules.addTitle')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="rule-object">{c('rules.object')}</Label>
            <select id="rule-object" className={cn(SELECT_CLASS, 'h-9 w-full text-sm')} value={object} onChange={(e) => setObject(e.target.value)}>
              {objects.map((o) => (
                <option key={o} value={o}>
                  {label(o)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rule-kind">{c('rules.kind')}</Label>
            <select
              id="rule-kind"
              className={cn(SELECT_CLASS, 'h-9 w-full text-sm')}
              value={kind}
              onChange={(e) => setKind(e.target.value === 'check' ? 'check' : 'select')}
            >
              <option value="select">{c('rules.kindSelect')}</option>
              <option value="check">{c('rules.kindCheck')}</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label>{c('rules.condition')}</Label>
            <div className="flex flex-wrap gap-1.5">
              <select className={cn(SELECT_CLASS, 'h-9 text-sm')} value={field} onChange={(e) => setField(e.target.value)} aria-label={c('rules.pickField')} data-testid="rule-field">
                <option value="">{c('rules.pickField')}</option>
                {fields.map((f) => (
                  <option key={f.name} value={f.name}>
                    {f.label}
                  </option>
                ))}
              </select>
              <select className={cn(SELECT_CLASS, 'h-9 text-sm')} value={op} onChange={(e) => setOp(e.target.value === '!=' ? '!=' : '==')} aria-label={c('rules.condition')}>
                <option value="==">{c('rules.equals')}</option>
                <option value="!=">{c('rules.notEquals')}</option>
              </select>
              <select className={cn(SELECT_CLASS, 'h-9 text-sm')} value={attr} onChange={(e) => setAttr(e.target.value)} aria-label={c('rules.currentUser')}>
                {USER_ATTRS.map((a) => (
                  <option key={a} value={a}>
                    {c('rules.currentAttr', { attr: c(`rules.attr.${a}` as PermissionSetsCopyKey) })}
                  </option>
                ))}
              </select>
            </div>
            {editing && <p className="text-xs text-muted-foreground">{c('rules.current', { text: ruleText(editing, c, fieldLabel) })}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {c('new.cancel')}
            </Button>
            <Button type="submit" disabled={!ready} data-testid="rule-save">
              {c('rules.done')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RecordRulesTab({ definition, onChange, adjust }: EditorTabProps): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const { label } = useObjectLabels();
  const rules = recordRulesOf(definition);
  const [editing, setEditing] = React.useState<RecordRule | 'new' | null>(null);
  const [removing, setRemoving] = React.useState<RecordRule | null>(null);
  const fieldLabel = (_o: string, f: string) => f;
  const kindLabel = (r: RecordRule) => {
    const k = ruleKind(r);
    return c(k === 'select' ? 'rules.kindSelect' : k === 'check' ? 'rules.kindCheck' : 'rules.kindOther');
  };
  return (
    <div className="space-y-2" data-testid="permission-set-rules">
      <p className="text-xs text-muted-foreground">{c('rules.hint')}</p>
      {adjust?.editing && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground" data-testid="permission-set-rules-read-only">
          {c('adj.rulesReadOnly')}
        </p>
      )}
      {rules.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{c('rules.empty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table className="text-sm">
            <TableHeader>
              <TableRow>
                <TableHead>{c('rules.object')}</TableHead>
                <TableHead>{c('rules.kind')}</TableHead>
                <TableHead>{c('rules.condition')}</TableHead>
                {onChange && <TableHead />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.map((r) => {
                const simple = simpleRuleOf(r);
                return (
                  <TableRow key={r.name} data-rule={r.name}>
                    <TableCell>{label(r.object)}</TableCell>
                    <TableCell className="whitespace-nowrap">{kindLabel(r)}</TableCell>
                    <TableCell>
                      <span className={cn(!simple && 'font-mono text-xs')}>{ruleText(r, c, fieldLabel)}</span>
                      {!simple && onChange && <div className="text-xs text-muted-foreground">{c('rules.notSimple')}</div>}
                    </TableCell>
                    {onChange && (
                      <TableCell className="whitespace-nowrap text-right">
                        {simple && (
                          <Button type="button" size="sm" variant="outline" className="mr-1 h-7 text-xs" onClick={() => setEditing(r)}>
                            {c('rules.change')}
                          </Button>
                        )}
                        <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setRemoving(r)}>
                          {c('rules.remove')}
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {onChange && objectGrantsOf(definition).some(([o]) => o !== '*') && (
        <Button type="button" size="sm" variant="outline" onClick={() => setEditing('new')} data-testid="permission-set-rule-add">
          {c('rules.add')}
        </Button>
      )}
      {editing && onChange && (
        <RuleDialog
          definition={definition}
          editing={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={(rule) => {
            onChange(withRecordRule(definition, rule, editing === 'new' ? undefined : editing.name));
            setEditing(null);
          }}
        />
      )}
      {removing && onChange && (
        <ConfirmWriteDialog
          testId="permission-set-rule-remove"
          title={c('rules.deleteTitle')}
          body={c(ruleKind(removing) === 'select' ? 'rules.deleteSelect' : 'rules.deleteCheck', {
            obj: label(removing.object),
            cond: ruleText(removing, c, fieldLabel),
          })}
          confirm={c('rules.remove')}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            onChange(withoutRecordRule(definition, removing.name));
            return null;
          }}
        />
      )}
    </div>
  );
}

// ─── App visibility ────────────────────────────────────────────────────────

export function AppVisibilityTab({
  definition,
  onChange,
  offerApp,
  adjust,
}: EditorTabProps & Pick<EditorTabNarrowing, 'offerApp'>): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  const { items } = useMetadataType('app');
  const apps = (Array.isArray(items) ? items : [])
    .filter((a) => a && typeof a.name === 'string')
    .filter((a) => !offerApp || offerApp(a.name as string))
    .map((a) => ({ name: a.name as string, label: typeof a.label === 'string' && a.label ? a.label : (a.name as string) }));
  const known = new Set(apps.map((a) => a.name));
  for (const name of Object.keys(definition.tabPermissions ?? {})) if (!known.has(name)) apps.push({ name, label: name });
  return (
    <div className="space-y-2" data-testid="permission-set-apps">
      <p className="text-xs text-muted-foreground">{c('apps.hint')}</p>
      {apps.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{c('apps.empty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table className="text-sm">
            <TableHeader>
              <TableRow>
                <TableHead>{c('apps.app')}</TableHead>
                <TableHead>{c('apps.visibility')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {apps.map((a) => (
                <TableRow key={a.name} data-app={a.name}>
                  <TableCell>{a.label}</TableCell>
                  <TableCell>
                    <MarkedCell
                      adjust={adjust}
                      kind="tab"
                      target={a.name}
                      onRestore={() => adjust?.editing && onChange?.(withCellRestored(definition, adjust.app, 'tab', a.name))}
                    >
                      <select
                        className={cn(SELECT_CLASS, 'h-8 text-sm')}
                        value={appVisibilityOf(definition, a.name)}
                        disabled={!onChange}
                        aria-label={`${a.label} ${c('apps.visibility')}`}
                        onChange={(e) =>
                          onChange?.(withAppVisibility(definition, a.name, e.target.value as (typeof APP_VISIBILITY)[number]))
                        }
                        data-testid="permission-set-app-visibility"
                      >
                        {APP_VISIBILITY.filter(
                          // An app visibility the app's set names can be changed in an adjustment, not taken out.
                          (v) => v !== 'unset' || !adjust?.editing || !appNamesTab(adjust.app, a.name) || appVisibilityOf(definition, a.name) === 'unset',
                        ).map((v) => (
                          <option key={v} value={v}>
                            {c(`apps.${v}` as PermissionSetsCopyKey)}
                          </option>
                        ))}
                      </select>
                    </MarkedCell>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
