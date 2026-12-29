/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { DataSource } from '@object-ui/types';

/**
 * Whether a record no longer exists, for `GridCellSelection.isRecordGone`
 * (objectstack#45197). Read by id, so the grid's page, filter and search have no
 * say in the answer, and whoever deleted the record does not matter. Only a
 * data source that answers `null`, its answer for a record it does not find,
 * says yes: a read that fails, a source that cannot read one record and a row
 * without an id say no.
 */
export async function recordIsGone(
  dataSource: Pick<DataSource, 'findOne'> | null | undefined,
  objectName: string | undefined,
  recordId: unknown,
): Promise<boolean> {
  if (!objectName || recordId == null || recordId === '' || typeof dataSource?.findOne !== 'function') return false;
  return (await dataSource.findOne(objectName, String(recordId), { $select: ['id'] })) === null;
}
