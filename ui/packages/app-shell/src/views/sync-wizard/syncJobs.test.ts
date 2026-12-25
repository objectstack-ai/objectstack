// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#32064 — which jobs 「Sync now」 starts, and which failures are said in the reader's language. */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/lint';
import { expect, it } from 'vitest';

import { syncJobsOf, syncReasonText } from './syncJobs';

const mapping = (name: string, targetObject: string, _packageId?: string) => ({ name, targetObject, _packageId });
const job = (name: string, into: string | undefined, _packageId?: string, enabled?: boolean) => ({ name, _packageId, enabled, ...(into ? { pull: { mapping: into } } : {}) });

it('starts the switched-on jobs whose own package\'s mapping writes the object', () => {
  const mappings = [mapping('orders_sync', 'orders', 'com.a'), mapping('orders_sync', 'other', 'com.b'), mapping('env_sync', 'orders')];
  const jobs = [
    job('a', 'orders_sync', 'com.a'), job('off', 'orders_sync', 'com.a', false), job('b', 'orders_sync', 'com.b'),
    job('env', 'env_sync'), job('code', undefined, 'com.a'),
  ];
  expect(syncJobsOf('orders', mappings, jobs)).toEqual([{ packageId: 'com.a', job: 'a' }, { packageId: '_env', job: 'env' }]);
});

it('says a known reason in words, and keeps the server\'s sentence for any other', () => {
  expect(syncReasonText('source_column_missing', "orders: the source has no column 'amount' any more", 'en-US')).toContain('no longer has the column amount');
  expect(syncReasonText('source_column_missing', 'something else', 'en-US')).toBe('something else');
  expect(syncReasonText('pull_running', 'raw', 'en-US')).toBe('This sync is already running.');
  expect(syncReasonText('upstream_not_ok', 'raw', 'en-US')).toBe('raw');
  expect(syncReasonText(null, null, 'en-US')).toBeNull();
});
