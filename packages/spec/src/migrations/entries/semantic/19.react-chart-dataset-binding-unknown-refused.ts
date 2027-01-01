// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the dataset binding of a react page's chart
// (#46213). Notice only: no key is removed and no D2 conversion exists, because
// which dataset or member the author meant is a choice only they can make.
export const entry: SemanticMigration = {
  id: 'react-chart-dataset-binding-unknown-refused',
  surface:
    'An `<ObjectChart>` in the `source` of a page of `kind: \'react\'` that names a dataset no package declares '
    + '(`chart-dataset-unknown`), or a dimension (`chart-dimension-unknown`) or value (`chart-measure-unknown`) its '
    + 'dataset does not declare. Each is now an error in `os validate` / `lint` / `build`; before, nothing reported it. '
    + 'Only names written in the source as plain values are judged, not one computed when the page runs. A dataset '
    + 'that may come from a package the command does not load (a declared dependency, a plugin, the platform) is a '
    + 'warning. A page saved or published on a server is not judged for it',
  replacement:
    'Name a dataset the package, or a package it declares in `dependencies`, defines, and the dimensions and measures '
    + 'of that dataset, by their own names and not by the field they read. Or declare the missing one on the dataset',
  reason:
    'Such a page passed every check, and the chart then failed when someone opened the page. A dashboard widget and a '
    + 'chart component of a page were already refused for the same names. Stored metadata is not rewritten or refused.',
  acceptanceCriteria:
    'os validate reports no chart-dataset-unknown, chart-dimension-unknown or chart-measure-unknown error on a page.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
