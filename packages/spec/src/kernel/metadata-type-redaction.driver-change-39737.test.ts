// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39737] The `datasource` carry-forward retirement, read off the stored body
 * it is handed: a body naming another driver than the one at rest retires
 * every withheld position of the stored `config`; the same driver (any alias
 * spelling of it) retires none. The kernel save that consumes it is pinned in
 * `@objectstack/metadata-protocol`
 * (`protocol.datasource-driver-change-carry-forward-39737.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import { getMetadataTypeCarryForwardRetirement } from './metadata-type-redaction';

const retire = getMetadataTypeCarryForwardRetirement('datasource')!;

const STORED = {
  name: 'ledger',
  driver: 'postgres',
  config: { host: 'db.internal', database: 'ledger', username: 'app', password: 'pw' },
};

describe('[#39737] datasource retirement on a driver change', () => {
  it('another driver retires the stored config\'s withheld positions', () => {
    expect(retire({ ...STORED, driver: 'mysql', config: { host: 'db.internal' } }, STORED)).toEqual(['config.password']);
  });

  it('a URL-embedded password is a withheld position too', () => {
    const stored = { ...STORED, config: { url: 'postgres://app:pw@db.internal/ledger' } };
    expect(retire({ ...stored, driver: 'mysql' }, stored)).toEqual(['config.url']);
  });

  it('the same driver, or a legacy alias of it, retires nothing', () => {
    expect(retire({ ...STORED, label: 'edited' }, STORED)).toEqual([]);
    expect(retire({ ...STORED, driver: 'postgresql' }, STORED)).toEqual([]);
  });

  it('a driver the platform ships no contract for is compared as written', () => {
    const stored = { ...STORED, driver: 'acme-db' };
    expect(retire({ ...stored }, stored)).toEqual([]);
    expect(retire({ ...stored, driver: 'other-db' }, stored)).toEqual(['config.password']);
  });

  it('with no stored body there is nothing to compare: only the binding rule answers', () => {
    expect(retire({ ...STORED, driver: 'mysql' })).toEqual([]);
    expect(retire({ ...STORED, driver: 'mysql', external: { credentialsRef: 'sys_secret:x' } })).toEqual(['config.password']);
  });

  it('a binding and a driver change naming one position name it once', () => {
    const incoming = { ...STORED, driver: 'mysql', external: { credentialsRef: 'sys_secret:x' } };
    expect(retire(incoming, STORED)).toEqual(['config.password']);
  });
});
