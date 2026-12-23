// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { implicitReferenceIndexes } from '@objectstack/driver-sql';
import { SystemFile, SystemUploadSession } from './objects/index.js';

/**
 * A text column in a key declares its length, or MySQL refuses the index and
 * the table lands without it. `check:keyed-text-bounds` holds that for the
 * indexes an object DECLARES; schema sync also builds some that no object
 * declares, `(owner_id)` among them, so this asks the driver which.
 */
describe('the text columns schema sync indexes on its own declare a length', () => {
  const keyedText = [SystemFile, SystemUploadSession].flatMap((object) => {
    const fields = object.fields as Record<string, { type: string; maxLength?: number }>;
    return implicitReferenceIndexes({ table: object.name, fields, tenantField: null, declaredIndexes: object.indexes as never })
      .flatMap((index) => index.columns)
      .filter((column) => fields[column]?.type === 'text' && column !== 'id')
      .map((column) => ({ column: `${object.name}.${column}`, maxLength: fields[column].maxLength }));
  });

  it('sys_file.owner_id is one, at the width of the user id it holds', () => {
    expect(keyedText).toEqual([{ column: 'sys_file.owner_id', maxLength: 255 }]);
  });
});
