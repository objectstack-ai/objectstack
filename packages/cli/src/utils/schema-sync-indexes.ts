// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32460] The runtime-owned indexes `os migrate apply` builds beside the DDL
 * it performs, as `os migrate plan` lists them.
 *
 * ## The gap this closes
 *
 * `metadata-protocol` builds `sys_user_permission_set`'s package-less guard,
 * `uniq_sys_user_permission_set_packageless` (ADR-0150 D4), when a schema-sync
 * pass's DDL is done (`objectql:schema-synced`). `os migrate apply` holds that
 * pass's DDL back until the operator confirms, then performs it and announces
 * the pass (`DeferSchemaDdlPlugin.announceSchemaSynced` in `schema-migrate.ts`),
 * and the announcement builds the guard. The plan listed the grant table apply
 * creates and said nothing about the index apply then builds on it, so the plan
 * an operator reads before applying was silent about DDL the apply ran.
 *
 * ## Which indexes: the ones apply builds, and only those
 *
 * The runtime-index preflight (`runtimeIndexProbes` in `metadata-protocol`)
 * describes every runtime-owned index. The maintainer's ruling of 2026-08-22,
 * recorded in that module's header, keeps an index `apply` does not build out of
 * the plan (the plan describes work `apply` will do) and reports what blocks it
 * through `os migrate duplicates`: today `sys_metadata`'s two overlay indexes.
 * The others are built at schema sync, whatever a boot's `runPlatformMigrations`
 * says, which is why `apply` builds them, and why they are listed here: the
 * grant and connection guards, since #42938 the keys of `sys_setting`,
 * `sys_notification_preference` and `sys_metadata_activation`, and since #44073
 * the guard of `sys_user_position`.
 * {@link SCHEMA_SYNC_INDEX_OWNERS} names each by the migration that builds it;
 * an index a later migration builds on `objectql:schema-synced` joins it there.
 *
 * ## When apply builds it: the plan says the same
 *
 * - Only beside DDL apply performs. Apply announces the pass from its flush, and
 *   it flushes only when the boot deferred DDL (a skip-sync boot leaves its
 *   primary to its serving boot) and the plan lists a change to perform.
 * - [#42938] Four of them ARE such a change ({@link SchemaSyncIndexOwner.isWork}):
 *   a database `apply` migrated before it built them has nothing else to apply,
 *   and a server under a role without DDL rights cannot build them for it. The
 *   grant and connection guards are not: missing alone, they wait for other work
 *   or for a serving boot, and nothing is listed.
 * - Not where it already stands: the build reads the catalog first and sends no
 *   DDL, so a standing index is no step. The same catalog statement answers here.
 * - Not on a table that is not there and that the same apply does not create:
 *   the build finds no table and does nothing.
 * - Not on a server that can never build it ([#43078]: MySQL before 8.0.13, or
 *   MariaDB before 10.3). The step says so and is no work, or every run would
 *   list it and ask for confirmation again.
 * - [#46588] Not while a schema-sync pass holds it back: `sys_setting`'s and
 *   `sys_notification_preference`'s, over an organization column that still takes
 *   NULL, in a database without the ownership marker. A boot that goes on builds it.
 * - [#43181] On MariaDB 10.3 and later, what is built for `sys_setting` and
 *   `sys_notification_preference` is another index, beside the declared one:
 *   the step carries that index's name, key and row scope.
 * - Refused where rows the index would hold to one already collide (ADR-0120
 *   D4: the build refuses and touches no row). The step says so, with the count.
 *
 * Read-only: every statement is the owner's (the preflight's own runner and the
 * guard's own catalog statement), and every one is a `SELECT`.
 */

import chalk from 'chalk';
import type { PendingSchemaWork } from '@objectstack/driver-sql';
import { operatorFacingErrorText } from '@objectstack/types';

/** One runtime-owned index `os migrate apply` would build, as the plan lists it. */
export interface SchemaSyncIndexStep {
  /** The exported migration function that builds it. */
  migration: string;
  table: string;
  index: string;
  /** The index's key parts, in key order. */
  keyParts: string[];
  /** The row subset the index covers, or `null` when it covers every row. */
  rowScope: string | null;
  /**
   * - `build`: apply builds it.
   * - `blocked`: apply's build is refused, because rows the index would hold to
   *   one already collide; it leaves every row as it is.
   * - `unreadable`: whether it already stands could not be read; apply builds it
   *   if it is missing.
   * - `unsupported`: this database server cannot build it at all, so it is no
   *   work for any apply.
   */
  status: 'build' | 'blocked' | 'unreadable' | 'unsupported';
  /** Present (`true`) when it takes the place, and the name, of the index the table's metadata declares. */
  replacesDeclared?: true;
  /** Present (`true`) when the table is one this same apply creates first. */
  onCreatedTable?: true;
  /** [#46638] The index of the narrower key that apply drops once this one stands (`superseded-unique-keys.ts`). */
  retires?: string;
  /** On `blocked`: how many key values collide, and how many rows hold them. */
  duplicateKeys?: number;
  duplicateRows?: number;
  /** On `unreadable` and `unsupported`: why. */
  detail?: string;
}

type MetadataProtocol = typeof import('@objectstack/metadata-protocol');

/** The raw-SQL seam (and dialect) behind one table. */
interface IndexSeam {
  exec: (sql: string) => Promise<unknown>;
  client?: string;
}

/** Whether an index stands; `table-absent` when the read itself says the table is not there. */
interface IndexStandingAnswer {
  verdict: 'stands' | 'missing' | 'table-absent' | 'unreadable';
  detail?: string;
}

/** How to ask a database about one index a schema-sync migration builds. */
interface SchemaSyncIndexOwner {
  /** The seam behind the index's table, resolved as its build resolves it. */
  seam: (mp: MetadataProtocol, engine: unknown) => IndexSeam | undefined;
  /** The build's own read of whether the index stands. */
  standing: (mp: MetadataProtocol, seam: IndexSeam) => Promise<IndexStandingAnswer>;
  /** [#43078] Why this server can never build it, when it cannot. */
  obstacle?: (mp: MetadataProtocol, seam: IndexSeam) => Promise<string | undefined>;
  /** [#46588] Whether apply's schema-sync pass leaves it to a boot that goes on. */
  heldBack?: (mp: MetadataProtocol, engine: unknown, seam: IndexSeam) => Promise<boolean>;
  /** [#43181] The index this server gets instead of the described one, when it is another. */
  form?: (mp: MetadataProtocol, seam: IndexSeam) => Promise<Pick<SchemaSyncIndexStep, 'index' | 'keyParts' | 'rowScope'> | undefined>;
  /** [#42938] Whether `apply` builds it when it has nothing else to do (module doc). */
  isWork?: true;
  /** See {@link SchemaSyncIndexStep.replacesDeclared}. */
  replacesDeclared?: true;
}

/** Standing by the build's own catalog statement: a row when the index stands, `undefined` for a dialect without one. */
function standsByStatement(
  statement: (mp: MetadataProtocol, client?: string) => string | undefined,
): SchemaSyncIndexOwner['standing'] {
  return async (mp, { exec, client }) => {
    const sql = statement(mp, client);
    if (sql === undefined) {
      return { verdict: 'unreadable', detail: `there is no catalog statement for the ${client ? `'${client}'` : 'unnamed'} dialect` };
    }
    let result: unknown;
    try {
      result = await exec(sql);
    } catch (error) {
      return { verdict: 'unreadable', detail: operatorFacingErrorText(error) };
    }
    if (result === null || result === undefined) {
      return { verdict: 'unreadable', detail: 'the raw-SQL seam returned no result set' };
    }
    return { verdict: mp.normalizeRows(result).length > 0 ? 'stands' : 'missing' };
  };
}

/** [#42938] One of those `createRuntimeIndexesAtSchemaSync` builds, asked through its own read. */
function runtimeIndexOn(table: string): Pick<SchemaSyncIndexOwner, 'seam' | 'standing' | 'obstacle' | 'heldBack' | 'form' | 'isWork'> {
  return {
    seam: (mp, engine) => mp.resolveIndexSeamForTable(engine, table),
    standing: (mp, { exec, client }) => mp.readRuntimeIndexStanding(exec, table, client),
    obstacle: (mp, { exec, client }) => mp.readRuntimeIndexObstacle(exec, table, client),
    heldBack: (mp, engine, { exec, client }) => mp.isRuntimeIndexHeldBack(engine, exec, table, client),
    form: async (mp, { exec, client }) => {
      const form = await mp.readRuntimeIndexForm(exec, table, client);
      return form && { index: form.index, keyParts: form.keyParts, rowScope: form.rowScope };
    },
    isWork: true,
  };
}

/**
 * The indexes built on `objectql:schema-synced`, which `os migrate apply`
 * therefore builds, keyed by the migration that builds each (module doc).
 * Everything else about each one is read from its `runtimeIndexProbes` entry.
 */
const SCHEMA_SYNC_INDEX_OWNERS: Readonly<Record<string, SchemaSyncIndexOwner>> = {
  ensureUserPermissionSetPackagelessIndex: {
    seam: (mp, engine) => mp.resolveUserPermissionSetIndexSeam(engine),
    standing: standsByStatement((mp, client) => mp.buildUserPermissionSetPackagelessIndexPresenceSql(client)),
  },
  ensureConnectorConnectionPackagelessIndex: {
    seam: (mp, engine) => mp.resolveConnectorConnectionIndexSeam(engine),
    standing: standsByStatement((mp, client) => mp.buildConnectorConnectionPackagelessIndexPresenceSql(client)),
  },
  ensureSysSettingIdentityIndex: { ...runtimeIndexOn('sys_setting'), replacesDeclared: true },
  ensureNotificationPreferenceIdentityIndex: { ...runtimeIndexOn('sys_notification_preference'), replacesDeclared: true },
  ensureActivationLedgerPackagelessIndex: runtimeIndexOn('sys_metadata_activation'),
  ensureUserPositionUnitlessIndex: runtimeIndexOn('sys_user_position'),
};

/** The migrations {@link collectSchemaSyncIndexes} reads, for the pin that holds the list to its rule. */
export const SCHEMA_SYNC_INDEX_MIGRATIONS: readonly string[] = Object.keys(SCHEMA_SYNC_INDEX_OWNERS);

export interface CollectSchemaSyncIndexesInput {
  /** The boot's schema sync (`SchemaStack.schemaSync`): only a deferred boot's apply announces the pass. */
  schemaSync: 'deferred' | 'performed' | 'skipped';
  /** Whether the plan lists any OTHER change (drift or pending work): apply then flushes whatever stands. */
  applyPerformsWork: boolean;
  /** The work the boot held back: a `create_table` here is a table the same apply creates. */
  pending: readonly PendingSchemaWork[];
  /**
   * The ObjectQL engine, through which each index's seam is resolved: asked
   * only when a step depends on the database, so a plan whose apply would
   * build nothing never reads the service.
   */
  engine: () => unknown;
  /** Only the indexes these migrations build: apply's read-back of the ones it listed. */
  only?: readonly string[];
}

/**
 * Every index `os migrate apply` would build on this database, in the order
 * {@link SCHEMA_SYNC_INDEX_OWNERS} names them. `[]` when apply builds none: each
 * one already stands, its table is not there, or apply performs no DDL at all
 * (module doc, "When apply builds it").
 *
 * [#42938] With no other change to perform, what decides is whether one of the
 * four that are work of their own is missing. If so apply runs, and builds
 * every index listed; if not, apply does nothing, and only what keeps one of the
 * four from being called in place is listed: rows to settle, or a failed read.
 */
export async function collectSchemaSyncIndexes(input: CollectSchemaSyncIndexesInput): Promise<SchemaSyncIndexStep[]> {
  if (input.schemaSync !== 'deferred') return [];
  const owners = Object.entries(SCHEMA_SYNC_INDEX_OWNERS).filter(([migration]) => input.only?.includes(migration) ?? true);
  if (input.applyPerformsWork) return readSteps(input, owners);
  const own = await readSteps(input, owners.filter(([, owner]) => owner.isWork));
  if (!schemaSyncIndexesAreWork(own)) return own;
  return readSteps(input, owners);
}

/**
 * What `plan` and `apply` say in place of "in sync" when nothing is left to
 * apply but these steps are listed. `undefined` when none is.
 */
export function describeUnsettledIndexes(steps: readonly SchemaSyncIndexStep[]): string | undefined {
  if (steps.length === 0) return undefined;
  const reasons = [
    ...(steps.some((step) => step.status === 'blocked') ? ['a refused index waits for its rows to be resolved'] : []),
    ...(steps.some((step) => step.status === 'unsupported') ? ['this server cannot build an index'] : []),
    ...(steps.some((step) => step.status === 'unreadable') ? ['whether an index stands could not be read'] : []),
  ];
  return `Nothing to apply now, but the indexes above are not known to be in place: ${reasons.join(', and ')}.`;
}

/** Whether `os migrate apply` has one of these indexes to build. */
export function schemaSyncIndexesAreWork(steps: readonly SchemaSyncIndexStep[]): boolean {
  return steps.some((step) => step.status === 'build');
}

async function readSteps(
  input: CollectSchemaSyncIndexesInput,
  owners: ReadonlyArray<[migration: string, owner: SchemaSyncIndexOwner]>,
): Promise<SchemaSyncIndexStep[]> {
  const mp = await import('@objectstack/metadata-protocol');
  const created = new Set(input.pending.filter((w) => w.kind === 'create_table').map((w) => w.table));

  const steps: SchemaSyncIndexStep[] = [];
  for (const [migration, owner] of owners) {
    const probe = mp.runtimeIndexProbes().find((p) => p.migration === migration);
    if (!probe) {
      throw new Error(
        `The runtime-index preflight describes no index built by ${migration}, so this plan cannot say what ` +
        '"os migrate apply" builds beside its DDL. Upgrade @objectstack/metadata-protocol and @objectstack/cli together.',
      );
    }
    const described = {
      migration,
      table: probe.table,
      index: probe.index,
      keyParts: [...probe.keyParts],
      rowScope: probe.rowScope,
      ...(owner.replacesDeclared ? { replacesDeclared: true as const } : {}),
    };

    // The same apply creates the table and then builds the index on it: an
    // empty table holds no collision. [#43078] Only the server can be in the way.
    if (created.has(probe.table)) {
      const seam = seamOfCreatedTable(mp, input, owner);
      const obstacle = seam && (await owner.obstacle?.(mp, seam));
      const step = seam ? await stepOnServer(mp, seam, owner, described) : described;
      steps.push(obstacle === undefined
        ? { ...step, status: 'build', onCreatedTable: true }
        : { ...step, status: 'unsupported', detail: obstacle });
      continue;
    }
    let engine: unknown;
    try {
      engine = input.engine();
    } catch (error) {
      steps.push({ ...described, status: 'unreadable', detail: operatorFacingErrorText(error) });
      continue;
    }
    // No raw-SQL driver behind the table: the build has no seam either and builds nothing.
    const seam = owner.seam(mp, engine);
    if (!seam) continue;

    // Standing: the build leaves it as it is, so there is no step. Asked first,
    // because it reads the catalog alone.
    const standing = await owner.standing(mp, seam);
    if (standing.verdict === 'stands' || standing.verdict === 'table-absent') continue;
    if (await owner.heldBack?.(mp, engine, seam)) continue;
    const step = await stepOnServer(mp, seam, owner, described);
    const obstacle = await owner.obstacle?.(mp, seam);
    if (obstacle !== undefined) {
      steps.push({ ...step, status: 'unsupported', detail: obstacle });
      continue;
    }

    const [preflight] = await mp.collectRuntimeIndexPreflight(seam.exec, { client: seam.client, migrations: [migration] });
    if (!preflight || preflight.status === 'table-absent') continue;
    if (preflight.status === 'unreadable') {
      steps.push({ ...step, status: 'unreadable', ...(preflight.detail ? { detail: preflight.detail } : {}) });
      continue;
    }
    // A colliding key cannot sit under a standing unique index over the same
    // key and rows, so `blocked` says the index is missing even where the
    // catalog could not.
    if (preflight.status === 'blocked') {
      steps.push({
        ...step,
        status: 'blocked',
        duplicateKeys: preflight.groups.length,
        duplicateRows: preflight.groups.reduce((n, g) => n + g.rowCount, 0),
      });
      continue;
    }
    if (standing.verdict === 'unreadable') {
      steps.push({ ...step, status: 'unreadable', ...(standing.detail ? { detail: standing.detail } : {}) });
      continue;
    }
    steps.push({ ...step, status: 'build' });
  }
  return steps;
}

/** The seam behind a table that does not exist yet; an engine that cannot be reached answers none. */
function seamOfCreatedTable(
  mp: MetadataProtocol,
  input: CollectSchemaSyncIndexesInput,
  owner: SchemaSyncIndexOwner,
): IndexSeam | undefined {
  try {
    return owner.seam(mp, input.engine());
  } catch {
    return undefined;
  }
}

/** [#43181] `described`, as the index this server gets: one built beside the declared index replaces nothing. */
async function stepOnServer<T extends Pick<SchemaSyncIndexStep, 'index' | 'keyParts' | 'rowScope' | 'replacesDeclared'>>(
  mp: MetadataProtocol,
  seam: IndexSeam,
  owner: SchemaSyncIndexOwner,
  described: T,
): Promise<Omit<T, 'replacesDeclared'> & Pick<SchemaSyncIndexStep, 'replacesDeclared'>> {
  let form: Awaited<ReturnType<NonNullable<SchemaSyncIndexOwner['form']>>>;
  try {
    form = await owner.form?.(mp, seam);
  } catch {
    // The preflight asks the same and reports the failure as the step's detail.
    return described;
  }
  if (form === undefined) return described;
  if (form.index === described.index) return { ...described, ...form };
  const { replacesDeclared: _replaced, ...rest } = described;
  return { ...rest, ...form };
}

/** `unique (a, b, c) WHERE scope` — the index as the plan names it. */
function describeIndexShape(step: SchemaSyncIndexStep): string {
  return `unique (${step.keyParts.join(', ')})${step.rowScope ? ` WHERE ${step.rowScope}` : ''}`;
}

/**
 * The plan's section for {@link collectSchemaSyncIndexes}: a heading and one
 * line per index, or nothing when apply builds none. Placed after the held-back
 * work and before the drift, the order `os migrate apply` performs them in: its
 * flush runs the held-back DDL and then builds these, and the drift comes after.
 */
export function renderSchemaSyncIndexes(steps: readonly SchemaSyncIndexStep[]): string[] {
  if (steps.length === 0) return [];
  const lines = [`  ${chalk.bold('Runtime-owned indexes (built when you apply, after the work above)')}`];
  for (const step of steps) {
    const name = `${step.table}.${step.index}`;
    const shape = describeIndexShape(step);
    if (step.status === 'build') {
      const where = (step.replacesDeclared ? ', replacing the declared index of that name' : '')
        + (step.onCreatedTable ? ', on the table created above' : '')
        + (step.retires ? `; once it stands, the index ${step.retires} it supersedes is dropped` : '');
      lines.push(`    ${chalk.cyan('+')} ${chalk.cyan(name)} ${chalk.dim(`[${shape}${where}]`)}`);
    } else if (step.status === 'blocked') {
      lines.push(
        `    ${chalk.red('✗')} ${chalk.red(name)} ${chalk.dim(`[${shape}]`)} ` +
        `— refused when you apply: ${step.duplicateKeys ?? '?'} key value(s) are held by ${step.duplicateRows ?? '?'} row(s), ` +
        'more than one each. Apply changes none of those rows and performs the rest of the plan. ' +
        'List them with: os migrate duplicates',
      );
    } else if (step.status === 'unsupported') {
      lines.push(
        `    ${chalk.yellow('✗')} ${chalk.yellow(name)} ${chalk.dim(`[${shape}]`)} ` +
        `— not built, and no work for apply: ${step.detail ?? 'this server cannot build it'}. ` +
        'The declared index stays, which lets rows with an empty key column repeat',
      );
    } else {
      lines.push(
        `    ${chalk.yellow('?')} ${chalk.yellow(name)} ${chalk.dim(`[${shape}]`)} ` +
        `— whether it already stands could not be read${step.detail ? ` (${step.detail})` : ''}; ` +
        'an apply with other work to do builds it if it is missing',
      );
    }
  }
  lines.push('');
  return lines;
}
