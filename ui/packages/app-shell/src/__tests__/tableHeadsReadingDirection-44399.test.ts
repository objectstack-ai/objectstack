/**
 * objectstack#44399 — table heads stand over their columns in either direction.
 *
 * A head fixed with `text-left` stands off its column in Arabic, where the cells
 * start on the right. A `<th>` with its own class names the start side. A row,
 * head section or table that hands its side down to plain `<th>`s cannot: the
 * browser's own style centres a `<th>` whose parent computes to `start`, so there
 * the pair is `text-left rtl:text-right`.
 *
 * Read from the sources, because the heads sit in panels that need a server.
 * Tables another change held at the time are not listed here.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const PACKAGES = path.resolve(import.meta.dirname, '../../..');
const read = (file: string) => readFileSync(path.join(PACKAGES, file), 'utf-8');

const FILES = [
  'app-shell/src/views/item-tools/AuditPanel.tsx',
  'app-shell/src/views/item-tools/ReferencesPanel.tsx',
  'app-shell/src/views/metadata-admin/DiagnosticsPage.tsx',
  'app-shell/src/views/metadata-admin/RelatedPanel.tsx',
  'app-shell/src/views/metadata-admin/external/SchemaBrowser.tsx',
  'app-shell/src/views/metadata-admin/previews/DatasetPreview.tsx',
  'app-shell/src/views/metadata-admin/previews/PermissionPreview.tsx',
  'app-shell/src/views/metadata-admin/previews/PicklistPreview.tsx',
  'app-shell/src/views/metadata-admin/previews/SkillPreview.tsx',
  'app-shell/src/views/metadata-admin/previews/ToolPreview.tsx',
  'app-shell/src/views/setup/RecycleBinPage.tsx',
  'app-shell/src/views/setup/permission-sets/PermissionSetEditorTabs.tsx',
  'app-shell/src/views/setup/positions/PositionWhatTab.tsx',
  'components/src/renderers/basic/metadata-viewer.tsx',
  'fields/src/widgets/FilePreviewDialog.tsx',
  'plugin-chatbot/src/elements/message.tsx',
  'plugin-dashboard/src/PivotTable.tsx',
  'plugin-report/src/LegacyReportRenderer.tsx',
  'plugin-report/src/ReportViewer.tsx',
  'plugin-timesheet/src/ObjectTimesheet.tsx',
  'plugin-tree/src/ObjectTree.tsx',
];

const tags = (src: string, names: string) => src.match(new RegExp(`<(?:${names})\\b[^>]*>`, 'g')) ?? [];

describe('table heads name a side that follows the page (objectstack#44399)', () => {
  it.each(FILES)('%s', (file) => {
    const src = read(file);
    const heads = [...tags(src, 'th'), ...tags(src, 'table|thead|tr')];
    expect(heads.length).toBeGreaterThan(0);
    for (const tag of tags(src, 'th')) expect(tag).not.toMatch(/\btext-left\b/);
    for (const tag of tags(src, 'table|thead|tr')) {
      expect(tag, 'a plain <th> under `text-start` is centred').not.toMatch(/\btext-start\b/);
      if (/\btext-left\b/.test(tag)) expect(tag).toContain('text-left rtl:text-right');
    }
  });

  // Its rows are flex boxes: figures stay on the right, so the flex end turns.
  it('plugin-grid/src/VirtualGrid.tsx', () => {
    const src = read('plugin-grid/src/VirtualGrid.tsx');
    expect(src).not.toMatch(/\btext-left\b/);
    expect(src).toContain("'text-right justify-end rtl:justify-start'");
  });
});
