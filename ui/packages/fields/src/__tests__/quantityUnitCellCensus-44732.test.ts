/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Every place that draws a record field through the shared cell renderer says
 * here how a quantity gets its unit (objectstack-ai/objectstack#44732).
 *
 * A quantity's unit stands in the row, not in the value (ADR-0158): the cell
 * names it only when its host hands it the row (`dependentValues`), and a field
 * that a quantity points at for its unit is drawn by the unit's name only when
 * the host asked the object which field that is (`withObjectUnitCode`). A host
 * that forgets shows a bare number, and nothing fails. Three cards found such
 * hosts one by one; this test reads the callers off the tree, so a new one is
 * red until it is declared.
 *
 * What it reads: the calls to the names in `RESOLVERS`, in every shipped source
 * file of `packages/*` and `apps/*`, by the TypeScript AST (a comment is no
 * call). What it cannot see: a host that is handed an already resolved
 * renderer, and whether the row it hands over is the right one. The behaviour
 * is pinned by each host's own tests.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const here = path.dirname(fileURLToPath(import.meta.url));
// packages/fields/src/__tests__ -> the ui workspace root
const uiRoot = path.resolve(here, '../../../..');

/** The shared cell renderer's resolver, and the two wrappers that answer it. */
const RESOLVERS = new Set([
  'getCellRenderer',
  'getCellRendererResolver',
  'resolveGridCellRendering',
  'gridCellRendererForFixedKey',
]);

type Carries =
  /** This file asks `withObjectUnitCode` and hands the cell its row. */
  | { how: 'itself' }
  /** The named file does both for it. */
  | { how: 'through'; file: string }
  /** No quantity of a record is drawn here, or not of one record. */
  | { how: 'no-quantity'; why: string }
  /** A quantity (or a unit column) is drawn here without what it needs. */
  | { how: 'gap'; why: string };

const SELF: Carries = { how: 'itself' };
const through = (file: string): Carries => ({ how: 'through', file });
const noQuantity = (why: string): Carries => ({ how: 'no-quantity', why });
const gap = (why: string): Carries => ({ how: 'gap', why });

const GRID_COLUMNS = 'packages/plugin-grid/src/objectGridGenerateColumns.tsx';

/** File -> the number of resolver calls in it, and how they carry the unit. */
const CALLERS: Record<string, { calls: number; carries: Carries }> = {
  // The shared renderer and its wrappers.
  'packages/fields/src/index.tsx': {
    calls: 1,
    carries: noQuantity('the lookup of a declared widget face; its caller hands the row'),
  },
  'packages/plugin-grid/src/cellRendererResolution.ts': {
    calls: 3,
    carries: noQuantity('the grid\'s resolver: it answers a renderer and draws nothing'),
  },

  // Hosts that draw an object's fields.
  'packages/fields/src/RecordHoverCard.tsx': { calls: 1, carries: SELF },
  'packages/fields/src/widgets/LookupField.tsx': {
    calls: 2,
    carries: through('packages/fields/src/widgets/lookupColumnDisplay.tsx'),
  },
  // The row is the dialog's own values, and the object's fields are its params.
  'packages/app-shell/src/views/ActionParamDialog.tsx': { calls: 1, carries: SELF },
  'packages/app-shell/src/views/approval-decision/submittedFieldFace.tsx': { calls: 1, carries: SELF },
  'packages/plugin-dashboard/src/recordFields.tsx': { calls: 1, carries: SELF },
  'packages/plugin-detail/src/DetailSection.tsx': { calls: 2, carries: SELF },
  'packages/plugin-detail/src/DetailView.tsx': { calls: 1, carries: SELF },
  'packages/plugin-detail/src/HeaderHighlight.tsx': { calls: 1, carries: SELF },
  'packages/plugin-detail/src/RelatedList.tsx': { calls: 1, carries: SELF },
  // One card field, and two lane totals: a total stands for many records.
  'packages/plugin-kanban/src/ObjectKanban.tsx': { calls: 3, carries: SELF },
  'packages/plugin-list/src/ListViewCompact.tsx': { calls: 1, carries: SELF },
  'packages/plugin-list/src/ObjectGallery.tsx': { calls: 3, carries: SELF },
  'packages/plugin-timesheet/src/ObjectTimesheet.tsx': { calls: 1, carries: SELF },
  'packages/plugin-tree/src/ObjectTree.tsx': { calls: 1, carries: SELF },
  [GRID_COLUMNS]: { calls: 6, carries: SELF },

  // Callers that draw no quantity of a record.
  'packages/app-shell/src/views/RecordApprovalsPanel.tsx': {
    calls: 1,
    carries: noQuantity('people only: the lookup cell'),
  },
  'packages/app-shell/src/views/approval-decision/ApprovalDecisionPanel.tsx': {
    calls: 1,
    carries: noQuantity('people only: the lookup cell'),
  },
  'packages/app-shell/src/views/metadata-admin/sharedWithCell.tsx': {
    calls: 1,
    carries: noQuantity('the condition of a sharing rule only, as a sentence: no value of a record'),
  },
  'packages/fields/src/widgets/grid-field/GridAddressCell.tsx': {
    calls: 1,
    carries: noQuantity('addresses only'),
  },
  'packages/fields/src/widgets/grid-field/GridObjectValue.tsx': {
    calls: 1,
    carries: noQuantity('values stored as an object only (address, location, composite, repeater, json), and files with no cell of their own'),
  },
  'packages/plugin-detail/src/LongContentEditorPanel.tsx': {
    calls: 1,
    carries: noQuantity('long text only'),
  },
  'packages/plugin-detail/src/RecordMetaFooter.tsx': {
    calls: 1,
    carries: noQuantity('who created and last changed the record'),
  },
  'packages/plugin-form/src/RecordPointerField.tsx': {
    calls: 1,
    carries: noQuantity('the record a pointer pair names'),
  },
  'packages/plugin-grid/src/RecordPointerCell.tsx': {
    calls: 1,
    carries: noQuantity('a record\'s name, drawn by the name field\'s widget face or option label'),
  },
  'packages/plugin-grid/src/objectGridPhoneCardFace.tsx': {
    calls: 4,
    carries: noQuantity('reads the renderer\'s name; the values are drawn by the column\'s own cell'),
  },
  'packages/plugin-grid/src/temporalCellFace.ts': {
    calls: 1,
    carries: noQuantity('dates and times only'),
  },
  'packages/plugin-report/src/ReportViewer.tsx': {
    calls: 1,
    carries: noQuantity('a report declares its own fields, with no unit among their keys, and reads no object'),
  },
  'apps/console/src/preview-gallery.tsx': {
    calls: 1,
    carries: noQuantity('a developer page with sample statuses'),
  },

  // Known gaps. Closing one moves its line up in the same change.
  'packages/plugin-grid/src/ObjectGrid.tsx': {
    calls: 2,
    carries: gap('the row\'s detail panel hands the row, so a quantity names its unit; it does not ask the object, so a field a quantity points at shows the unit\'s code'),
  },
  'packages/plugin-grid/src/relatedColumns.tsx': {
    calls: 1,
    carries: gap('a column of a related record: which row holds its unit is objectstack-ai/objectstack#43833'),
  },
  'apps/console/src/pages/SharedRecordFields.tsx': {
    calls: 1,
    carries: gap('the shared-record answer does not send a field\'s unit setting, so the page cannot know there is one'),
  },
  'apps/console/src/pages/system/auditLogChanges.tsx': {
    calls: 1,
    carries: gap('hands the row, but does not ask the object, so a field a quantity points at shows the unit\'s code'),
  },
};

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'out', '.turbo', '.next']);
const TOOLING = /(^|\/)(__tests__|__mocks__|__benchmarks__|e2e)\/|\.(test|spec|bench|stories)\.[cm]?[jt]sx?$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out);
    } else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

