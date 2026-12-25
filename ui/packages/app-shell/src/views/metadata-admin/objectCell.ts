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

export const objectCell = (value: unknown): React.ReactNode =>
  React.createElement(
    React.Suspense,
    { fallback: typeof value === 'string' ? value : null },
    React.createElement(ObjectValueCell, { value }),
  );
