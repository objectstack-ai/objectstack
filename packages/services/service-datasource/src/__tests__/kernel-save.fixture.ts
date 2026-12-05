// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0070 D1] A stand-in for the kernel's metadata save (`saveMetaItem` on
 * the `protocol` service), for the plugin-level suites of this package.
 *
 * The datasource admin door stores every record through that save
 * (`datasource-record-save.ts`); this package does not depend on
 * `@objectstack/metadata-protocol`, so a suite that drives the door end to end
 * wires this fixture as its `protocol` service. It does what those suites rely
 * on and no more:
 *
 *  - a create (no active row of the name) naming no package is refused
 *    `422 WRITABLE_PACKAGE_REQUIRED` (with `writablePackages` when given),
 *    nothing written, the kernel's verdict;
 *  - a create-only save (`parentVersion: null`) over an existing row is
 *    refused `409 METADATA_CONFLICT`;
 *  - otherwise the row is written into the engine's `sys_metadata` (or kept in
 *    memory when the engine has no durable store), with the checksum the
 *    kernel's repository stamps and the package in `package_id`;
 *  - after a durable write, the projector a plugin registered for the type
 *    runs, as the kernel's awaited mutation projector does.
 *
 * ⛔ It judges no credentials reference. The own-reference rule and the
 * minted-reference pass are pinned on the real save
 * (`@objectstack/metadata-protocol`, `protocol.datasource-credentials-ref-own-reference.test.ts`).
 */

import { hashSpec, readLegacyOrganizationRows } from '@objectstack/metadata-core';

/** The package suites save into: a package the fixture treats as installed and writable. */
export const TEST_PACKAGE = 'test_pkg';

type Projector = (evt: { name: string; state: string }) => Promise<void>;

interface EngineLike {
  find?: (object: string, query: any, options?: any) => Promise<any>;
  insert?: (object: string, row: Record<string, unknown>, options?: any) => Promise<unknown>;
  update?: (object: string, row: Record<string, unknown>, options?: any) => Promise<unknown>;
  getDriverForObject?: (object: string) => unknown;
}

export interface KernelSaveRequest {
  type: string;
  name: string;
  item: unknown;
  parentVersion?: string | null;
  packageId?: string;
  mintedCredentialsRef?: string;
}

export function kernelSaveFixture(engine?: EngineLike, opts: { writablePackages?: readonly string[] } = {}) {
  const saves: KernelSaveRequest[] = [];
  const projectors = new Map<string, Projector>();
  const memory = new Map<string, Record<string, unknown>>();
  const durable = typeof engine?.insert === 'function' && typeof engine?.find === 'function';
  const context = { isSystem: true } as const;
  let nextId = 0;

  return {
    saves,
    memory,
    projectors,
    registerMutationProjector(type: string, projector: Projector): void {
      projectors.set(type, projector);
    },
    async saveMetaItem(request: KernelSaveRequest): Promise<{ success: true }> {
      saves.push(request);
      const where = { type: request.type, name: request.name, state: 'active' };
      // The environment's row: a legacy organization's row (ADR-0131 D6) is
      // never the one a save writes.
      let existing: Record<string, unknown> | undefined;
      if (durable) {
        const rows = ((await engine!.find!('sys_metadata', { where }, { context })) ?? []) as Array<Record<string, unknown>>;
        const legacy = await readLegacyOrganizationRows(engine!.getDriverForObject?.('sys_metadata') as never);
        existing = rows.find((row) => !legacy.has(String(row.id)));
      } else {
        existing = memory.get(request.name);
      }
      if (!existing && !request.packageId) {
        throw Object.assign(new Error(`Cannot create ${request.type}/${request.name} with no package (kernel save fixture).`), {
          code: 'WRITABLE_PACKAGE_REQUIRED',
          status: 422,
          ...(opts.writablePackages ? { writablePackages: [...opts.writablePackages] } : {}),
        });
      }
      if (existing && request.parentVersion === null) {
        throw Object.assign(new Error(`${request.type}/${request.name} already exists (kernel save fixture).`), {
          code: 'METADATA_CONFLICT',
          status: 409,
        });
      }
      const now = new Date().toISOString();
      const metadata = JSON.stringify(request.item);
      const checksum = hashSpec(request.item as Record<string, unknown>, request.type);
      if (existing) {
        const patch = { metadata, checksum, updated_at: now, version: ((existing.version as number) || 0) + 1, state: 'active' };
        if (durable) await engine!.update?.('sys_metadata', patch, { where: { id: existing.id }, context });
        else memory.set(request.name, { ...existing, ...patch });
      } else {
        const row = {
          id: `ksf_${++nextId}`,
          name: request.name,
          type: request.type,
          scope: 'platform',
          metadata,
          checksum,
          state: 'active',
          version: 1,
          package_id: request.packageId ?? null,
          created_at: now,
          updated_at: now,
        };
        if (durable) await engine!.insert!('sys_metadata', row, { context });
        else memory.set(request.name, row);
      }
      // The kernel's projector reads the stored row back, so it runs only over
      // a durable store: an in-memory row is one no projector could read.
      if (durable) await projectors.get(request.type)?.({ name: request.name, state: 'active' });
      return { success: true };
    },
  };
}
