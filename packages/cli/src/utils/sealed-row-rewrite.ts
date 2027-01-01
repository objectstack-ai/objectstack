// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { AuditRedactionSeal, RedactionAmender } from '@objectstack/plugin-audit';
import { composeRedactionSeal } from './audit-redaction-seal.js';
import { underAuditSealLock } from './audit-seal-lock.js';
import { buildDataMigrationPlugins } from './data-migration-plugins.js';
import { sealedRewriteBoot, skippedSyncOfSealedRewrite, type RedactionSigning } from './redaction-seal-boot.js';
import { composeProviderForDeclarations } from './schema-migration-plugins.js';
import { bootSchemaStack, type SchemaStack } from './schema-migrate.js';

/**
 * The rows of a sealed object (`lifecycle.seal`) that an app's data migration
 * rewrites (ADR-0154 D7).
 *
 * A rewrite of a row a checkpoint seals is a redaction: a signed amendment for
 * it is stored first, by the one writer the `os migrate audit-*` commands use,
 * and `os audit verify` then reads the row `redacted`. A row whose amendment
 * cannot be written is refused: left as it is, counted and named.
 *
 * The migration's own boot holds the app's objects and no plugin of the host,
 * so it holds neither the ledger's crypto nor the host's checkpoint signer.
 * {@link bootForSealedObjects} boots the composition those commands use, for
 * these objects alone; every other object keeps the migration's own boot. The
 * one exception is `everyObject`: `os migrate owning-companies` walks all of its
 * objects there, because the order of its writes crosses the two.
 *
 * That boot also composes the apps installed on the deployment (`os package
 * install`, Setup), as the migration's own boot does and as `os audit verify`
 * does: a sealed object one of them declares is a candidate there, and a boot
 * that did not register it would stop the whole run over it, dry run included.
 */

/** What became of one row: rewritten (with or without an amendment), or refused and why. */
export type SealedRowOutcome = { readonly amended: boolean } | { readonly refused: string };

/** Rewrites one stored row, or on a dry run decides what would become of it. */
export type SealedRowRewrite = (object: string, id: string, patch: Readonly<Record<string, unknown>>) => Promise<SealedRowOutcome>;

type Engine = AuditRedactionSeal['engine'];
type Row = Record<string, unknown>;
/** The raw rows of an object's store, no engine read or write between. */
export interface RowDriver {
  find(object: string, query: Record<string, unknown>): Promise<Row[]>;
  update(object: string, id: string, data: Row, options?: Record<string, unknown>): Promise<unknown>;
}

/** Whether an object's schema declares `lifecycle.seal`. */
export const declaresSeal = (schema: unknown): boolean =>
  Boolean((schema as { lifecycle?: { seal?: unknown } } | undefined)?.lifecycle?.seal);

export interface SealedObjectsRun<T> {
  readonly result: T;
  readonly signing: RedactionSigning;
  /** The line to print, and exit non-zero on, when the seal lock's session ended mid-run. */
  readonly lostLock: string | null;
  /** The line for `refused` rows that were not rewritten. */
  refusedLine(refused: number): string;
}

/** What {@link bootForSealedObjects} takes, whatever its walk does with the rows. */
export interface SealedObjectsBoot {
  /** The migration, as each amendment names it (`rewritten_by`). */
  readonly command: string;
  readonly objects: readonly string[];
  readonly apply: boolean;
  readonly sealerStopped: boolean;
  readonly jsonOutput: boolean;
  readonly databaseUrl: string | undefined;
  /**
   * What the migration's own boot composes beyond the common set, and its
   * write needs here too: `audit` arms the audit trail of each write,
   * `storage` the file store and its ownership hooks.
   */
  readonly plugins?: { readonly audit?: boolean; readonly storage?: boolean };
  /** What the migration's own boot passes of `--dev` and `--preset`: the host is composed the same way here. */
  readonly serveFlags?: { readonly dev?: boolean; readonly preset?: string };
  /**
   * The walk covers the unsealed objects of the migration's own boot too, so what
   * that boot connects is connected here: the datasources of the installed apps.
   */
  readonly everyObject?: boolean;
  warn(line: string): void;
}

