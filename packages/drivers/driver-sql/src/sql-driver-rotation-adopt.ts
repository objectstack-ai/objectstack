// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Rotation (ADR-0057 P2) on a boot that runs no DDL (`skipSchemaSync` /
 * `OS_SKIP_SCHEMA_SYNC=1`): {@link adoptRotationShards} is the body of
 * `SqlDriver#adoptRotationShards`, and {@link carryRowsOfExpiredWriteShard} is
 * the step `rotateShards` takes before it drops a shard such a boot wrote to.
 *
 * Both read the class through the {@link RotationHost} of the rotation facet.
 * `index.ts` re-exports nothing from here.
 */

import { StorageNameMapping } from '@objectstack/spec/system';
import type { RotationHost } from './sql-driver-rotation.js';
import { rotationColumnList, rotationShardKey } from './sql-driver-schema-sync.js';

/** What `adoptRotationShards` reads off an object declaration. */
export interface RotationDeclaringObject {
  name: string;
  lifecycle?: { storage?: { strategy?: string } };
}

/**
 * Record the shards each rotation-declared object already has, and alias its
 * field registries to them. Without it every write addresses the read-only
 * view under the base name and is refused.
 *
 * New rows land in the newest shard the view reads, an older period's when
 * nothing rotated since; the next `rotateShards` creates the current one. One
 * catalog read per rotation-declared object on a dialect that rotates, none on
 * any other, and none when the shards are already known. No DDL.
 */
export async function adoptRotationShards(
  this: Pick<RotationHost, 'aliasShardBookkeeping' | 'deferredDdl' | 'knex' | 'logDurabilityFailure' | 'logger' | 'rotationStateByTable' | 'supportsRotation' | 'tablesWithTimestamps'>,
  objects: readonly RotationDeclaringObject[],
): Promise<void> {
  if (!this.supportsRotation) return;
  for (const obj of objects) {
    if (obj.lifecycle?.storage?.strategy !== 'rotation') continue;
    const table = StorageNameMapping.resolveTableName(obj);

    // A reload: the shards are known, and kept current by the Rotator. Only the
    // field registries the registration just rebuilt are carried to them again.
    let shards = this.rotationStateByTable.get(table)?.shards;
    if (!shards) {
      const esc = table.replace(/[\\%_]/g, '\\$&');
      const raw: any = await this.knex.raw(
        `SELECT name, type, sql FROM sqlite_master WHERE name = ? OR (name LIKE ? ESCAPE '\\')`,
        [table, `${esc}\\_\\_r%`],
      );
      const rows: Array<{ name: string; type: string; sql: string | null }> = Array.isArray(raw) ? raw : raw?.rows ?? [];
      const base = rows.find((r) => r.name === table);
      // Not rotated yet: a plain table under the base name takes writes as it is.
      if (base?.type === 'table') continue;
      // Only what the view reads: a row put into a shard outside it would be
      // stored and not seen. With no view (another process' Rotator drops and
      // recreates it) every shard counts: the rebuilt view reads them all.
      shards = rows
        .filter((r) => r.type === 'table' && /^__r\d{6,8}$/.test(r.name.slice(table.length)) && (!base || base.sql?.includes(`"${r.name}"`)))
        .map((r) => r.name)
        .sort((a, b) => b.localeCompare(a));
      if (shards.length === 0) {
        // `os migrate plan` / `apply` under the flag: that command reports and creates them itself.
        if (this.deferredDdl) continue;
        this.logDurabilityFailure(
          `[sql-driver] '${table}' has no table to write to: ${base ? 'the tables its view reads are missing' : 'neither its view nor its tables exist'}. ` +
            `The server starts, and every new row of '${table}' is lost until the tables exist. This start creates no table ` +
            `(OS_SKIP_SCHEMA_SYNC=1): run "os migrate apply", then restart.`,
          { object: obj.name, table },
        );
        continue;
      }
      if (!base) {
        this.logger.warn(
          `[sql-driver] the view '${table}' is missing: new rows are stored in '${shards[0]}', and reading '${table}' fails ` +
            'until the next lifecycle sweep creates the view again.',
          { object: obj.name, table },
        );
      }
      this.rotationStateByTable.set(table, { shards, current: shards[0] });
    }
    this.tablesWithTimestamps.add(table);
    for (const shard of shards) this.aliasShardBookkeeping(table, shard);
  }
}

/**
 * Before the Rotator drops a shard past the window: when that is the shard this
 * driver was writing to, move its rows that are still inside the window to the
 * current shard. Only a boot that runs no DDL gets there: it wrote to the
 * newest shard there was, after the server had been down for the whole window.
 * A shard the schema sync or the last sweep made current is one period old at
 * most.
 */
export async function carryRowsOfExpiredWriteShard(
  this: Pick<RotationHost, 'ensureRotation' | 'knex' | 'rotationStateByTable'>,
  table: string,
  obj: { name: string; fields?: Record<string, any>; tenancy?: any; indexes?: any[] },
  policy: { shards: number; unit: 'day' | 'week' | 'month' },
  nowMs: number,
): Promise<void> {
  const written = this.rotationStateByTable.get(table)?.current;
  if (!written) return;
  const unitMs = { day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 }[policy.unit];
  const oldestRetainedKey = rotationShardKey(nowMs - (Math.max(1, policy.shards) - 1) * unitMs, policy.unit);
  if (written.slice(table.length + 3) >= oldestRetainedKey) return;
  // Another process' Rotator may have dropped it already.
  if (!(await this.knex.schema.hasTable(written))) return;
  // The current shard first, every other one kept: new rows land there from here on.
  const { current } = await this.ensureRotation(table, obj, policy, nowMs, false);
  const windowStart = `${oldestRetainedKey.slice(0, 4)}-${oldestRetainedKey.slice(4, 6)}-${oldestRetainedKey.slice(6) || '01'}`;
  const cols = rotationColumnList(obj);
  await this.knex.transaction(async (trx) => {
    await trx.raw(`INSERT INTO "${current}" (${cols}) SELECT ${cols} FROM "${written}" WHERE "created_at" >= ?`, [windowStart]);
    await trx.raw(`DELETE FROM "${written}" WHERE "created_at" >= ?`, [windowStart]);
  });
}
