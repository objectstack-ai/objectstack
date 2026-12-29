/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the line table of a print page looks like, read from the table on the
 * page (objectstack#45786). The widths `gridPaper.ts` gives the columns are
 * counted from texts and sizes, and two of them are not in the lines: the name
 * a lookup draws arrives after the line, and an author may set the table in
 * smaller type. Both stand on the page before it is printed.
 */

import { useLayoutEffect, useRef, useState } from 'react';
import type { PaperSizes } from './gridPaper.js';

/** The sizes of the table, and the text each cell shows, by line and column. */
export interface PaperFace {
  readonly sizes: PaperSizes;
  readonly texts: ReadonlyArray<ReadonlyArray<string>>;
}

const px = (value: string): number => parseFloat(value) || 0;

/** What closes the boxes around the table, up to the print page: their lines and the space above them. */
function closingOf(table: HTMLElement): number {
  let sum = 0;
  for (let box = table.parentElement; box && !box.matches('[data-print-page]'); box = box.parentElement) {
    const { display, paddingBottom, borderBottomWidth } = getComputedStyle(box);
    if (display !== 'contents') sum += px(paddingBottom) + px(borderBottomWidth);
  }
  return Math.ceil(sum);
}

/** Read `table`; `null` while it has no layout, so that nothing is known of it. */
export function readPaperFace(table: HTMLTableElement): PaperFace | null {
  if (!table.offsetWidth) return null;
  // Its own sections: a running header puts the whole page into a table.
  const [number, head] = table.querySelectorAll(':scope > thead > tr > th');
  const lines = Array.from(table.querySelectorAll(':scope > tbody > tr'), (row) => Array.from(row.children).slice(1));
  const cell = lines[0]?.[0];
  if (!number || !head || !cell) return null;
  const cellStyle = getComputedStyle(cell);
  return {
    sizes: {
      cellFont: px(cellStyle.fontSize),
      headFont: px(getComputedStyle(head).fontSize),
      padding: px(cellStyle.paddingLeft),
      rowNumber: Math.ceil(px(getComputedStyle(number).width)),
      closing: closingOf(table),
    },
    texts: lines.map((cells) => cells.map((td) => td.textContent?.trim() ?? '')),
  };
}

/** The face of the table inside the element `ref` is put on, read again whenever what it shows changes. */
export function usePaperFace(on: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [face, setFace] = useState<PaperFace | null>(null);
  useLayoutEffect(() => {
    const table = ref.current?.querySelector('table');
    if (!on || !table) return undefined;
    const read = () => {
      const now = readPaperFace(table);
      setFace((was) => (JSON.stringify(now) === JSON.stringify(was) ? was : now));
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(table, { childList: true, characterData: true, subtree: true });
    return () => watch.disconnect();
  }, [on]);
  return { ref, face };
}
