// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { CONVENTIONAL_ARTIFACT_RELATIVE_PATH } from './artifact-precedence.js';
import { reportedDatabase } from './declared-default-database.js';
import { reserveStdoutForJson } from './json-stdout.js';
import { findHostConfig } from './schema-migration-plugins.js';
import type { SchemaStack } from './schema-migrate.js';

/**
 * `os migrate meta --stored` in a project whose build output is missing.
 *
 * The boot reads which database a deployment declares off the compiled artifact.
 * With no artifact it opened the default local file, and where that file did not
 * exist the command reported zero rows and `clean: true` with exit 0: it had read
 * no stored metadata at all. Two things follow here, both only where there is no
 * artifact and the operator named no database:
 *
 *  - a host config that routes objects to a declared datasource is composed, as
 *    `os migrate plan` composes it, so the declared database is the one read
 *    ({@link readUnbuiltProject});
 *  - a database without a `sys_metadata` table is refused, not reported clean
 *    ({@link refusalOverNoStoredMetadata}).
 *
 * With the artifact, or with a database the operator named, which database is
 * read is not in doubt, so the absence of that table stays an answer: empty work,
 * exit 0, as every read-only data command gives it.
 */
export interface UnbuiltProject {
  /** Where the build output was looked for, absolute. */
  artifactPath: string;
  /** The config routes objects to a datasource of its own: compose it into the boot. */
  composeHostStack: boolean;
}

/** A refusal, in the shape the `os migrate` commands answer under `--json`. */
export interface StoredMetadataRefusal {
  error: 'no_build_output' | 'host_config_unloadable';
  message: string;
  artifact: string;
  database?: string;
}

const NAME_THE_DATABASE = 'name the database that holds it in --database-url or OS_DATABASE_URL';

/** The missing build output, as both refusals say it. */
const missingBuild = (project: UnbuiltProject): string => `There is no build output at ${project.artifactPath}`;

/**
 * The project as this run finds it, or `null` where nothing here applies: the
 * build output is there (one that cannot be read already stops the boot), or the
 * operator named the database in `--database-url`, the environment or a `.env*` file. The path is the boot's own (`resolveArtifactPathInput`,
 * `@objectstack/runtime`): `OS_ARTIFACT_PATH`, else the conventional one. One at
 * a URL is left to the boot, which is what fetches it.
 *
 * Called after the project's `.env*` files are loaded (`probeMigrationTarget`).
 */
export async function readUnbuiltProject(
  opts: { databaseUrl?: string; jsonOutput: boolean; cwd?: string },
): Promise<UnbuiltProject | StoredMetadataRefusal | null> {
  const cwd = opts.cwd ?? process.cwd();
  const named = process.env.OS_ARTIFACT_PATH ?? CONVENTIONAL_ARTIFACT_RELATIVE_PATH;
  if (/^https?:\/\//i.test(named)) return null;
  const project: UnbuiltProject = { artifactPath: path.resolve(cwd, named), composeHostStack: false };
  if (existsSync(project.artifactPath)) return null;

  const { resolveArtifactCollections, resolveStandaloneDatabase } = await import('@objectstack/runtime');
  const { source } = resolveStandaloneDatabase({
    projectRoot: cwd, ...(opts.databaseUrl ? { databaseUrl: opts.databaseUrl } : {}),
  });
  if (source === 'explicit' || source === 'env') return null;
  const hostConfig = findHostConfig(cwd);
  if (hostConfig === null) return project;

  // The config is the project's own code, and may print.
  const releaseStdout = opts.jsonOutput ? reserveStdoutForJson() : () => { /* stdout is the caller's */ };
  try {
    const { loadConfig } = await import('./config.js');
    const { config } = await loadConfig(hostConfig);
    const rules = (resolveArtifactCollections(config) as { datasourceMapping?: unknown }).datasourceMapping;
    project.composeHostStack = Array.isArray(rules)
      && rules.some((rule) => typeof rule?.datasource === 'string' && rule.datasource !== 'default');
    return project;
  } catch (error) {
    return {
      error: 'host_config_unloadable',
      message: `${missingBuild(project)}, and ${hostConfig} could not be loaded: `
        + `${error instanceof Error ? error.message : String(error)}. So the database this project declares is not known, `
        + `and no stored metadata was read. Fix the config and run "os build", or ${NAME_THE_DATABASE}, then re-run.`,
      artifact: project.artifactPath,
    };
  } finally {
    releaseStdout();
  }
}

/**
 * The refusal for a booted read-only stack whose database has no `sys_metadata`
 * table, or `null` where the table is there, with rows or without.
 *
 * That one table is asked about, and not whether any ObjectStack table exists: a
 * local file beside a declared default holds `sys_packages` while the stored
 * metadata is in the other database.
 */
export function refusalOverNoStoredMetadata(
  project: UnbuiltProject,
  stack: Pick<SchemaStack, 'tableAbsent'> & Parameters<typeof reportedDatabase>[0],
): StoredMetadataRefusal | null {
  if (!stack.tableAbsent('sys_metadata')) return null;
  const { database } = reportedDatabase(stack);
  return {
    error: 'no_build_output',
    message: `No stored metadata was read. ${missingBuild(project)}, no database was named, and the one this run opened `
      + `(${database}) has no sys_metadata table. Run "os build" in the project root first, or ${NAME_THE_DATABASE}, then re-run.`,
    artifact: project.artifactPath,
    database,
  };
}
