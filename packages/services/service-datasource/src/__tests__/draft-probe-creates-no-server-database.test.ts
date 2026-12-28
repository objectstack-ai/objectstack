// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { DatasourceAdminServicePlugin } from '../datasource-admin-plugin.js';
import { createDefaultDatasourceDriverFactory } from '../default-datasource-driver-factory.js';
import type { DatasourceConnectionSpec, IDatasourceAdminService, IDatasourceDriverFactory } from '../contracts/index.js';

// [#10126] Pay the first transform of the dist-resolved workspace deps at module
// load, not inside a clocked `it()` (see `scripts/check-test-source-alias.mjs`).
import '@objectstack/spec/kernel';
import '@objectstack/driver-sql';

/**
 * [#46606] Test connection builds its driver as a guest, whatever the draft
 * says. The SQL driver creates a missing PostgreSQL or MySQL database for a
 * `managed` datasource only, so a test of a mistyped name created that database
 * and answered green. What the driver does with the mode is measured on both
 * live servers in driver-sql's `sql-driver-46606-external-creates-no-database`.
 */

const NO_DATABASE = 'database "analitycs" does not exist';

async function adminOver(driverFactory: IDatasourceDriverFactory): Promise<IDatasourceAdminService> {
  let admin: IDatasourceAdminService | undefined;
  const ctx: any = {
    getService: (name: string) => {
      if (name === 'metadata') return { get: async () => undefined, list: async () => [] };
      throw new Error(`no service ${name}`);
    },
    registerService: (name: string, svc: unknown) => {
      if (name === 'datasource-admin') admin = svc as IDatasourceAdminService;
    },
    trigger: async () => {},
    logger: { warn() {}, info() {} },
  };
  await new DatasourceAdminServicePlugin({ driverFactory }).init(ctx);
  return admin!;
}

describe('Test connection creates no database on a server (#46606)', () => {
  for (const driver of ['postgres', 'mysql']) {
    for (const schemaMode of [undefined, 'managed', 'external', 'validate-only'] as const) {
      it(`${driver}, schemaMode ${schemaMode ?? 'not given'}: the driver is built as external and the server's answer is the verdict`, async () => {
        const built: Array<{ spec: DatasourceConnectionSpec; mode: unknown }> = [];
        const real = createDefaultDatasourceDriverFactory();
        const admin = await adminOver({
          supports: () => true,
          create: async (spec) => {
            const handle = await real.create(spec);
            built.push({ spec, mode: (handle.driver as { schemaMode?: unknown }).schemaMode });
            return { connect: async () => { throw new Error(NO_DATABASE); }, disconnect: handle.disconnect };
          },
        });

        const result = await admin.testConnection({
          name: 'warehouse',
          driver,
          config: { host: 'db.internal', database: 'analitycs', username: 'readonly' },
          ...(schemaMode ? { schemaMode } : {}),
          ...(schemaMode && schemaMode !== 'managed' ? { external: {} } : {}),
        });

        expect(result).toEqual({ ok: false, error: NO_DATABASE });
        expect(built.map((b) => [b.spec.schemaMode, b.mode])).toEqual([['external', 'external']]);
      });
    }
  }
});
