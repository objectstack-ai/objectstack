// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os doctor` tells the operator which server variables a connector names and
 * the operator has not listed in `OS_CONNECTOR_ENV_CREDENTIALS`, read through the
 * `.env*` cascade the server reads. A row names the connector, the variable and
 * the line to write, never a value.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The first load is paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/spec/migrations';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connectorEnvCredentialChecks, connectorEnvCredentialListChecks, readDotenvFiles } from './doctor.js';

const REF = 'PIN_DOCTOR_TOKEN';
const VALUE = 'dummy-value-0001';
const connectors = [
  { name: 'billing', auth: { type: 'bearer', credentialRef: REF } },
  { name: 'pay', auth: { type: 'signed', credentialRef: 'PIN_DOCTOR_UNSET', vendorPublicKeyRef: REF } },
  { name: 'open', auth: { type: 'none' } },
  null,
];

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-connector-env-'));
  vi.stubEnv('OS_CONNECTOR_ENV_CREDENTIALS', undefined);
  vi.stubEnv(REF, undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});
const reading = (env: string) => {
  fs.writeFileSync(path.join(dir, '.env'), env);
  return readDotenvFiles(dir, 'production');
};

describe('os doctor names the server variables a connector would read and the operator has not listed', () => {
  it('set and not listed: one warning, with the connectors, the name and the line, and no value', () => {
    const rows = connectorEnvCredentialChecks(reading(`${REF}=${VALUE}\n`), connectors);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('warning');
    expect(rows[0]!.message).toContain(`connectors 'billing', 'pay' name credential '${REF}'`);
    expect(rows[0]!.message).toContain(`OS_CONNECTOR_ENV_CREDENTIALS=${REF}`);
    expect(JSON.stringify(rows)).not.toContain(VALUE);
  });

  it.each([
    ['listed', `${REF}=${VALUE}\nOS_CONNECTOR_ENV_CREDENTIALS=${REF}\n`],
    ['not set', ''],
  ])('%s: nothing to say', (_case, env) => {
    expect(connectorEnvCredentialChecks(reading(env), connectors)).toEqual([]);
    expect(connectorEnvCredentialListChecks(reading(env))).toEqual([]);
  });

  it('a malformed entry and a platform name on the list are a warning each', () => {
    const rows = connectorEnvCredentialListChecks(reading('OS_CONNECTOR_ENV_CREDENTIALS=PIN_*,OS_PIN_SETTING\n'));
    expect(rows.map((r) => r.status)).toEqual(['warning', 'warning']);
    expect(rows[0]!.message).toContain('entry 1');
    expect(rows[1]!.message).toContain("'OS_PIN_SETTING'");
  });
});
