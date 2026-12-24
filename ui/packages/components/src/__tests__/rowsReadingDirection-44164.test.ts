/**
 * objectstack#44164 — menu rows and searchable lists follow the reading direction.
 *
 * In Arabic a row reads right to left. An icon spaced with `mr-2` then stands off
 * the row's edge and against its label, a shortcut pushed with `ml-auto` stays
 * beside its label, and a magnifier at `left-2` lies at the far end of its search
 * box. The shared rows name the start and the end instead (`me-*`, `ms-*`,
 * `start-*`, `ps-*`), which compute to the same pixels in a left-to-right page.
 *
 * The vendored rows under `ui/` (select, dropdown, context menu, menu bar, command
 * list) are held by `ui/scripts/__tests__/shadcn-local-patches.test.ts`.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(SRC, file), 'utf-8');

const PHYSICAL_MARGIN = /(?<![\w-])m[lr]-[\w.]+/g;

describe('rows space their icon, tick and shortcut by reading direction (objectstack#44164)', () => {
  it.each([
    'custom/combobox.tsx',
    'custom/currency-code-picker.tsx',
    'custom/fullscreen-editor.tsx',
    'renderers/action/action-group.tsx',
    'renderers/action/action-menu.tsx',
    'renderers/overlay/context-menu.tsx',
    'renderers/overlay/dropdown-menu.tsx',
    'renderers/overlay/menubar.tsx',
    'share/ShareDialog.tsx',
  ])('%s', (file) => {
    const src = read(file);
    expect(src).toMatch(/(?<![\w-])m[se]-(?:1|2|auto)\b/);
    expect(src.match(PHYSICAL_MARGIN) ?? []).toEqual([]);
  });

  // The table's own geometry stays physical: a frozen column's offset and a
  // resize edge are computed from the left. Its row menu, its search
  // box and its pager follow the reader.
  it('renderers/complex/data-table.tsx: the row menu, the search box and the pager', () => {
    const src = read('renderers/complex/data-table.tsx');
    for (const icon of ['ActionIcon', 'Edit', 'Trash2']) {
      expect(src, icon).toContain(`<${icon} className="me-2 h-4 w-4" />`);
    }
    // "Open" points where the record opens, so its arrow turns with the page.
    expect(src).toContain('<ChevronRight className="me-2 h-4 w-4 rtl:rotate-180" />');
    expect(src).toContain('<ChevronRight className="h-3 w-3 rtl:rotate-180" />');
    // The pager's arrows point along the order of the pages.
    for (const arrow of ['ChevronsLeft', 'ChevronLeft', 'ChevronRight', 'ChevronsRight']) {
      expect(src, arrow).toContain(`<${arrow} className="h-4 w-4 rtl:rotate-180" />`);
    }
    expect(src).toContain('<Search className="absolute start-2 ');
    expect(src).toContain('className="ps-8"');
    expect(src).toContain('<Download className="h-4 w-4 me-2" />');
  });
});
