/**
 * objectstack#44164 — the searchable lists of the fields follow the reading direction.
 *
 * In Arabic a list reads right to left. A tick spaced with `mr-2` then stands off
 * the row's edge and against its label, and a magnifier at `left-3` lies at the
 * far end of its search box. The lists name the start and the end instead (`me-*`,
 * `ms-*`, `start-*`, `ps-*`), which compute to the same pixels in a left-to-right
 * page.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WIDGETS = path.resolve(import.meta.dirname, '../widgets');
const read = (name: string) => readFileSync(path.join(WIDGETS, `${name}.tsx`), 'utf-8');

/** A side in a class list. `left-1/2` centres a box and has no reading direction. */
const PHYSICAL_SIDE = /(?<![\w-])(?:m[lr]|p[lr]|left|right)-(?!1\/2)(?:\d[\w.]*|auto)|(?<![\w-])text-(?:left|right)\b/g;

describe('the searchable lists of the fields read with the page (objectstack#44164)', () => {
  it.each([
    'ImageCropperDialog',
    'ImageLightbox',
    'InCellOptionList',
    'LocaleTagField',
    'LookupField',
    'PeoplePicker',
    'QuietHoursField',
    'RegistryRefField',
    'UnitCodeField',
  ])('%s', (name) => {
    expect(read(name).match(PHYSICAL_SIDE) ?? []).toEqual([]);
  });

  it('RecordPickerDialog: every side but the edge a column is resized by', () => {
    const src = read('RecordPickerDialog');
    // The drag measures the pointer from the left, so the handle stays with it.
    expect(src.match(PHYSICAL_SIDE) ?? []).toEqual(['right-0']);
    expect(src).toContain('absolute right-0 top-0 bottom-0 w-1 cursor-col-resize');
    expect(src).toContain('<ChevronLeft className="size-4 rtl:rotate-180" />');
    expect(src).toContain('<ChevronRight className="size-4 rtl:rotate-180" />');
  });
});
