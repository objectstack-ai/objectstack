/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { composeDrillFilter, FilterOperatorError } from '@object-ui/core';

/**
 * The chart's own filter as a mark's drill states it, for a chart that plots
 * the rows it reads itself, so the rows plotted and the rows listed are read
 * by one filter: `find` drops a bare `null`, which the drill's composition
 * says as "has no value". A filter the composition cannot say goes to the data
 * source as it was written.
 */
export function asDrilled(filter: unknown): unknown {
  try {
    return composeDrillFilter(filter, undefined) ?? filter;
  } catch (error) {
    if (!(error instanceof FilterOperatorError)) throw error;
    return filter;
  }
}
