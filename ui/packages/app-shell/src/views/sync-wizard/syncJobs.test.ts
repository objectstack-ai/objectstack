// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#32064 — which jobs 「Sync now」 starts, and which failures are said in the reader's language. */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/lint';
import { expect, it } from 'vitest';

import { serviceReadOf, syncJobsOf, syncReasonText } from './syncJobs';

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
  expect(syncReasonText('mapping_apply_refused', 'raw', 'en-US')).toBe('raw');
  expect(syncReasonText(null, null, 'en-US')).toBeNull();
});

it('names the fields a web service no longer sends', () => {
  const sentence = `Mapping "m": source_column_missing — none of the 9 record(s) this full pull read from api.request carries 'amount' (copied onto 'amount'), 'taxTotal' (copied onto 'tax_total'). A pull that went on would report success.`;
  expect(syncReasonText('source_column_missing', sentence, 'en-US')).toContain('no longer sends amount, taxTotal, so');
});

it('says what a run of a web service was asked for', () => {
  const read = (connectorSource: unknown) => serviceReadOf('orders', 'api', [{ targetObject: 'other', connectorSource: { connector: 'api', input: { path: '/x' } } }, { targetObject: 'orders', connectorSource }]);
  expect(read({ connector: 'api', action: 'request', input: { path: '/orders' } })).toBe('/orders');
  expect(read({ connector: 'api', action: 'listOrders', input: { path: { shop: 1 } } })).toBe('listOrders');
  expect(read({ connector: 'another', action: 'listOrders' })).toBe('');
  expect(read(undefined)).toBe('');
});
