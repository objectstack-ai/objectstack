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
import { doctorConfig } from '../utils/__tests__/doctor-config.js';
import Doctor, { connectorEnvCredentialChecks, connectorEnvCredentialListChecks, readDotenvFiles } from './doctor.js';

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

  it.each([`${REF},PIN_DOCTOR_OTHER`, 'PIN_JETON_\u00c9', '*'])('%j cannot be listed: the row asks for another name and gives no line', (ref) => {
    vi.stubEnv(ref, VALUE);
    const rows = connectorEnvCredentialChecks(reading(''), [{ name: 'billing', auth: { type: 'bearer', credentialRef: ref } }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.message).toContain(`'${ref.replace('\u00c9', '\\u00c9')}' is a name that cannot be listed in OS_CONNECTOR_ENV_CREDENTIALS`);
    expect(rows[0]!.message).not.toContain('OS_CONNECTOR_ENV_CREDENTIALS=');
    expect(JSON.stringify(rows)).not.toContain(VALUE);
  });

  it('the command reports an installed package\'s connector and the project\'s own, with one line that holds both', async () => {
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.writeFileSync(path.join(dir, '.env'), `${REF}=${VALUE}\nPIN_DOCTOR_PROJECT=${VALUE}\nOS_CONNECTOR_ENV_CREDENTIALS=PIN_*\n`);
    const ledger = path.join(dir, '.objectstack/installed-packages');
    fs.mkdirSync(ledger, { recursive: true });
    fs.writeFileSync(path.join(ledger, 'com.example.pay.json'), JSON.stringify({
      packageId: 'com.example.pay', versionId: 'v1', manifestId: 'com.example.pay', version: '1.0.0',
      manifest: { id: 'com.example.pay', connectors: [{ name: 'installed_pay', auth: { type: 'bearer', credentialRef: REF } }] },
      installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'usr_admin',
    }));
    fs.writeFileSync(path.join(dir, 'objectstack.config.ts'), `export default ${JSON.stringify({
      manifest: { id: 'com.example.app', name: 'App', version: '1.0.0', type: 'app' },
      connectors: [{ name: 'own_billing', auth: { type: 'bearer', credentialRef: 'PIN_DOCTOR_PROJECT' } }],
    })};\n`);
    const said: string[] = [];
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { said.push(a.join(' ')); });
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
    try {
      await Doctor.run([], await doctorConfig()).catch((err: Error) => { if (!/^exit /.test(err.message)) throw err; });
    } finally {
      vi.restoreAllMocks();
    }
    const out = said.join('\n');
    expect(out).toContain("connector 'installed_pay' names credential");
    expect(out).toContain("connector 'own_billing' names credential");
    expect(out).toContain('entry 1 is not the name of an environment variable');
    const lines = [...out.matchAll(/OS_CONNECTOR_ENV_CREDENTIALS=(\S+)/g)].map((m) => m[1]!.split(',').sort());
    expect(lines).toEqual([['PIN_DOCTOR_PROJECT', REF], ['PIN_DOCTOR_PROJECT', REF]]);
    expect(out).not.toContain(VALUE);
  }, 60_000);

  it('a malformed entry and a platform name on the list are a warning each', () => {
    const rows = connectorEnvCredentialListChecks(reading('OS_CONNECTOR_ENV_CREDENTIALS=PIN_*,OS_PIN_SETTING\n'));
    expect(rows.map((r) => r.status)).toEqual(['warning', 'warning']);
    expect(rows[0]!.message).toContain('entry 1');
    expect(rows[1]!.message).toContain("'OS_PIN_SETTING'");
  });
});
