/**
 * objectstack#44164 — the menu rows and searchable lists of the plugin packages
 * follow the reading direction.
 *
 * The rule and the shared rows are in `rowsReadingDirection-44164.test.ts`. These
 * files draw rows of their own: a view tab's menu, a grid row's menu, the view
 * manager, the filter tabs, a comment's toolbar, the model list.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// @ts-expect-error -- plain-JS shared helper, intentionally untyped (`allowJs: false`)
import { stripComments } from '../../../../scripts/js-comment-mask.mjs';

const PACKAGES = path.resolve(import.meta.dirname, '../../..');
const read = (file: string) => readFileSync(path.join(PACKAGES, file), 'utf-8');

/** A side in a class list, comments left out. `left-1/2` centres a box. */
const PHYSICAL_SIDE = /(?<![\w-])(?:m[lr]|p[lr]|left|right)-(?!1\/2)(?:\d[\w.]*|auto)|(?<![\w-])text-(?:left|right)\b/g;

describe('the rows of the plugin packages read with the page (objectstack#44164)', () => {
  it.each([
    'plugin-chatbot/src/chat/ModelPicker.tsx',
    'plugin-chatbot/src/elements/prompt-input.tsx',
    'plugin-detail/src/comments/CommentHoverActions.tsx',
    'plugin-form/src/RecordPointerPicker.tsx',
    'plugin-grid/src/components/RowActionMenu.tsx',
    'plugin-grid/src/components/RowContextMenu.tsx',
    'plugin-grid/src/objectGridSummaryPicker.tsx',
    'plugin-list/src/components/TabBar.tsx',
    'plugin-list/src/phone/PhoneListPanels.tsx',
    'plugin-view/src/ManageViewsDialog.tsx',
    'plugin-view/src/ViewTabBar.tsx',
  ])('%s', (file) => {
    const src = stripComments(read(file));
    expect(src).toMatch(/(?<![\w-])m[se]-(?:\d|auto)/);
    expect(src.match(PHYSICAL_SIDE) ?? []).toEqual([]);
  });

  // A line that stays in view while the table scrolls sideways sticks to the pane's
  // left edge: the pinned columns are measured from there.
  it('plugin-grid/src/ObjectGrid.tsx: every side but the lines that stay in view', () => {
    const src = stripComments(read('plugin-grid/src/ObjectGrid.tsx'));
    expect(src).toContain('<Download className="h-3.5 w-3.5 me-2" />');
    expect(src.replace(/sticky left-0/g, 'sticky').match(PHYSICAL_SIDE) ?? []).toEqual([]);
  });

  // A chart keeps its time axis from left to right. Its three context menus are menus.
  it('plugin-gantt/src/GanttView.tsx: the context menus', () => {
    const src = read('plugin-gantt/src/GanttView.tsx');
    expect(src.match(/const itemCls = "w-full text-start px-3 /g)).toHaveLength(3);
    expect(src).not.toMatch(/const itemCls = "[^"]*text-left/);
  });

  // The board's own geometry stays physical: the lane indent and the card's
  // coloured edge. Its lane menu is a menu like any other, and the head of a lane
  // is a line of text.
  it('plugin-kanban/src/KanbanImpl.tsx: the lane menu and the lane heads', () => {
    const src = read('plugin-kanban/src/KanbanImpl.tsx');
    for (const icon of ['UnfoldHorizontal', 'FoldHorizontal', 'EyeOff']) {
      expect(src, icon).toContain(`<${icon} className="me-2 `);
    }
    expect(src).toContain('<span className="ms-2 [unicode-bidi:isolate] text-xs text-muted-foreground">');
    expect(src).toContain('countsAreWindowed={countsAreWindowed} className="ms-2" />');
    expect(src).toContain('px-3 py-2 text-start hover:bg-muted/30');
    // A text arrow, which the shared rule for arrow icons does not turn.
    expect(src).toContain('isCollapsed ? "rtl:rotate-180" : "rotate-90")}>▶<');
  });
});
