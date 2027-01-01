// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { CONVENTIONAL_ARTIFACT_RELATIVE_PATH } from './artifact-precedence.js';
import { readDeclaredDefaultOfBundle, reportedDatabase, type DeclaredDefault } from './declared-default-database.js';
import { CommandRefusal, type RefusalDocument } from './format.js';
import { reserveStdoutForJson } from './json-stdout.js';
import { findHostConfig } from './schema-migration-plugins.js';
import type { SchemaStack, SchemaStackBoot } from './schema-migrate.js';

/**
 * A one-shot command in a project whose build output is missing: `os migrate meta
 * --stored`, which asks here itself, and every other command that boots through
 * `bootSchemaStack`, for which the boot asks ({@link bootOverProjectDatabase}).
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
 * The boot's own rule for the others is narrower. A config that loads says which
 * database is meant, so what is not in that database is an answer. Only where there
 * is no config either does `sys_metadata` decide: every database ObjectStack has
 * run on has it, whatever table the command reads, and the local file beside a
 * declared default does not.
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
  /** The host config that says so, or `null` where the project has none. */
  hostConfig: string | null;
  /** [#47541] The default datasource that config declares, beside the default local file. */
  declaredDefault?: DeclaredDefault;
}

/** A refusal, in the shape the `os migrate` commands answer under `--json`. */
export interface StoredMetadataRefusal extends RefusalDocument {
  error: 'no_build_output' | 'host_config_unloadable';
  message: string;
  artifact: string;
  database?: string;
}

const NAME_THE_DATABASE = 'name the database in --database-url or OS_DATABASE_URL';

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
  const project: UnbuiltProject = { artifactPath: path.resolve(cwd, named), composeHostStack: false, hostConfig: null };
  if (existsSync(project.artifactPath)) return null;

  const { resolveArtifactCollections, resolveStandaloneDatabase } = await import('@objectstack/runtime');
  const resolved = resolveStandaloneDatabase({
    projectRoot: cwd, ...(opts.databaseUrl ? { databaseUrl: opts.databaseUrl } : {}),
  });
  if (resolved.source === 'explicit' || resolved.source === 'env') return null;
  const hostConfig = findHostConfig(cwd);
  if (hostConfig === null) return project;
  project.hostConfig = hostConfig;

  // The config is the project's own code, and may print.
  const releaseStdout = opts.jsonOutput ? reserveStdoutForJson() : () => { /* stdout is the caller's */ };
  try {
    const { loadConfig } = await import('./config.js');
    const { config } = await loadConfig(hostConfig);
    const collections = resolveArtifactCollections(config) as { datasourceMapping?: unknown };
    const rules = collections.datasourceMapping;
    project.composeHostStack = Array.isArray(rules)
      && rules.some((rule) => typeof rule?.datasource === 'string' && rule.datasource !== 'default');
    const declaredDefault = readDeclaredDefaultOfBundle(resolved, collections);
    return declaredDefault ? { ...project, declaredDefault } : project;
  } catch (error) {
    return {
      error: 'host_config_unloadable',
      message: `${missingBuild(project)}, and ${hostConfig} could not be loaded: `
        + `${error instanceof Error ? error.message : String(error)}. So the database this project declares is not known, `
        + `and nothing was read or written. Fix the config and run "os build", or ${NAME_THE_DATABASE}, then re-run.`,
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
    message: `Nothing was read or written. ${missingBuild(project)}, no database was named, and the one this run opened `
      + `(${database}) has no sys_metadata table. Run "os build" in the project root first, or ${NAME_THE_DATABASE}, then re-run.`,
    artifact: project.artifactPath,
    database,
  };
}

/** The options of `bootSchemaStack` for a project whose build output is missing. Neither matters where it is there, or where the operator named the database. */
export interface UnbuiltProjectOption {
  /**
   * What the boot does on a project without build output, for a caller that named
   * no database. Every value but the last reads the config, boots on the database
   * it declares, and refuses a config that does not load.
   *
   * - `'refuse-unknown'`, the default: with no config either, a local file without
   *   `sys_metadata` is refused ({@link refusalOverNoStoredMetadata}).
   * - `'may-be-new'`: that file is accepted. For a command a new deployment runs
   *   before its first start.
   * - `'caller-asks'`: nothing here. The caller reads the config and refuses by itself.
   *
   * A caller that gives a value has a row with its reason in
   * `data-command-database.contract.test.ts`.
   */
  unbuiltProject?: 'refuse-unknown' | 'may-be-new' | 'caller-asks';
  /**
   * The command's subject is the app's own objects too, which the build output
   * brings. Without it, a config that declares no datasource is composed as well:
   * otherwise the command would report on no object at all.
   */
  readsAppObjects?: boolean;
}

/**
 * Boot on the database the project means, or refuse (`CommandRefusal`) before
 * anything is opened for writing. Called by `bootSchemaStack` alone, once the
 * project's `.env*` files are loaded.
 */
export async function bootOverProjectDatabase(
  opts: SchemaStackBoot,
  boot: (opts: SchemaStackBoot) => Promise<SchemaStack>,
): Promise<SchemaStack> {
  const { unbuiltProject: posture = 'refuse-unknown', readsAppObjects = false } = opts;
  if (posture === 'caller-asks') return boot(opts);
  const project = await readUnbuiltProject({
    jsonOutput: opts.jsonOutput,
    ...(opts.databaseUrl ? { databaseUrl: opts.databaseUrl } : {}),
    ...(opts.projectRoot ? { cwd: opts.projectRoot } : {}),
  });
  if (project === null) return boot(opts);
  if ('error' in project) throw new CommandRefusal(project);
  if (project.hostConfig !== null) {
    return boot(project.composeHostStack || readsAppObjects ? { ...opts, composeHostStack: true } : opts);
  }
  if (posture === 'refuse-unknown') {
    // Asked on a boot of its own, which creates nothing: a writing boot creates the
    // file and its tables before anyone can look. What it opens is the local file.
    const probe = await boot({
      jsonOutput: opts.jsonOutput, deferSchemaDdl: true, readOnlyProbe: true,
      ...(opts.projectRoot ? { projectRoot: opts.projectRoot } : {}),
    });
    const refused = refusalOverNoStoredMetadata(project, probe);
    await probe.shutdown();
    if (refused !== null) throw new CommandRefusal(refused);
  }
  return boot(opts);
}
