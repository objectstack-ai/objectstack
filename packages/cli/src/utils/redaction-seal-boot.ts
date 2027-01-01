// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { printInfo, printWarning } from './format.js';
import { mayRegisterCheckpointSigner } from './checkpoint-signer-known.js';
import { describeUnloadableHostConfig, type SchemaMigrationComposition } from './schema-migration-plugins.js';
import type { bootSchemaStack } from './schema-migrate.js';

/**
 * The boot of an `os migrate` command that rewrites sealed rows, and who signs
 * the amendments it writes (ADR-0154 D7).
 *
 * The host's checkpoint signer and sink are registered by its plugins, those of
 * the config and those `os plugin install` installed. So the run composes them
 * as `os audit verify` does: for their declarations, `init()` runs and
 * `start()` does not. A plugin that cannot be composed is left out and named.
 */

/** The object every redaction amendment is stored in (`@objectstack/plugin-audit`). */
const AMENDMENTS = 'sys_audit_amendment';

/** The boot options of such a run. ⛔ Neither mode runs a schema change: a table of a host plugin is never created. */
export function sealedRewriteBoot(apply: boolean): Omit<Parameters<typeof bootSchemaStack>[0], 'jsonOutput'> {
  return {
    composeHostStack: true,
    composeInstalledPlugins: true,
    composeServedPlatform: true,
    leaveOutUncomposable: true,
    // As `os serve` connects them: a ledger table or an archive may live in one.
    composeDeclaredDatasources: true,
    // A remote libSQL connection cannot hold schema changes back, so a run there
    // boots with the schema sync skipped. [#47324] ⛔ Never one mode alone: a dry
    // run that is refused where --apply runs leaves a write nobody could preview.
    deferSchemaDdl: true,
    deferredDdlUnsupported: 'skip-schema-sync',
    // A dry run creates no file.
    ...(apply ? {} : { readOnlyProbe: true }),
  };
}

/**
 * [#47324] What a run booted by {@link sealedRewriteBoot} says when its boot
 * skipped the schema sync (the Turso REMOTE transport), or `null` when it did
 * not. Such a boot has no list of missing tables, and an `--apply` run brings
 * the tables it writes up to date itself ({@link syncRewrittenTables}), which
 * on that transport also rewrites a datetime stored in an older spelling: no
 * dry run can count that, so it says so.
 */
export function skippedSyncOfSealedRewrite(stack: { schemaSync?: string }, apply: boolean, objects?: readonly string[]): string | null {
  if (stack.schemaSync !== 'skipped') return null;
  const tables = objects ? `the tables of ${objects.join(', ')} and of the amendments` : 'the tables it rewrites and the one of the amendments';
  const work = 'creates a table or column that is missing and rewrites a date and time stored in an older spelling to the same instant';
  return 'Schema sync was SKIPPED: this database\'s transport (the Turso REMOTE transport) cannot hold schema DDL back. '
    + (apply
      ? `Once it holds the audit seal lock, and before its first rewrite, this run brings ${tables} up to date: it ${work}. The counts leave that out.`
      : `This dry run writes nothing. --apply first brings ${tables} up to date: it ${work}. The counts leave that out. `
        + 'A column the database lacks can end this dry run with an error.');
}

interface SyncingEngine {
  getDriverForObject(object: string): unknown;
  syncObjectSchema(object: string): Promise<void>;
}

/**
 * Bring the tables an `--apply` run writes up to date: `objects`, which it
 * rewrites, and the amendments. ⛔ Called by `underAuditSealLock` alone, once it
 * holds the lock: this can rewrite a stored datetime, and a run the lock
 * refuses says that nothing was changed. The boot held every schema change back, and
 * these are the platform's (or the app's, which the command synced before). A
 * rotation-managed one (`sys_activity`) also takes writes only once it is synced.
 */
export async function syncRewrittenTables(engine: unknown, objects: readonly string[]): Promise<void> {
  const { getDriverForObject, syncObjectSchema } = engine as SyncingEngine;
  for (const object of new Set([...objects, AMENDMENTS])) {
    const driver = getDriverForObject.call(engine, object) as
      | { setDeferredDdl?(deferred: boolean): void; readonly schemaDdlDeferred?: boolean }
      | undefined;
    // A boot that skipped the schema sync holds nothing back, and its driver refuses to.
    const held = driver?.schemaDdlDeferred === true;
    if (held) driver.setDeferredDdl?.(false);
    try {
      await syncObjectSchema.call(engine, object);
    } finally {
      if (held) driver.setDeferredDdl?.(true);
    }
  }
}

/** Who signs the amendments of a run, as its JSON report carries it. */
export interface RedactionSigning {
  /** The host's registered signer, this deployment's local key, or `null` when this run cannot sign: each sealed row is refused. */
  readonly signer: 'registered' | 'local' | null;
  /** Whether the host registers a sink, which takes each amendment off the host. */
  readonly sink: 'registered' | null;
  /** Why this run cannot sign, when `signer` is `null`. */
  readonly unavailable: string | null;
  /** Plugins this run left out, one line each. */
  readonly notComposed: readonly string[];
  /** With no signer registered: the plugins that may register one that this run does not hold, `notComposed` included. */
  readonly mayRegisterSigner: readonly string[];
  /** Writes a host plugin tried while it loaded, which the boot refused. */
  readonly guardNote: string | null;
}

export function redactionSigning(
  seal: { readonly crypto?: unknown; readonly signer?: unknown; readonly sink?: unknown },
  unavailable: string | null,
  composition: SchemaMigrationComposition,
): RedactionSigning {
  return {
    signer: seal.crypto === undefined ? null : seal.signer === undefined ? 'local' : 'registered',
    sink: seal.sink === undefined ? null : 'registered',
    unavailable: seal.crypto === undefined ? (unavailable ?? describeUnloadableHostConfig(composition) ?? 'none is composed') : null,
    notComposed: composition.notComposed ?? [],
    mayRegisterSigner: seal.signer === undefined ? mayRegisterCheckpointSigner(composition) : [],
    guardNote: composition.writeGuardNote ?? null,
  };
}

/** The same, for a person. */
export function printRedactionSigning(signing: RedactionSigning): void {
  if (signing.signer === 'registered') {
    printInfo('Signer: the checkpoint signer this host registers (audit.checkpointSigner) signs each amendment of a sealed row.');
  } else if (signing.signer === 'local') {
    printInfo("Signer: this deployment's local signing key signs each amendment of a sealed row; no plugin this run loaded registers a signer.");
  } else {
    printInfo(`Signer: none. This run has no crypto provider (${signing.unavailable}), so it cannot amend a sealed row, and refuses each one.`);
  }
  if (signing.sink !== null) printInfo('Sink: the checkpoint sink this host registers (audit.checkpointSink) takes each amendment.');
  for (const line of signing.notComposed) printWarning(`Not loaded for this run. ${line}`);
  if (signing.mayRegisterSigner.length > 0) {
    for (const line of signing.mayRegisterSigner) {
      if (!signing.notComposed.includes(line)) printWarning(`May register a signer this run does not hold. ${line}`);
    }
    printWarning('If this host has a signer of its own, this run does not hold it: a row its checkpoints seal is refused, never signed for with the local key.');
  }
  if (signing.guardNote !== null) printWarning(signing.guardNote);
}
