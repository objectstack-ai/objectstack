// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';

/**
 * The list cell that names an object by its label (`./objectNameCell.tsx`),
 * loaded on first draw: it reads the metadata client, which only an authoring
 * list needs. Until it lands the cell shows the stored name.
 */
const ObjectValueCell = React.lazy(() =>
  import('./objectNameCell.js').then((m) => ({ default: m.ObjectValueCell })),
);

/** The view list's Type cell (`./viewTypeNameCell.tsx`), loaded on first draw: it reads the Studio catalogue. */
const ViewTypeNameCell = React.lazy(() =>
  import('./viewTypeNameCell.js').then((m) => ({ default: m.ViewTypeNameCell })),
);

/** The sharing rule list's Shared with cell (`./sharedWithCell.tsx`), loaded on first draw for the same reason. */
const SharedWithCell = React.lazy(() => import('./sharedWithCell.js').then((m) => ({ default: m.SharedWithCell })));

export const sharedWithCell = (value: unknown): React.ReactNode =>
  React.createElement(React.Suspense, { fallback: null }, React.createElement(SharedWithCell, { value }));

export const viewTypeCell = (type: string): React.ReactNode =>
  React.createElement(React.Suspense, { fallback: type }, React.createElement(ViewTypeNameCell, { type }));

export const objectCell = (value: unknown): React.ReactNode =>
  React.createElement(
    React.Suspense,
    { fallback: typeof value === 'string' ? value : null },
    React.createElement(ObjectValueCell, { value }),
  );
