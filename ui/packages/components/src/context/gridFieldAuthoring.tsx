/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * GridFieldAuthoring — an ambient, opt-in affordance that lets a *design*
 * surface (Studio) add an "+ add field" control to a data-table's column
 * header without coupling the runtime table renderer to design concerns.
 *
 * The data-table reads this context via {@link useGridFieldAuthoring}. With no
 * provider it returns `null`, so every runtime table renders byte-identically —
 * the trailing "+" column only appears when a host wraps the table in
 * {@link GridFieldAuthoringProvider} (e.g. the Studio Data pillar), which owns
 * the add-field form + metadata save/publish.
 */

import React from 'react';

export interface GridFieldAuthoring {
  /** Invoked when the user clicks the trailing "+" add-column header affordance. */
  onAddColumn?: () => void;
  /**
   * The same, for a host that places what it opens against the "+": it is
   * handed the button. Set, it is asked in place of `onAddColumn`
   * (objectstack#45521).
   */
  onAddColumnFrom?: (button: HTMLElement) => void;
  /** Optional tooltip/aria-label for the add-column button (defaults to "Add field"). */
  addColumnLabel?: string;
  /**
   * Invoked when the user clicks the per-column "edit field" affordance in a
   * column header (Airtable-style). Receives the column's accessorKey (= field
   * name). Omit to hide the edit affordance.
   */
  onEditColumn?: (fieldName: string) => void;
  /** Optional tooltip/aria-label for the edit-field button (defaults to "Edit field"). */
  editColumnLabel?: string;
  /**
   * Set to draw a visible caret in every column header that opens the
   * table's own column menu (sort, hide) — the menu a right-click opens.
   * The value is the caret's tooltip/aria-label. A design host that takes
   * the header click for itself (Studio selects the field) sets it so sort
   * and hide stay one click away. Omit it and the header draws no caret.
   */
  columnMenuLabel?: string;
  /**
   * Invoked when the user drag-reorders columns. Receives the new column order
   * as accessorKeys (= field names, including any non-field columns). Providing
   * this also ENABLES the table's built-in column drag-reorder (design mode), so
   * the host can persist the order to the object's field metadata. Omit to leave
   * reordering to the table's own `reorderableColumns`/`onColumnsReorder`.
   */
  onReorderFields?: (orderedFieldNames: string[]) => void;
  /**
   * A mark drawn after a column's header label, keyed by the column's
   * accessorKey (= field name); a column with no entry draws none. The Studio
   * Data pillar marks the fields its AI assistant changed in the pending draft
   * (objectstack#34725). Omit for no marks.
   */
  columnMarks?: Readonly<Record<string, React.ReactNode>>;
  /**
   * A column's name while it is changed and not saved, keyed as `columnMarks`
   * is: drawn in place of the header's own (objectstack#45521).
   */
  columnLabels?: Readonly<Record<string, string>>;
  /**
   * The last entry of the column menu, for the columns `offers` answers: what a
   * host changes about the column's field from there (objectstack#45521).
   * `onSelect` runs once the menu is closed.
   */
  columnMenuEntry?: {
    readonly label: string;
    /** Whom the change reaches, said beside the label. */
    readonly note?: string;
    readonly offers: (fieldName: string) => boolean;
    readonly onSelect: (fieldName: string) => void;
  };
  /** Laid on the header and the cells of a column with a mark, over their own background. Omit to mark the header alone. */
  markedColumnClassName?: string;
}

const GridFieldAuthoringContext = React.createContext<GridFieldAuthoring | null>(null);

export function GridFieldAuthoringProvider({
  value,
  children,
}: {
  value: GridFieldAuthoring | null;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <GridFieldAuthoringContext.Provider value={value}>{children}</GridFieldAuthoringContext.Provider>
  );
}

/**
 * Read the ambient grid field-authoring affordances. Returns `null` outside a
 * provider — design surfaces opt in by wrapping the table tree in
 * {@link GridFieldAuthoringProvider}.
 */
export function useGridFieldAuthoring(): GridFieldAuthoring | null {
  return React.useContext(GridFieldAuthoringContext);
}
