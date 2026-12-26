// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45858 — a switch that is on while it is unset says so in the
 * published JSON Schema (`default: true`, from `.meta({ default: true })`), and
 * a parse writes nothing: the key stays unset in what is stored and published.
 *
 * Studio draws an unset switch by that `default`. What each reader does without
 * the key is held equal to it beside the reader: `exportCsv` below, the Gantt
 * keys in `@object-ui/plugin-gantt`, the others in `@object-ui/app-shell`
 * (`declaredSwitchDefaults-45858.test.tsx`).
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FieldSchema } from '../data/field.zod';
import { MANAGED_BY_WRITE_LOCKED_BUCKETS, resolveCrudAffordances } from '../data/crud-affordances';
import { ObjectSchema } from '../data/object.zod';
import { ReportExportOptionsSchema } from './list-view-export-options';
import { InterfacePageConfigSchema } from './page.zod';
import { GanttConfigSchema, KanbanConfigSchema, ListViewSchema } from './view.zod';

type Node = { default?: unknown; properties?: Record<string, Node>; anyOf?: Node[] };

/** The node at `path` in the JSON Schema of `schema`, in the derivation `/meta/types` serves. */
function published(schema: z.ZodType, path: string): Node | undefined {
  const root = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' }) as Node;
  return path.split('.').reduce<Node | undefined>((node, key) => node?.properties?.[key], root);
}

const BOARD = { groupByField: 'status', columns: ['name'] };
const GANTT = { startDateField: 'starts', endDateField: 'ends', titleField: 'name' };
const BANDS = [{ key: 'day', label: 'Day', start: '08:00', end: '20:00' }];
const LIST = { type: 'grid', columns: ['name'], data: { provider: 'object', object: 'task' } };

const SWITCHES: ReadonlyArray<{ schema: z.ZodType; path: string; without: Record<string, unknown> }> = [
  { schema: KanbanConfigSchema, path: 'showFieldLabels', without: BOARD },
  { schema: KanbanConfigSchema, path: 'hideEmptyFields', without: BOARD },
  { schema: GanttConfigSchema, path: 'autoZoomToFilter', without: GANTT },
  { schema: GanttConfigSchema, path: 'dependencyTypes', without: GANTT },
  { schema: GanttConfigSchema, path: 'interactions.move', without: { ...GANTT, interactions: {} } },
  { schema: GanttConfigSchema, path: 'interactions.resize', without: { ...GANTT, interactions: {} } },
  { schema: GanttConfigSchema, path: 'interactions.progress', without: { ...GANTT, interactions: {} } },
  { schema: GanttConfigSchema, path: 'interactions.link', without: { ...GANTT, interactions: {} } },
  { schema: GanttConfigSchema, path: 'timeSegments.showMidnight', without: { ...GANTT, timeSegments: { bands: BANDS } } },
  { schema: ListViewSchema, path: 'resizable', without: LIST },
  { schema: ListViewSchema, path: 'compactToolbar', without: LIST },
  { schema: ListViewSchema, path: 'showRecordCount', without: LIST },
  { schema: InterfacePageConfigSchema, path: 'showRecordCount', without: {} },
  { schema: ReportExportOptionsSchema, path: 'includeHeaders', without: {} },
  { schema: FieldSchema, path: 'showOnCreate', without: { type: 'text' } },
  { schema: ObjectSchema, path: 'userActions.exportCsv', without: { name: 'task', fields: { name: { type: 'text' } }, userActions: {} } },
];

const at = (value: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], value);

describe('a switch that is on while unset (objectstack#45858)', () => {
  it.each(SWITCHES)('$path: the published schema says `default: true`', ({ schema, path }) => {
    expect(published(schema, path)?.default).toBe(true);
  });

  it.each(SWITCHES)('$path: a parse leaves the unset key unset', ({ schema, path, without }) => {
    const parsed = schema.safeParse(without);
    expect(parsed.error?.issues ?? []).toEqual([]);
    const parent = path.includes('.') ? at(parsed.data, path.slice(0, path.lastIndexOf('.'))) : parsed.data;
    expect(parent).toBeTypeOf('object');
    expect(parent).not.toHaveProperty(path.slice(path.lastIndexOf('.') + 1));
  });

  it('`userActions.exportCsv`: every bucket offers the export without the key, as declared', () => {
    const declared = published(ObjectSchema, 'userActions.exportCsv')?.default;
    const buckets = ['platform', 'config', 'system-data', 'engine-owned', 'append-only', 'better-auth', ...MANAGED_BY_WRITE_LOCKED_BUCKETS];
    for (const managedBy of buckets) {
      expect(resolveCrudAffordances({ managedBy, userActions: {} }).exportCsv).toBe(declared);
      expect(resolveCrudAffordances({ managedBy, userActions: { exportCsv: !declared } }).exportCsv).toBe(!declared);
    }
  });
});