const nameOf = (plugin: unknown): unknown => (plugin as { name?: unknown }).name;

/**
 * Boot the host for its declarations and run `walk` over `objects`, under the
 * audit seal lock on `--apply`. The caller shuts its own stack down first.
 */
export async function bootForSealedObjects<T>(
  options: SealedObjectsBoot,
  walk: (stack: SchemaStack, engine: Engine, amender: RedactionAmender) => Promise<T>,
): Promise<SealedObjectsRun<T>> {
  const { command, objects, apply, warn, plugins = {} } = options;
  const { AuditPlugin, RedactionAmender } = await import('@objectstack/plugin-audit');
  const redaction = await composeRedactionSeal();
  // The storage arm composes the settings service as the redaction seal does: the seal's own is kept.
  const composed = new Set(redaction.plugins.map(nameOf));
  const migration = (await buildDataMigrationPlugins(plugins)).filter((plugin) => !composed.has(nameOf(plugin)));
  const stack = await bootSchemaStack({
    jsonOutput: options.jsonOutput,
    databaseUrl: options.databaseUrl,
    extraPlugins: [
      // Settings before the file store, which reads its adapter from them.
      ...(plugins.storage ? redaction.plugins : []),
      ...migration,
      // The audit plugin for its objects only, where the migration's own boot writes no audit row either.
      ...(plugins.audit ? [] : [composeProviderForDeclarations(new AuditPlugin({ armSealer: false }))]),
      ...(plugins.storage ? [] : redaction.plugins),
    ],
    ...sealedRewriteBoot(apply),
    ...(options.serveFlags ? { serveFlags: options.serveFlags } : {}),
    // The installed apps, whose sealed objects the migration's own boot walks too.
    composeInstalledPackages: true,
    ...(options.everyObject ? { connectInstalledDatasources: true } : {}),
  });
  try {
    const skippedSync = skippedSyncOfSealedRewrite(stack, apply, objects);
    if (skippedSync !== null) warn(skippedSync);
    const engine = stack.kernel.getService('objectql') as Engine & { getObject(name: string): unknown };
    const missing = objects.filter((object) => !declaresSeal(engine.getObject(object)));
    if (missing.length > 0) {
      throw new Error(`Refusing to run: ${missing.join(', ')} declare(s) lifecycle.seal, and the host's own composition does not register it so. Nothing was rewritten.`);
    }
    const seal = await redaction.seal(stack.kernel, engine);
    const signing = redaction.signing(seal, stack.composition);
    const amender = new RedactionAmender(seal, command, { warn });
    const { result, lostLock } = await underAuditSealLock(
      engine,
      { apply, sealerStopped: options.sealerStopped, objects, warn },
      () => walk(stack, engine, amender),
    );
    return { result, signing, lostLock, refusedLine: (refused) => redaction.refusedLine(refused) };
  } finally {
    await stack.shutdown();
  }
}

/** {@link bootForSealedObjects}, for a walk whose patch is all that its write changes. */
export function rewriteSealedObjects<T>(options: SealedObjectsBoot & {
  walk(stack: SchemaStack, rewrite: SealedRowRewrite): Promise<T>;
}): Promise<SealedObjectsRun<T>> {
  return bootForSealedObjects(options, (stack, engine, amender) => options.walk(stack, async (object, id, patch) => {
    const driver = engine.getDriverForObject(object) as unknown as RowDriver;
    const [row] = await driver.find(object, { where: { id }, limit: 1 });
    const decision = await amender.decide(object, id, patch, { find: async () => (row ? [row] : []) });
    if (decision.kind === 'refused') return { refused: decision.reason };
    if (options.apply) {
      await amender.write(object, decision);
      // Through the driver, and with the row's own `updated_at`: every
      // column the amendment does not name must stay what was sealed.
      await driver.update(object, id, { ...patch, ...(row?.updated_at == null ? {} : { updated_at: row.updated_at }) }, { preserveAudit: true });
    }
    return { amended: decision.kind === 'amend' };
  }));
}
