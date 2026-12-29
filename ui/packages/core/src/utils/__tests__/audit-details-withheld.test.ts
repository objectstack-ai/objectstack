/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The reading behind "Details not shown for now": a served audit / activity
 * row of a record write that arrived without the details its action records.
 * The question is presence: the redaction deletes the columns, a writer's
 * empty column arrives as `null`.
 */

import { describe, expect, it } from 'vitest';
import { activityRowDetailsWithheld, auditRowDetailsWithheld } from '../audit-details-withheld';

describe('auditRowDetailsWithheld', () => {
  it('a create / update / delete row served with neither value column is withheld', () => {
    for (const action of ['create', 'update', 'delete']) {
      expect(auditRowDetailsWithheld({ id: 'r', action, object_name: 'crm_account' }), action).toBe(true);
    }
  });

  it('CONTROL: a row served with its values, or with a column stored empty (null), is not', () => {
    expect(auditRowDetailsWithheld({ action: 'update', old_value: '{"a":1}', new_value: '{"a":2}' })).toBe(false);
    expect(auditRowDetailsWithheld({ action: 'create', old_value: null, new_value: '{"a":1}' })).toBe(false);
    expect(auditRowDetailsWithheld({ action: 'delete', old_value: null, new_value: null })).toBe(false);
  });

  it('a row narrowed to no field (both columns kept, emptied) or with one column served is not', () => {
    expect(auditRowDetailsWithheld({ action: 'update', old_value: '{}', new_value: '{}' })).toBe(false);
    expect(auditRowDetailsWithheld({ action: 'update', old_value: '{"a":1}' })).toBe(false);
  });

  it('a row whose action records no values is not, whatever its columns', () => {
    for (const action of ['login', 'import', 'config_change', 'restore', 'toString', 'constructor']) {
      expect(auditRowDetailsWithheld({ action }), action).toBe(false);
    }
    expect(auditRowDetailsWithheld({})).toBe(false);
    expect(auditRowDetailsWithheld(null)).toBe(false);
    expect(auditRowDetailsWithheld([])).toBe(false);
  });
});

describe('activityRowDetailsWithheld', () => {
  it('a created / updated / deleted row served with neither summary nor metadata is withheld', () => {
    for (const type of ['created', 'updated', 'deleted']) {
      expect(activityRowDetailsWithheld({ id: 'a', type, object_name: 'crm_account' }), type).toBe(true);
    }
  });

  it('CONTROL: a row served with its summary, its metadata, or a summary stored null, is not', () => {
    expect(activityRowDetailsWithheld({ type: 'updated', summary: 'Updated the lead' })).toBe(false);
    expect(activityRowDetailsWithheld({ type: 'updated', metadata: '{"old":{}}' })).toBe(false);
    expect(activityRowDetailsWithheld({ type: 'created', summary: null, metadata: null })).toBe(false);
  });

  it('a row of a type that records no values is not', () => {
    for (const type of ['comment', 'login', 'milestone', 'toString']) {
      expect(activityRowDetailsWithheld({ type }), type).toBe(false);
    }
    expect(activityRowDetailsWithheld({})).toBe(false);
  });
});
