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

/** The sharing rule list's Shared with and Access cells (`./sharedWithCell.tsx`), loaded on first draw for the same reason. */
const loadRuleCells = () => import('./sharedWithCell.js');
const SharedWithCell = React.lazy(() => loadRuleCells().then((m) => ({ default: m.SharedWithCell })));
const AccessLevelCell = React.lazy(() => loadRuleCells().then((m) => ({ default: m.AccessLevelCell })));

export const sharedWithCell = (_value: unknown, rule: Record<string, unknown>): React.ReactNode =>
  React.createElement(React.Suspense, { fallback: null }, React.createElement(SharedWithCell, { rule }));

export const accessLevelCell = (value: unknown): React.ReactNode =>
  React.createElement(React.Suspense, { fallback: null }, React.createElement(AccessLevelCell, { value }));

export const viewTypeCell = (type: string): React.ReactNode =>
  React.createElement(React.Suspense, { fallback: type }, React.createElement(ViewTypeNameCell, { type }));

export const objectCell = (value: unknown): React.ReactNode =>
  React.createElement(
    React.Suspense,
    { fallback: typeof value === 'string' ? value : null },
    React.createElement(ObjectValueCell, { value }),
  );
