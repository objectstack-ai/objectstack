/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The line table loads 500 lines and all of them can be edited, and the record
 * itself can be one more operation of the same save. The server takes that many
 * in one save by default, so a person who changes every line can store them
 * (objectstack#45419).
 */

import { describe, expect, it } from 'vitest';
import { BatchEndpointsConfigSchema } from '@objectstack/spec/api';
import { DEFAULT_LINE_ITEMS_LIMIT } from './LineItemsPanel';

describe('the lines a table loads and the changes one save takes', () => {
  it('one save takes every line the table loads, and the record they belong to', () => {
    expect(BatchEndpointsConfigSchema.parse({}).maxBatchSize).toBeGreaterThanOrEqual(DEFAULT_LINE_ITEMS_LIMIT + 1);
  });
});
