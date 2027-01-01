/**
 * objectstack#44164 — the rows, lists and tables of Studio and of the metadata
 * admin follow the reading direction. The same rule as
 * `rowsReadingDirection-44164.test.ts`, on the authoring half of the console.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// @ts-expect-error -- plain-JS shared helper, intentionally untyped (`allowJs: false`)
import { stripComments } from '../../../../scripts/js-comment-mask.mjs';

const SRC = path.resolve(import.meta.dirname, '..');

/** The code without its comments, which may name the old spelling. */
const code = (file: string): string =>
  stripComments(readFileSync(path.join(SRC, file), 'utf-8'));

const MARGIN_PADDING_TEXT = /(?<=[\s"'`:])(?:-?[mp][lr]-(?:\d[\w.]*|auto)|text-(?:left|right))(?=[\s"'`])/g;
/** `left-1/2` centres a box and has no reading direction. */
const POSITION = /(?<=[\s"'`:])-?(?:left|right)-(?!1\/2)\d[\w.]*(?=[\s"'`])/g;

describe('the rows of Studio and the metadata admin read with the page (objectstack#44164)', () => {
  it.each([
    'views/metadata-admin/AccessExplainPanel.tsx',
    'views/metadata-admin/CelTestRunDialog.tsx',
    'views/metadata-admin/LooseMoveDialog.tsx',
    'views/metadata-admin/MetadataDetailDrawer.tsx',
    'views/metadata-admin/PackageFormDialog.tsx',
    'views/metadata-admin/PackagesPage.tsx',
    'views/metadata-admin/PermissionSetCloneDialog.tsx',
    'views/metadata-admin/QuickFind.tsx',
    'views/metadata-admin/SchemaForm.tsx',
    'views/metadata-admin/SharingRuleCloneDialog.tsx',
    'views/metadata-admin/datasource/DatasourceResourcePage.tsx',
    'views/metadata-admin/inspectors/ConditionBuilder.tsx',
    'views/metadata-admin/inspectors/InspectorComboField.tsx',
    'views/metadata-admin/inspectors/ObjectFieldInspector.tsx',
    'views/metadata-admin/previews/AgentBackgroundBindDialog.tsx',
    'views/metadata-admin/widgets.tsx',
    'views/studio-design/DataPillar.tsx',
    'views/studio-design/FlowItemMoreMenu.tsx',
    'views/studio-design/PackageOwdOverviewPanel.tsx',
    'views/studio-design/StudioItemHeader.tsx',
    'views/studio-design/StudioPaletteGroups.tsx',
  ])('%s', (file) => {
    const src = code(file);
    expect(src.match(MARGIN_PADDING_TEXT) ?? []).toEqual([]);
    expect(src.match(POSITION) ?? []).toEqual([]);
  });

  // Numbers under each other line up at their last digit in every language: digits run
  // from left to right in an Arabic page too. Their head stands over them.
  it('views/metadata-admin/previews/AgentBatchPanel.tsx: every side but the column of numbers', () => {
    const src = code('views/metadata-admin/previews/AgentBatchPanel.tsx');
    expect(src).toMatch(/const TH = '[^']*\btext-start\b/);
    expect(src.match(MARGIN_PADDING_TEXT)).toEqual(['text-right', 'text-right']);
    expect(src).toContain("cn(TD, wide, 'text-right tabular-nums')");
  });

  // The canvas places its cards by coordinates from the left. A card itself is a row:
  // its name stands beside its icon.
  it('views/metadata-admin/previews/flow-canvas-parts.tsx: the row of a node card', () => {
    expect(code('views/metadata-admin/previews/flow-canvas-parts.tsx')).toMatch(/'group flex w-full items-center [^']* text-start /);
  });

  // The matrix's pinned columns too: `data-scrolled-x`, which draws their edge, is
  // measured from the side the pane starts on (objectstack#44676).
  it('views/metadata-admin/PermissionMatrixEditor.tsx: every side, the pinned columns included', () => {
    const src = code('views/metadata-admin/PermissionMatrixEditor.tsx');
    expect(src.match(MARGIN_PADDING_TEXT) ?? []).toEqual([]);
    expect(src.match(/sticky (?:left|right|start|end)-\d+/g)).toEqual(['sticky start-0', 'sticky start-12']);
  });

  // Two left-to-right texts side by side in one line, a record's number and its
  // object's name, are one run in a right-to-left page: the run keeps its order and
  // `ms-*` falls on its outer edge. Isolated, the note is a run of its own, and the
  // gap stands between the two.
  it.each([
    ['views/metadata-admin/LooseMoveDialog.tsx', 2],
    ['views/metadata-admin/PermissionMatrixEditor.tsx', 1],
    ['views/metadata-admin/widgets.tsx', 5],
  ])('%s: %i notes in a line of text are runs of their own', (file, count) => {
    expect(code(file).match(/m[se]-[\d.]+ \[unicode-bidi:isolate\]/g)).toHaveLength(count);
  });

  // The subject picker draws the note (`InspectorComboField`); the builder isolates it.
  it('views/metadata-admin/inspectors/ConditionBuilder.tsx: the note on the subject picker is a run of its own', () => {
    expect(code('views/metadata-admin/inspectors/ConditionBuilder.tsx').match(/\[&_\.font-mono\]:\[unicode-bidi:isolate\]/g)).toHaveLength(1);
  });

  // A browser centres a `th` whose row says `text-start`: that is the default value,
  // so nothing is inherited. The heads say it themselves.
  it('views/studio-design/PackageOwdOverviewPanel.tsx: the heads carry their own side', () => {
    const src = code('views/studio-design/PackageOwdOverviewPanel.tsx');
    expect(src).not.toMatch(/<(?:thead|tr) className="[^"]*text-start/);
    expect(src.match(/<th className="[^"]*text-start/g)).toHaveLength(3);
  });
});
