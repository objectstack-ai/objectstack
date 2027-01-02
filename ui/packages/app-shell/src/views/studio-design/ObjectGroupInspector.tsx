// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ObjectGroupInspector — the right-rail property panel for a **field group**
 * (section) selected in the Studio Data → Form → Layout designer.
 *
 * Fields open the shared `ObjectFieldInspector`; groups had no inspector at all
 * (they could only be renamed inline in the designer). This panel gives a group
 * its own selection target, exposing the properties the form renderer actually
 * consumes: the group's **label**, its **collapse behaviour** (the
 * spec-canonical `collapse` enum that `@objectstack/spec`'s
 * `deriveFieldGroupLayout` reads) and, for a group of fields, its record-page
 * **column count** (`columns`, #39711). `icon`/`description` exist on the spec but no
 * renderer consumes them yet, so — per the repo's "no dead metadata" rule — they
 * are preserved on round-trip but not surfaced as editable controls here.
 *
 * A group that places a related table also edits that table's settings
 * ({@link PLACED_TABLE_KEYS}, objectstack#48268): the rows the served object
 * form declares for them, drawn by `SchemaForm`.
 *
 * Persistence mirrors the field inspector: edits are a shallow `fieldGroups`
 * patch through the pillar's existing draft → publish (`onPatch`).
 */

import * as React from 'react';
import {
  InspectorShell,
  InspectorTextField,
  InspectorSelectField,
  InspectorEmptyState,
} from '../metadata-admin/inspectors/_shared.js';
import { SchemaForm } from '../metadata-admin/SchemaForm.js';
import type { FormFieldSpec, FormViewSpec } from '../metadata-admin/form-spec.js';
import { fallbackFormPatch } from '../metadata-admin/inspectors/fallbackFormPatch.js';
import { servedFormRows } from '../metadata-admin/inspectors/servedFormRows.js';
import { groupMembership, readFields, readGroups, updateGroup } from '../metadata-admin/previews/object-fields-io.js';
import { t, tFormat } from '../metadata-admin/i18n.js';
import { groupColumnsFromSelect, groupColumnsSelectValue, readGroupColumns } from './groupColumnsControl.js';
import {
  acceptRelatedListEntries,
  relationshipEntry,
  relationshipLabel,
  relationshipsNamedBy,
  useRelatedListCatalog,
} from './relatedListVocabulary.js';

/**
 * The group keys that describe the table its `relatedList` places. The spec
 * refuses each one on a group that places none, so a write that takes the
 * table off, or puts another child's in its place, takes them off with it.
 * `ObjectGroupInspector.tableSettings-48268.test.tsx` holds this list to the
 * keys `ObjectFieldGroupSchema` refuses there.
 */
const PLACED_TABLE_KEYS = [
  'initialRows',
  'tableColumns',
  'formColumns',
  'inlineEdit',
  'amountField',
  'detailEditableWhilePendingReason',
] as const;

/** The patch that takes every setting of the placed table off. */
const NO_TABLE_SETTINGS = Object.fromEntries(PLACED_TABLE_KEYS.map((key) => [key, undefined]));

export interface ObjectGroupInspectorProps {
  /** Object metadata draft (reads `fieldGroups`, and `fields` for a group's members). */
  draft: Record<string, unknown>;
  /** The object's name — the parent a placed related table's relationship points at. */
  objectName?: string;
  /** Key of the selected field group. */
  groupKey: string;
  /** Persist a partial object-draft patch (fieldGroups) + mark dirty. */
  onPatch: (patch: Record<string, unknown>) => void;
  /** Clear the selection (closes the panel). */
  onClose: () => void;
  /** Courtesy gate: panel stays viewable but controls are disabled. */
  readOnly?: boolean;
  locale?: string;
  /** The served `object` form layout: its `fieldGroups` rows draw the placed table's settings. */
  objectForm?: FormViewSpec;
}

type CollapseMode = 'none' | 'expanded' | 'collapsed';

export function ObjectGroupInspector({
  draft,
  objectName,
  groupKey,
  onPatch,
  onClose,
  readOnly = false,
  locale,
  objectForm,
}: ObjectGroupInspectorProps): React.ReactElement {
  const tr = React.useCallback((key: string) => t(key, locale), [locale]);
  const groups = React.useMemo(() => readGroups(draft.fieldGroups), [draft.fieldGroups]);
  const group = groups.find((g) => g.key === groupKey);
  const parentName = objectName || (typeof draft.name === 'string' ? draft.name : '');
  const { relationships, ready } = useRelatedListCatalog(parentName, draft);
  const memberCount = React.useMemo(
    // A group's own `fields` list, else the older `Field.group` (objectstack#35900).
    () => groupMembership(readFields(draft.fields), draft.fieldGroups).members.get(groupKey)?.length ?? 0,
    [draft.fields, draft.fieldGroups, groupKey],
  );

  if (!group) {
    return (
      <InspectorShell
        kindLabel={tr('engine.studio.designer.group.kind')}
        title={groupKey}
        onClose={onClose}
        closeLabel={tr('engine.studio.close')}
      >
        <InspectorEmptyState message={tr('engine.studio.designer.group.missing')} />
      </InspectorShell>
    );
  }

  // Current collapse mode, tolerant of the legacy boolean aliases so a group
  // authored with `collapsed: true` (no `collapse`) still shows correctly.
  const mode: CollapseMode =
    group.collapse ?? (group.collapsed ? 'collapsed' : group.collapsible ? 'expanded' : 'none');

  const setMode = (next: CollapseMode) =>
    onPatch({
      fieldGroups: updateGroup(groups, group.key, {
        // 'none' is the spec default → drop the key entirely to keep metadata
        // clean; otherwise write the canonical enum and drop the legacy aliases
        // so there is exactly one source of truth.
        collapse: next === 'none' ? undefined : next,
        collapsible: undefined,
        collapsed: undefined,
        defaultExpanded: undefined,
      }),
    });

  return (
    <InspectorShell
      kindLabel={tr('engine.studio.designer.group.kind')}
      title={group.label || group.key}
      onClose={onClose}
      closeLabel={tr('engine.studio.close')}
    >
      <InspectorTextField
        label={tr('engine.studio.designer.group.nameLabel')}
        value={group.label}
        onCommit={(v) => onPatch({ fieldGroups: updateGroup(groups, group.key, { label: v }) })}
        disabled={readOnly}
        testId="group-label"
      />
      <InspectorSelectField
        label={tr('engine.studio.designer.group.collapseLabel')}
        value={mode}
        onCommit={(v) => setMode((v || 'none') as CollapseMode)}
        disabled={readOnly}
        options={[
          { value: 'none', label: tr('engine.studio.designer.group.collapseNone') },
          { value: 'expanded', label: tr('engine.studio.designer.group.collapseExpanded') },
          { value: 'collapsed', label: tr('engine.studio.designer.group.collapseCollapsed') },
        ]}
      />
      <p className="text-[11px] leading-4 text-muted-foreground">
        {tr('engine.studio.designer.group.collapseHint')}
      </p>
      {typeof group.relatedList !== 'string' && (
        // #39711 — a group placing a related table draws no fields, and the
        // parse refuses `columns` on it, so only a group of fields offers it.
        <div className="space-y-1" data-testid="group-columns">
          <InspectorSelectField
            label={tr('engine.studio.designer.group.columnsOnRecordPage')}
            value={groupColumnsSelectValue(readGroupColumns(group))}
            onCommit={(v) =>
              onPatch({ fieldGroups: updateGroup(groups, group.key, { columns: groupColumnsFromSelect(v) }) })
            }
            disabled={readOnly}
            options={[
              { value: '', label: tr('engine.studio.designer.group.columnsAuto') },
              { value: '1', label: tr('engine.studio.designer.group.columnsOne') },
              { value: '2', label: tr('engine.studio.designer.group.columnsTwo') },
            ]}
          />
          <p className="text-[11px] leading-4 text-muted-foreground">
            {tr('engine.studio.designer.group.columnsOnRecordPageHint')}
          </p>
        </div>
      )}
      <RelatedTablePlacement
        groups={groups}
        group={group}
        relationships={relationships}
        ready={ready}
        memberCount={memberCount}
        onPatch={onPatch}
        readOnly={readOnly}
        tr={tr}
        locale={locale}
      />
      {typeof group.relatedList === 'string' && (
        <PlacedTableSettings
          // Another group's, or another child's, settings start a fresh form.
          key={`${group.key}:${group.relatedList}`}
          group={group}
          objectForm={objectForm}
          onPatchGroup={(patch) => onPatch({ fieldGroups: updateGroup(groups, group.key, patch) })}
          readOnly={readOnly}
        />
      )}
    </InspectorShell>
  );
}

/**
 * The schema of a set of form rows, as far as `SchemaForm` needs one to pick
 * each row's control. The served object schema says nothing about a group's
 * keys: the entry is transformed at parse, so its shape is erased there, and a
 * text or number row with no schema is drawn as a JSON box.
 */
function rowsSchema(rows: readonly FormFieldSpec[]): Record<string, unknown> {
  const node = (row: FormFieldSpec): Record<string, unknown> => {
    if (row.type === 'text' || row.type === 'textarea') return { type: 'string' };
    if (row.type === 'number') return { type: 'number' };
    if (row.type === 'repeater') {
      const columns = (row.fields ?? []).map((f) => (typeof f === 'string' ? { field: f } : f));
      return { type: 'array', items: rowsSchema(columns) };
    }
    return {};
  };
  return { type: 'object', properties: Object.fromEntries(rows.map((row) => [row.field, node(row)])) };
}

/**
 * objectstack#48268 — the settings of the table a group places. The object
 * page leaves `fieldGroups` out of its settings form, because the canvas edits
 * it, so this panel is the only place they can be edited. Nothing is drawn by
 * hand: the rows, with their labels and help texts, are the ones the served
 * object form declares under `fieldGroups`.
 */
function PlacedTableSettings({
  group,
  objectForm,
  onPatchGroup,
  readOnly,
}: {
  group: ReturnType<typeof readGroups>[number];
  objectForm?: FormViewSpec;
  onPatchGroup: (patch: Record<string, unknown>) => void;
  readOnly: boolean;
}): React.ReactElement | null {
  const face = React.useMemo(() => {
    const rows = (servedFormRows(objectForm, ['fieldGroups'])[0]?.fields ?? [])
      .map((row) => (typeof row === 'string' ? { field: row } : row))
      .filter((row) => (PLACED_TABLE_KEYS as readonly string[]).includes(row.field));
    if (!objectForm || rows.length === 0) return undefined;
    const form: FormViewSpec = { ...objectForm, type: 'simple', sections: [{ fields: rows }], groups: undefined };
    return { schema: rowsSchema(rows), form };
  }, [objectForm]);
  if (!face) return null;
  const value = group as unknown as Record<string, unknown>;
  return (
    <div data-testid="group-table-settings">
      <SchemaForm
        schema={face.schema}
        form={face.form}
        value={value}
        readOnly={readOnly}
        onChange={(next) => {
          const patch = fallbackFormPatch(value, next);
          // An emptied list is "not set": the spec refuses an empty one.
          for (const key of PLACED_TABLE_KEYS) {
            const list = patch[key];
            if (Array.isArray(list) && list.length === 0) patch[key] = undefined;
          }
          onPatchGroup(patch);
        }}
      />
    </div>
  );
}

/**
 * objectstack#27069 — a field group may stand for a related list's BODY TABLE
 * instead of a section of fields: `relatedList` names one inbound relationship
 * (the vocabulary the object's `relatedLists` editor uses) and the record page
 * draws that table at the group's position in the details column.
 *
 * What the picker can write is held to what the spec accepts:
 *  - only inbound relationships a group may place are offered
 *    (objectstack#27478, objectstack#35889, objectstack#41413): any lookup or
 *    master-detail list the FK does not hide with `relatedList: false` — the
 *    group makes it a body table, since where a child's table sits is the
 *    parent's declaration, never the FK's. The verdict is
 *    `isPlaceable` (`@objectstack/spec`'s `isGroupPlaceableRelationship`), the
 *    predicate the spec's refusal reads too. A pick is checked against them before it is written (a
 *    name matching none, or naming a list that is not a body table, is refused
 *    at `defineStack` and by the publish door's lint);
 *  - a stored value naming a hidden list stays visible, with a line saying
 *    why the page draws nothing for it, so the author can clear it or show
 *    the relationship again;
 *  - a group that still holds fields cannot be made a table (the object parse
 *    refuses a field whose group is a table group), so the picker is withheld
 *    until its fields move elsewhere;
 *  - a relationship another group already places is not offered again.
 */
function RelatedTablePlacement({
  groups,
  group,
  relationships,
  ready,
  memberCount,
  onPatch,
  readOnly,
  tr,
  locale,
}: {
  groups: ReturnType<typeof readGroups>;
  group: ReturnType<typeof readGroups>[number];
  relationships: ReturnType<typeof useRelatedListCatalog>['relationships'];
  ready: boolean;
  memberCount: number;
  onPatch: (patch: Record<string, unknown>) => void;
  readOnly: boolean;
  tr: (key: string) => string;
  locale?: string;
}): React.ReactElement {
  const current = typeof group.relatedList === 'string' ? group.relatedList : '';
  const placedElsewhere = new Set(
    groups
      .filter((g) => g.key !== group.key && typeof g.relatedList === 'string')
      .flatMap((g) => relationshipsNamedBy(g.relatedList as string, relationships)),
  );
  // Every relationship an entry names must be a body table (a bare child name
  // names all of that child's FKs); the spec refuses the entry otherwise.
  const namesBodyTablesOnly = (entry: string) => {
    const named = relationshipsNamedBy(entry, relationships);
    return named.length > 0 && named.every((r) => r.isPlaceable);
  };
  const options = relationships
    .filter((r) => r.isPlaceable)
    .filter((r) => !placedElsewhere.has(r) || relationshipsNamedBy(current, relationships).includes(r))
    .map((r) => {
      const entry = relationshipEntry(r, relationships);
      return { value: entry, label: `${relationshipLabel(r)} (${entry})` };
    });
  // A stored value the picker would not offer — it names a side card or a
  // hidden list — is still shown, so the select does not read as "None".
  const currentNotBody = ready && current !== '' && relationshipsNamedBy(current, relationships).length > 0
    && !namesBodyTablesOnly(current);
  if (currentNotBody && !options.some((o) => o.value === current)) options.push({ value: current, label: current });
  const blockedByFields = memberCount > 0;
  const commit = (v: string) => {
    if (!v) {
      onPatch({ fieldGroups: updateGroup(groups, group.key, { relatedList: undefined, ...NO_TABLE_SETTINGS }) });
      return;
    }
    // The pre-write check, shared with the relatedLists editor, plus the body
    // table rule a group's entry answers to.
    if (blockedByFields || acceptRelatedListEntries([v], relationships).length === 0) return;
    if (!namesBodyTablesOnly(v)) return;
    // A group placing a table holds no fields, so a `fields` list naming none
    // of the object's fields (the only kind left once the check above passed)
    // goes with the change (objectstack#35900). So does `columns`: a table
    // has no fields to lay out, the schema refuses `columns` beside
    // `relatedList`, and a table group shows no columns control to take it off.
    // objectstack#48268 — the table's settings name the fields of the child
    // placed so far, so they go too, unless the pick is another spelling of
    // the same relationship.
    const placed = relationshipsNamedBy(current, relationships);
    const picked = relationshipsNamedBy(v, relationships);
    const sameTable = placed.length === picked.length && picked.every((r) => placed.includes(r));
    onPatch({
      fieldGroups: updateGroup(groups, group.key, {
        relatedList: v,
        fields: undefined,
        columns: undefined,
        ...(sameTable ? {} : NO_TABLE_SETTINGS),
      }),
    });
  };
  return (
    <div className="space-y-1" data-testid="group-related-table">
      <InspectorSelectField
        label={tr('engine.studio.designer.group.relatedListLabel')}
        value={current}
        onCommit={commit}
        disabled={readOnly || !ready || (blockedByFields && !current)}
        options={[{ value: '', label: tr('engine.studio.designer.group.relatedListNone') }, ...options]}
      />
      <p className="text-[11px] leading-4 text-muted-foreground" data-testid="group-related-table-hint">
        {!ready
          ? tr('engine.studio.designer.group.relatedListLoading')
          : blockedByFields
            ? tr('engine.studio.designer.group.relatedListHasFields')
            : tr('engine.studio.designer.group.relatedListHint')}
      </p>
      {currentNotBody && (
        <p className="text-[11px] leading-4 text-destructive" data-testid="group-related-table-not-body">
          {tFormat('engine.studio.designer.group.relatedListNotBody', locale, { entry: current })}
        </p>
      )}
    </div>
  );
}