const sources: string[] = ['packages', 'apps'].flatMap((group) =>
  readdirSync(path.join(uiRoot, group), { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(path.join(uiRoot, group, e.name, 'src')))
    .flatMap((e) => walk(path.join(uiRoot, group, e.name, 'src')))
    .map((f) => path.relative(uiRoot, f).split(path.sep).join('/'))
    .filter((rel) => !TOOLING.test(rel)),
);

const read = (rel: string): string => readFileSync(path.join(uiRoot, rel), 'utf8');

interface Scan {
  /** Calls to a resolver. */
  resolves: number;
  /** The file calls `withObjectUnitCode`. */
  asks: boolean;
  /** The file hands a cell its row: a `dependentValues` attribute or property. */
  handsRow: boolean;
}

function scan(rel: string, text: string): Scan {
  const kind = /\.[jt]sx$/.test(rel) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, false, kind);
  const found: Scan = { resolves: 0, asks: false, handsRow: false };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (RESOLVERS.has(node.expression.text)) found.resolves += 1;
      if (node.expression.text === 'withObjectUnitCode') found.asks = true;
    }
    if (
      (ts.isJsxAttribute(node) || ts.isPropertyAssignment(node)) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'dependentValues'
    ) {
      found.handsRow = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('every caller of the shared cell renderer says how a quantity gets its unit (objectstack#44732)', () => {
  it('declares exactly the callers the tree holds, with their call counts', () => {
    const found: Record<string, number> = {};
    for (const rel of sources) {
      const text = read(rel);
      if (![...RESOLVERS].some((name) => text.includes(name))) continue;
      const { resolves } = scan(rel, text);
      if (resolves > 0) found[rel] = resolves;
    }
    const declared = Object.fromEntries(Object.entries(CALLERS).map(([rel, { calls }]) => [rel, calls]));
    expect(
      found,
      'A new or removed caller of the shared cell renderer. Where it draws a record\'s field, wrap the '
        + 'field in `withObjectUnitCode` and hand the cell its row (`dependentValues`), then declare it in CALLERS.',
    ).toEqual(declared);
  });

  it.each(
    Object.entries(CALLERS).flatMap(([rel, { carries }]) =>
      carries.how === 'itself' ? [[rel, rel]] : carries.how === 'through' ? [[rel, carries.file]] : [],
    ),
  )('%s carries the unit in %s', (_caller, carrier) => {
    const { asks, handsRow } = scan(carrier, read(carrier));
    expect({ asks, handsRow }).toEqual({ asks: true, handsRow: true });
  });

  it('counts a call and not a comment, an import or a type', () => {
    const seen = scan(
      'sample.tsx',
      `import { getCellRenderer } from '@object-ui/fields';
       // getCellRenderer('number')
       type T = ReturnType<typeof getCellRenderer>;
       const Cell = getCellRenderer('number');
       export const face = <Cell value={1} field={field} dependentValues={row} />;`,
    );
    expect(seen).toEqual({ resolves: 1, asks: false, handsRow: true });
  });
});
