// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0070 D1] The Setup datasource create names a writable package.
 *
 * RED MEASUREMENT ONLY. This file was written at origin/main to measure the
 * card's premise before any fix: the admin create (`createDatasource`, behind
 * `POST /api/v1/datasources`) is expected to save through the kernel's
 * `saveMetaItem` and to be refused `422 WRITABLE_PACKAGE_REQUIRED` with
 * nothing written when it names no package. At origin/main it resolves and
 * inserts a package-less `datasource` row straight into `sys_metadata`,
 * never asking the kernel save.
 */

import { describe, it, expect } from 'vitest';
import { DatasourceAdminServicePlugin } from '../datasource-admin-plugin.js';
// Pay the dist-resolved spec subpath's first transform at module load
// (`check-test-source-alias`, clocked-window rule).
import '@objectstack/spec/kernel';

function store() {
  const rows: Array<Record<string, unknown>> = [];
  const match = (r: Record<string, unknown>, w: Record<string, unknown> = {}) =>
    Object.entries(w).every(([k, v]) => r[k] === v);
  return {
    rows,
    registerDriver() {},
    registerDatasourceDef() {},
    getDriverByName() { return undefined; },
    async find(_object: string, query: any) {
      return rows.filter((r) => match(r, query?.where));
    },
    async insert(_object: string, row: Record<string, unknown>) {
      rows.push({ ...row });
      return row;
    },
    async update() { return 1; },
    async delete() { return true; },
  };
}

/** The kernel save, reduced to the judgement this card is about. */
function protocol() {
  const saves: Array<Record<string, unknown>> = [];
  return {
    saves,
    async saveMetaItem(request: Record<string, unknown>) {
      saves.push(request);
      if (request.packageId == null) {
        throw Object.assign(new Error('package-less create'), { code: 'WRITABLE_PACKAGE_REQUIRED', status: 422 });
      }
      return { success: true };
    },
  };
}

async function boot() {
  const data = store();
  const kernelSave = protocol();
  const registry = new Map<string, unknown>();
  const metadata = {
    get: async (_t: string, n: string) => registry.get(n),
    list: async () => [...registry.values()],
    register: async (_t: string, n: string, d: unknown) => { registry.set(n, d); },
    unregister: async (_t: string, n: string) => { registry.delete(n); },
  };
  const services: Record<string, unknown> = { metadata, data, protocol: kernelSave };
  let service: any;
  const ctx: any = {
    getService: (name: string) => {
      if (name in services) return services[name];
      throw new Error(`no service ${name}`);
    },
    registerService: (name: string, svc: unknown) => { if (name === 'datasource-admin') service = svc; },
    trigger: async () => {},
    logger: { warn() {}, info() {}, error() {}, debug() {} },
  };
  await new DatasourceAdminServicePlugin({}).init(ctx);
  return { data, kernelSave, registry, service };
}

describe('[ADR-0070 D1] a Setup datasource create with no package', () => {
  it('is refused 422 WRITABLE_PACKAGE_REQUIRED through the kernel save, and nothing is written', async () => {
    const { data, kernelSave, registry, service } = await boot();
    const outcome = await service
      .createDatasource({ name: 'loose_ds', driver: 'sqlite', active: false, config: { filename: '/tmp/loose.db' } })
      .then(() => ({ code: 'RESOLVED', status: 201 }), (err: any) => ({ code: err?.code, status: err?.status }));

    expect(outcome).toEqual({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422 });
    expect(kernelSave.saves.map((s) => s.type)).toEqual(['datasource']);
    expect(data.rows).toEqual([]);
    expect(registry.has('loose_ds')).toBe(false);
  });
});
