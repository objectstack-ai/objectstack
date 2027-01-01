/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * GridLongText — a data-table whose long-text columns give their width to the
 * other columns and show at most two lines, opted into by a HOST, never by
 * metadata (objectstack#47644).
 *
 * `columns` names the long-text columns by column key. The related list mounts
 * it around the table it draws, directly or through the object grid. Outside a
 * provider every column is sized from its content, on one line: an object's
 * list page and an editable line grid keep what they had.
 *
 * This is how one package tells another its default. It is not a setting: an
 * app author has no key for it, and a width or `wrap` set on a column wins.
 */

import React from 'react';

const GridLongTextContext = React.createContext<readonly string[]>([]);

export function GridLongTextProvider({
  columns,
  children,
}: {
  columns: readonly string[];
  children: React.ReactNode;
}): React.ReactElement {
  return <GridLongTextContext.Provider value={columns}>{children}</GridLongTextContext.Provider>;
}

/** The long-text columns a host named for this table; empty outside a provider. Read by `data-table` alone. */
export function useGridLongText(): readonly string[] {
  return React.useContext(GridLongTextContext);
}
