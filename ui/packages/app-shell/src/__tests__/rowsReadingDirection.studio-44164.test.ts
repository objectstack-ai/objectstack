/**
 * objectstack#44164 — the rows, lists and tables of Studio and of the metadata
 * admin follow the reading direction. The same rule as
 * `rowsReadingDirection-44164.test.ts`, on the authoring half of the console.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(import.meta.dirname, '..');

/** The code without its comments, which may name the old spelling. */
const code = (file: string) =>
  readFileSync(path.join(SRC, file), 'utf-8').replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, '');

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
    'views/metadata-admin/inspectors/ConditionBuilder.tsx',
    'views/metadata-admin/inspectors/InspectorComboField.tsx',
    'views/metadata-admin/inspectors/ObjectFieldInspector.tsx',
    'views/metadata-admin/previews/AgentBackgroundBindDialog.tsx',
    'views/metadata-admin/previews/AgentBatchPanel.tsx',
    'views/metadata-admin/widgets.tsx',
    'views/studio-design/DataPillar.tsx',
    'views/studio-design/FlowItemMoreMenu.tsx',
    'views/studio-design/PackageOwdOverviewPanel.tsx',
    'views/studio-design/StudioItemHeader.tsx',
    'views/studio-design/StudioPaletteGroups.tsx',
    'views/studio-design/StudioPermissionSetPage.tsx',
  ])('%s', (file) => {
    const src = code(file);
    expect(src.match(MARGIN_PADDING_TEXT) ?? []).toEqual([]);
    expect(src.match(POSITION) ?? []).toEqual([]);
  });

  // The matrix's pinned columns name a side of the scroll pane: `data-scrolled-x`,
  // which draws their edge, is measured from the left.
  it('views/metadata-admin/PermissionMatrixEditor.tsx: every side but the pinned columns', () => {
    const src = code('views/metadata-admin/PermissionMatrixEditor.tsx');
    expect(src.match(MARGIN_PADDING_TEXT) ?? []).toEqual([]);
    expect(src.match(/sticky (?:left|right)-\d+/g)).toEqual(['sticky left-0', 'sticky right-0', 'sticky left-12']);
  });
});
