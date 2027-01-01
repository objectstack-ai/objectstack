// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { CONVENTIONAL_ARTIFACT_RELATIVE_PATH } from './artifact-precedence.js';
import { isDefaultFile, readDeclaredDefaultOfArtifact, type DeclaredDefault } from './declared-default-database.js';
import type { SchemaStack, SchemaStackBoot } from './schema-migrate.js';
import { readUnbuiltProject } from './unbuilt-stored-metadata.js';

/**
 * [#47541] A writing command leaves no stray local SQLite file beside the
 * database the project declares.
 *
 * Where a project declares its default datasource and the resolution still ends
 * at the default local file (a server declared by `host` and `port`, or any
 * declaration of a project without build output), a boot opens that file as its
 * primary although no object is in it. A read-only boot opens a missing one in
 * memory (`readOnlyProbe`); a writing boot created it, empty, and an operator
 * could take it for the database of the deployment.
 *
 * The same in-memory stand-in is used here, for the primary alone, and only
 * where nothing can be written to it: the declaration says so before the boot,
 * and the engine is asked again after it. Where the two disagree, the boot is
 * made again with the file, so no write ever goes to the stand-in. The package
 * registry's table, `sys_packages`, does not count: these commands write no row
 * of it, and `os serve` or `os migrate apply` creates it.
 *
 * Called by `bootSchemaStack` alone.
 */
export async function bootWithoutUnusedLocalFile(
  opts: SchemaStackBoot,
  boot: (opts: SchemaStackBoot, absentPrimary?: { inMemory?: boolean }) => Promise<SchemaStack>,
): Promise<SchemaStack> {
  if (opts.readOnlyProbe || opts.createsLocalFile) return boot(opts);
  const file = await unusedLocalFile(opts);
  if (file === null) return boot(opts);
  const stack = await boot(opts, { inMemory: true });
  // A declared database that IS this file exists now, and is then the primary's too.
  if (stack.declaredDefault?.localObjects === false && !existsSync(file)) return stack;
  await stack.shutdown();
  return boot(opts);
}

/** The default local file, when it does not exist and the project declares a database for every object; else `null`. */
async function unusedLocalFile(opts: SchemaStackBoot): Promise<string | null> {
  const projectRoot = opts.projectRoot ?? process.cwd();
  const databaseUrl = opts.databaseUrl ? { databaseUrl: opts.databaseUrl } : {};
  const { resolveStandaloneDatabase } = await import('@objectstack/runtime');
  const resolved = resolveStandaloneDatabase({ projectRoot, ...databaseUrl });
  if (!isDefaultFile(resolved) || !resolved.sqliteFile || existsSync(resolved.sqliteFile)) return null;

  const artifact = process.env.OS_ARTIFACT_PATH ?? CONVENTIONAL_ARTIFACT_RELATIVE_PATH;
  if (/^https?:\/\//i.test(artifact)) return null; // only the boot fetches it
  let declared: DeclaredDefault | undefined;
  if (existsSync(path.resolve(projectRoot, artifact))) {
    declared = await readDeclaredDefaultOfArtifact(resolved, path.resolve(projectRoot, artifact));
  } else if (opts.composeHostStack) {
    // Without the host stack the config's declaration is no part of the boot.
    const project = await readUnbuiltProject({ jsonOutput: opts.jsonOutput, cwd: projectRoot, ...databaseUrl });
    if (project !== null && !('error' in project)) declared = project.declaredDefault;
  }
  return declared && !declared.localObjects ? resolved.sqliteFile : null;
}
