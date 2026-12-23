// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext } from '@objectstack/core';
import { OBJECTQL_DRIVERS_READY_HOOK } from '@objectstack/objectql';
import {
  isDataMigrationFlagVerified,
  organizationOwnershipShapeGenerationOf,
  DATA_MIGRATION_FLAG_OBJECT,
  FORM_TYPE_SWITCH_MIGRATION_ID,
  ORGANIZATION_OWNERSHIP_MIGRATION_ID,
  ORGANIZATION_OWNERSHIP_SHAPE_GENERATION,
  type DataMigrationFlag,
} from '@objectstack/spec/system';
import { CODE_DATASOURCE_NAMES_SERVICE } from './code-datasource-names.js';
import { resolveRuntimeVersion } from './runtime-version.js';

/**
 * FormTypeSwitchBootGuardPlugin — the protocol-19 boot refusal (ADR-0159 D7;
 * ruling record 7303149461) and its birth half (ruling record 7308112533).
 *
 * On protocol 19 `view` holds lists only, and a form is a `form` item. A
 * database an earlier release left may still store forms in an old shape: a
 * view container's form, a `formViews` entry, a `viewKind: 'form'` item. The
 * act that moves them, `os migrate protocol --to 19 --apply`, is an
 * operator's: it previews, moves all or nothing, checks again, and only then
 * records the switch. It is never a boot step. So a served boot refuses to
 * start until the switch is recorded, and says which command to run.
 *
 * ## What is refused
 *
 * The guard reads the switch's `sys_migration` row
 * ({@link FORM_TYPE_SWITCH_MIGRATION_ID}) and decides on one question, the
 * spec's own (`isDataMigrationFlagVerified`): is it there and verified. It
 * never compares versions and never judges by a stored form: counting what is
 * left to move is the command's census, not a boot's.
 *
 * 1. A VERIFIED row boots: the command's record, or the birth marker below.
 * 2. No row, on a datastore this boot observed being CREATED FROM EMPTY: the
 *    guard writes the BIRTH MARKER (verified, `details.birth` =
 *    {@link FormTypeSwitchBirthMarker}) exactly once and boots. A store with
 *    no prior data holds no stored form, so no switch is owed. The observation
 *    is the stores' own schema-sync counts, the one that holds the ledger and
 *    the one that holds `sys_metadata` (the same store on every composition
 *    this repository builds), never the sum over every driver.
 * 3. No row on any other store, which is every database an earlier release
 *    created: refused until the command has run on it. A database with no
 *    stored form runs it once too: it finds nothing to move and records the
 *    switch, and the refusal says so.
 * 4. A row that is not verified, or one that could not be read, is refused.
 * 5. A composition that serves `sys_metadata` from a store and registers no
 *    ledger to read the switch from is refused: where the stored forms are
 *    and the record is not, there is nothing to boot on.
 *
 * - A read that fails is refused, never passed: "I could not check" is not
 *   "the switch is recorded".
 * - A birth marker that cannot be written refuses the boot: a store left
 *   without one would be taken, at its next boot, for a database an earlier
 *   release created.
 * - ⛔ No way round: no `OS_ALLOW_*` / `OS_SKIP_*` variable, no flag and no
 *   config key skips the check (ruling record 7303149461).
 *
 * ## When it judges: before the first write when it can, in `start()` always
 *
 * A refused boot must leave the database as it found it. So the guard asks
 * first at `objectql:drivers-ready`, inside the engine's `start()`, where the
 * drivers are connected and nothing has been schema-synced, reconciled,
 * hydrated or written ({@link formTypeSwitchRefusalBeforeWrites}). It reads
 * the ledger rows with a plain driver read and refuses there when they
 * already prove the refusal: the organization-ownership act is done (its row
 * verified at this release's shape generation, so that guard would pass and
 * this refusal is the one owed) and the switch row is absent or not verified.
 * It decides nothing there when the ledger cannot be read yet, or when the
 * driver's catalog says its table is not there (a store the schema sync is
 * about to create), when the older act is still owed, or when
 * the stack's `datasourceMapping` could still move the ledger to another
 * store (a declared datasource, or a second registered driver): those boots
 * are judged in `start()`, below, as before.
 *
 * In `start()` it is ordered after the engine (whose `start()` connects the
 * drivers and runs the schema sync the "created from empty" observation is
 * read off), the platform
 * objects (`sys_migration`) and the organization-ownership guard, so a
 * database that owes both acts is told the older one first. `AppPlugin`,
 * whose `start()` loads the inline seed, and `@objectstack/plugin-auth`'s
 * `AuthPlugin` and `IdentityObjectsPlugin`, whose `start()` writes identity
 * rows, name this guard in their `optionalDependencies`
 * ({@link FORM_TYPE_SWITCH_BOOT_GUARD_PLUGIN_NAME}). A `start()`
 * that throws stops the kernel before the next plugin starts; the kernel
 * hands the refusal on as the `cause` of its own start-failure error, so a
 * host that inspects the boot error asks {@link isFormTypeSwitchBootRefusal}
 * of each `cause` down the chain.
 *
 * ## Where it runs, and where it must not
 *
 * Composed by `os serve` (and so `os dev` and `os start`) only. ⛔ Never in
 * `createStandaloneStack`'s own list: every CLI data and schema boot shares
 * that builder, `os migrate protocol`'s own boot among them, and a guard there
 * would refuse the one command that clears it. That builder composes the birth
 * half alone ({@link FormTypeSwitchBirthMarkerPlugin}), which writes the
 * marker on a store it created from empty and never refuses.
 *
 * Unlike the organization-ownership guard this one is not limited to SQL
 * stores: a stored form is a `sys_metadata` row on whatever driver persists
 * it. A composition with no engine, or one where no store serves either
 * `sys_migration` or `sys_metadata`, has nothing to judge and the guard is
 * inert there.
 *
 * ## What it says, and decides nothing on
 *
 * A database that was switched can still hold a stored `view` body whose form
 * content nobody can read; every public link it names is closed (ADR-0159 D6
 * rule 7). The boot says so once at `error`, naming the row and `os migrate
 * stored-forms` ({@link reportUnreadableForms}). That line refuses nothing
 * and is no part of the judgment above.
 */

/**
 * The machine code a host discriminates this refusal by, across module
 * instances. Registered in `@objectstack/spec`'s error-code ledger under this
 * package; the refusal is thrown at boot, before any socket opens, so no
 * request ever carries it.
 */
export const FORM_TYPE_SWITCH_BOOT_REFUSAL_CODE = 'FORM_TYPE_SWITCH_REQUIRED' as const;

/**
 * The `name` every refusal carries: what a log line and a stack trace show.
 * Not exported: a host discriminates on the code above, never on this.
 */
const FORM_TYPE_SWITCH_BOOT_REFUSAL_NAME = 'FormTypeSwitchBootRefusal' as const;

/**
 * The guard's kernel plugin name: a plugin that writes rows in its `start()`
 * names it in `optionalDependencies`, so on a kernel that composes the guard it
 * starts only once the guard has judged the database (ADR-0116 ordering).
 * Each writer spells the name as a string literal (`check:init-service-contract`
 * reads `optionalDependencies` as literals only), and the guard's tests pin the
 * declaration against this constant.
 */
export const FORM_TYPE_SWITCH_BOOT_GUARD_PLUGIN_NAME = 'com.objectstack.form-type-switch-boot-guard' as const;

/** The birth-marker plugin's kernel name. */
export const FORM_TYPE_SWITCH_BIRTH_MARKER_PLUGIN_NAME = 'com.objectstack.form-type-switch-birth-marker' as const;

/** The protocol major whose switch this guard reads, and the one a birth marker names. */
export const FORM_TYPE_SWITCH_PROTOCOL_MAJOR = 19 as const;

/** The object whose rows hold every stored form: where an old shape would be. */
const METADATA_OBJECT = 'sys_metadata';

/**
 * What the guard writes into `details.birth` of the
 * {@link FORM_TYPE_SWITCH_MIGRATION_ID} row on a datastore created from empty.
 * Provenance only: the guard decides on the row being verified, never on
 * these fields.
 */
export interface FormTypeSwitchBirthMarker {
  /** The protocol major the store was born on. */
  protocol: number;
  /** The exact platform version that created the store (never compared). */
  platformVersion: string;
  /** When the boot observed the store created from empty (ISO 8601). */
  createdAt: string;
}

/** How the boot that runs the guard was started: what the refusal's command must match. */
export interface FormTypeSwitchBootGuardOptions {
  /** A development boot (`os dev` / `os serve --dev`): the named command carries `--dev`, as the command's own flag asks. */
  dev?: boolean;
  /** The tier preset this boot was given (`os serve --preset`): the named command carries it, so it composes the same stack. */
  preset?: string;
  /**
   * The file this production boot read its auth secret from because the
   * operator set none (`os start`'s `<home>/auth-secret`). The command
   * composes the deployment as this server does only with that secret, and the
   * operator's shell does not hold it, so on a boot that is not a development
   * boot the named commands export it from this file.
   */
  authSecretFile?: string;
  /**
   * The database this boot serves, when the command run bare in the
   * operator's shell would reach another one (`os start -d`, a `--home` home,
   * `os dev -d`). The named commands then carry `--database-url`, so run
   * verbatim they switch the database that was refused. A URL that carries a
   * credential is not printed: the commands read it from `OS_DATABASE_URL` and
   * stop if it is unset.
   */
  databaseUrl?: string;
  /** The driver `--database-driver` chose for this boot: set in front of the named commands as `OS_DATABASE_DRIVER`. */
  databaseDriver?: string;
  /**
   * Whether this boot's database auth token came from `--database-auth-token`.
   * The value never reaches the guard: the named commands read
   * `OS_DATABASE_AUTH_TOKEN` from the operator's shell and stop when it is
   * unset, so the token is never printed.
   */
  databaseAuthTokenFromFlag?: boolean;
}

/** What the guard read of the switch's `sys_migration` row, when that reading refuses the boot. */
export type FormTypeSwitchMarkerState = 'absent' | 'unverified' | 'unreadable' | 'no-ledger';

/**
 * Why a boot was refused: what the guard read of the marker
 * ({@link FormTypeSwitchMarkerState}), `birth-unwritten` when the store was
 * created from empty and its birth marker could not be written, or
 * `guard-replaced` when another plugin took the guard's name
 * ({@link assertFormTypeSwitchGuardNotReplaced}).
 */
export type FormTypeSwitchRefusalReason = FormTypeSwitchMarkerState | 'birth-unwritten' | 'guard-replaced';

export class FormTypeSwitchBootRefusal extends Error {
  readonly code = FORM_TYPE_SWITCH_BOOT_REFUSAL_CODE;
  override readonly name = FORM_TYPE_SWITCH_BOOT_REFUSAL_NAME;
  constructor(
    message: string,
    /** Why the boot was refused. */
    readonly reason: FormTypeSwitchRefusalReason,
  ) {
    super(message);
  }
}

/** Structural, not `instanceof`: a host may hold two module instances. */
export function isFormTypeSwitchBootRefusal(error: unknown): error is FormTypeSwitchBootRefusal {
  return !!error && typeof error === 'object' && (error as { code?: unknown }).code === FORM_TYPE_SWITCH_BOOT_REFUSAL_CODE;
}

/**
 * What a shell running a printed command without `OS_DATABASE_URL` says, and
 * stops at, when the boot's database URL carries a credential.
 */
export const FORM_TYPE_SWITCH_CREDENTIAL_URL_UNSET =
  'export OS_DATABASE_URL as the database URL this server was started with';

/** What a shell says, and stops at, when the boot's auth token came from a flag and the variable is unset. */
const AUTH_TOKEN_UNSET = 'export OS_DATABASE_AUTH_TOKEN as the database auth token this server was started with';

/**
 * A value as one POSIX shell word: bare when it holds only characters no shell
 * reads specially, otherwise double-quoted with the four characters a double
 * quote still interprets escaped.
 */
function shellWord(value: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return '"' + value.replace(/[\\"$\x60]/g, (c) => '\\' + c) + '"';
}

/**
 * Whether a database URL holds a secret: a password in its user-info, or a
 * query parameter whose name says token, password, secret or key. A value that
 * does not parse as a URL is treated as holding one: a refusal never guesses a
 * credential away.
 */
function carriesCredential(url: string): boolean {
  if (/^file:/i.test(url)) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.password !== '') return true;
  return [...parsed.searchParams.keys()].some((key) => /token|password|passwd|secret|key/i.test(key));
}

/**
 * The switch command the refusal names, spelled for the boot that refused, so
 * that run verbatim it composes the same deployment over the same database:
 * `--dev` and `--preset` as the boot had them, `--database-url` when the
 * command's own default would reach another database (by reference when the
 * URL carries a credential), and in front of it the variables the command
 * reads a driver, an auth token or a file-held auth secret from.
 */
function switchCommand(opts: FormTypeSwitchBootGuardOptions): string {
  let front = '';
  if (opts.databaseDriver) front += `OS_DATABASE_DRIVER=${shellWord(opts.databaseDriver)} `;
  if (opts.databaseAuthTokenFromFlag) front += `OS_DATABASE_AUTH_TOKEN="\${OS_DATABASE_AUTH_TOKEN:?${AUTH_TOKEN_UNSET}}" `;
  if (!opts.dev && opts.authSecretFile) front += `OS_AUTH_SECRET="$(cat ${shellWord(opts.authSecretFile)})" `;
  let flags = '';
  if (opts.dev) flags += ' --dev';
  if (opts.preset) flags += ` --preset ${shellWord(opts.preset)}`;
  if (opts.databaseUrl) {
    flags += carriesCredential(opts.databaseUrl)
      ? ` --database-url "\${OS_DATABASE_URL:?${FORM_TYPE_SWITCH_CREDENTIAL_URL_UNSET}}"`
      : ` --database-url ${shellWord(opts.databaseUrl)}`;
  }
  return `${front}os migrate protocol --to ${FORM_TYPE_SWITCH_PROTOCOL_MAJOR}${flags}`;
}

/** Why a named command reads a value from the shell instead of printing it. */
function referenceNotes(opts: FormTypeSwitchBootGuardOptions): string {
  let notes = '';
  if (!opts.dev && opts.authSecretFile) {
    notes += ` Both commands export the auth secret this server read from ${opts.authSecretFile}, so they compose the ` +
      'deployment as this server does.';
  }
  if (opts.databaseUrl && carriesCredential(opts.databaseUrl)) {
    notes += ' The database URL this server was started with carries a credential, so it is not printed: export it as ' +
      'OS_DATABASE_URL in the shell that runs both commands, which read it from there and stop if it is unset.';
  }
  if (opts.databaseAuthTokenFromFlag) {
    notes += ' The database auth token this server was started with (--database-auth-token) is not printed: export it ' +
      'as OS_DATABASE_AUTH_TOKEN in the shell that runs both commands, which read it from there and stop if it is unset.';
  }
  return notes;
}

/**
 * The refusal text: what was found, that the server refuses to start, and the
 * command, first as its preview and then as the run that switches.
 */
export function formTypeSwitchRefusalMessage(
  marker: FormTypeSwitchMarkerState,
  opts: FormTypeSwitchBootGuardOptions = {},
): string {
  const command = switchCommand(opts);
  const major = FORM_TYPE_SWITCH_PROTOCOL_MAJOR;
  const run =
    `Run '${command}' to see what the switch does with every stored form in an old shape, take a backup, then run ` +
    `'${command} --apply --yes', and start again.${referenceNotes(opts)}`;
  if (marker === 'absent') {
    return (
      `This database has not been switched to protocol ${major}: it carries no switch record (sys_migration ` +
      `'${FORM_TYPE_SWITCH_MIGRATION_ID}'), so an earlier release created it. On protocol ${major} a view holds lists ` +
      'only and a form is a form item, and the switch is what moves the forms this database stores in an old shape. ' +
      `The server refuses to start rather than serve it unswitched. ${run} A database that stores no form runs the ` +
      'command once too: it finds nothing to move and records the switch.'
    );
  }
  if (marker === 'unreadable') {
    return (
      `The protocol ${major} switch record (sys_migration '${FORM_TYPE_SWITCH_MIGRATION_ID}') of this database could ` +
      'not be read, and an unread answer is never taken for a switched database. The server refuses to start. Fix the ' +
      `read, or run the switch: ${run}`
    );
  }
  if (marker === 'no-ledger') {
    return (
      `This composition stores metadata (sys_metadata) and registers no ${DATA_MIGRATION_FLAG_OBJECT} ledger to read ` +
      `the protocol ${major} switch record from, so the server cannot tell whether this database was switched and ` +
      'refuses to start. Compose the platform objects plugin (@objectstack/platform-objects), which os serve mounts ' +
      `by default, then start again; on a database an earlier release created: ${run}`
    );
  }
  return (
    `The protocol ${major} switch has not finished on this database: its record (sys_migration ` +
    `'${FORM_TYPE_SWITCH_MIGRATION_ID}') is not verified. The server refuses to start rather than serve it ` +
    `unswitched. ${run}`
  );
}

interface GuardDriver {
  getSchemaSyncStats?: () => { created: number; existing: number } | undefined;
}

/** The driver read the early probe makes: one row by id, before the engine has installed any object. */
interface ProbeDriver {
  /** A SQL driver's own catalog read: the table's column names, `[]` when the table does not exist. */
  listPhysicalColumns?: (object: string) => Promise<string[]>;
  findOne?: (object: string, query: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
}

interface GuardEngine {
  getDriverForObject?: (object: string) => unknown;
  findOne?: (object: string, query: Record<string, unknown>) => Promise<unknown>;
  insert?: (object: string, data: Record<string, unknown>, options?: Record<string, unknown>) => Promise<unknown>;
  getObject?: (name: string) => unknown;
  wasDatastoreCreatedFromEmpty?: () => boolean;
  invalidateDataMigrationFlags?: () => void;
  getDefaultDriverName?: () => string | undefined;
  getDriverByName?: (name: string) => unknown;
}

/** What the guard read of the switch's `sys_migration` row. */
type MarkerReading =
  /** No store serves the ledger or `sys_metadata` on this composition: nothing to judge. */
  | { state: 'inert' }
  | { state: 'no-ledger' }
  | { state: 'absent' }
  | { state: 'unreadable' }
  | { state: 'unverified' }
  | { state: 'verified' };

/** The driver that serves `object` when the composition registers it, or `undefined`. */
function storeOf(engine: GuardEngine, object: string): GuardDriver | undefined {
  if (typeof engine.getDriverForObject !== 'function') return undefined;
  try {
    if (typeof engine.getObject === 'function' && !engine.getObject(object)) return undefined;
    return (engine.getDriverForObject(object) as GuardDriver | undefined) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * The switch's row. `inert` when no store serves the ledger and none serves
 * `sys_metadata` either (`os serve` with no database), or the engine offers no
 * read. `no-ledger` when a store serves `sys_metadata` and none serves the
 * ledger. `unreadable` only when a store serves the ledger and its read threw.
 */
async function readMarker(engine: GuardEngine): Promise<MarkerReading> {
  if (typeof engine.findOne !== 'function') return { state: 'inert' };
  if (!storeOf(engine, DATA_MIGRATION_FLAG_OBJECT)) {
    return storeOf(engine, METADATA_OBJECT) ? { state: 'no-ledger' } : { state: 'inert' };
  }
  try {
    const row = (await engine.findOne(DATA_MIGRATION_FLAG_OBJECT, {
      where: { id: FORM_TYPE_SWITCH_MIGRATION_ID },
      context: { isSystem: true },
    })) as DataMigrationFlag | null;
    if (!row) return { state: 'absent' };
    const flag = { ...row, blocking: Number((row as { blocking?: unknown }).blocking) } as DataMigrationFlag;
    return isDataMigrationFlagVerified(flag) ? { state: 'verified' } : { state: 'unverified' };
  } catch {
    return { state: 'unreadable' };
  }
}

/**
 * Did THIS boot observe the store being created from empty? Judged on the
 * store that holds the ledger and on the one that holds `sys_metadata` (one
 * driver wherever they share a datasource): each one's own schema-sync counts
 * (`getSchemaSyncStats`) must say every table it synced it created, and none
 * it found. A driver that cannot report answers through the engine's
 * all-driver reading, and "cannot say" is no.
 */
function storesCreatedFromEmpty(engine: GuardEngine): boolean {
  const stores = new Set<GuardDriver>();
  for (const object of [DATA_MIGRATION_FLAG_OBJECT, METADATA_OBJECT]) {
    const store = storeOf(engine, object);
    if (store) stores.add(store);
  }
  if (stores.size === 0) return false;
  for (const store of stores) {
    let stats: { created: number; existing: number } | undefined;
    try {
      stats = store.getSchemaSyncStats?.();
    } catch {
      return false;
    }
    if (stats) {
      if ((Number(stats.existing) || 0) !== 0 || !((Number(stats.created) || 0) > 0)) return false;
      continue;
    }
    try {
      if (engine.wasDatastoreCreatedFromEmpty?.() !== true) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Write the birth marker: the switch's row, verified, with `details.birth`
 * naming the protocol major the store was created on. Only where no row exists.
 */
async function writeBirthMarker(engine: GuardEngine, now: Date): Promise<FormTypeSwitchBirthMarker> {
  if (typeof engine.insert !== 'function') throw new Error('the engine offers no insert');
  const at = now.toISOString();
  const birth: FormTypeSwitchBirthMarker = {
    protocol: FORM_TYPE_SWITCH_PROTOCOL_MAJOR,
    platformVersion: resolveRuntimeVersion(),
    createdAt: at,
  };
  await engine.insert(
    DATA_MIGRATION_FLAG_OBJECT,
    {
      id: FORM_TYPE_SWITCH_MIGRATION_ID,
      last_run_at: at,
      verified_at: at,
      applied_at: null,
      blocking: 0,
      advisory: 0,
      details: JSON.stringify({ birth }),
      created_at: at,
      updated_at: at,
    },
    { context: { isSystem: true } },
  );
  engine.invalidateDataMigrationFlags?.();
  return birth;
}

function birthLine(birth: FormTypeSwitchBirthMarker): string {
  return (
    `[form-type-switch] a datastore created from empty: birth marker written (protocol ${birth.protocol}, ` +
    `platform ${birth.platformVersion}).`
  );
}

/**
 * Write the birth marker when, and only when, this boot created the store
 * from empty and no switch row is there. The marker written, or `null` when
 * none was owed. Throws when the write fails.
 */
export async function recordFormTypeSwitchBirth(
  engine: GuardEngine,
  logger?: { info?: (msg: string) => void },
  now: () => Date = () => new Date(),
): Promise<FormTypeSwitchBirthMarker | null> {
  if (!storesCreatedFromEmpty(engine)) return null;
  if ((await readMarker(engine)).state !== 'absent') return null;
  const birth = await writeBirthMarker(engine, now());
  logger?.info?.(birthLine(birth));
  return birth;
}

/**
 * The check itself, for the plugin and for a host that composes its own boot:
 * resolves when the database may be served (writing the birth marker on a
 * store created from empty), throws {@link FormTypeSwitchBootRefusal} when it
 * may not.
 */
export async function assertFormTypeSwitched(
  engine: GuardEngine,
  logger?: { info?: (msg: string) => void },
  opts: FormTypeSwitchBootGuardOptions & { now?: () => Date } = {},
): Promise<void> {
  const marker = await readMarker(engine);
  if (marker.state === 'inert' || marker.state === 'verified') return;
  if (marker.state === 'absent' && storesCreatedFromEmpty(engine)) {
    let birth: FormTypeSwitchBirthMarker;
    try {
      birth = await writeBirthMarker(engine, (opts.now ?? (() => new Date()))());
    } catch (error) {
      throw new FormTypeSwitchBootRefusal(
        `The server refuses to start: this datastore was created from empty, and its protocol ` +
          `${FORM_TYPE_SWITCH_PROTOCOL_MAJOR} birth marker (sys_migration '${FORM_TYPE_SWITCH_MIGRATION_ID}') could ` +
          `not be written (${error instanceof Error ? error.message : String(error)}). Without it the next boot would ` +
          `take this store for a database an earlier release created. Fix the write and start again, or run ` +
          `'${switchCommand(opts)} --apply --yes'.`,
        'birth-unwritten',
      );
    }
    logger?.info?.(birthLine(birth));
    return;
  }
  throw new FormTypeSwitchBootRefusal(formTypeSwitchRefusalMessage(marker.state, opts), marker.state);
}

/** A `sys_migration` row as a plain read returns it: `null` / `undefined` when there is none. */
export type FormTypeSwitchLedgerRow = Record<string, unknown> | null | undefined;

/**
 * The refusal the ledger already proves before this boot writes anything, or
 * `undefined` when its rows decide nothing yet. `read` returns the
 * `sys_migration` row of one id; a read that throws decides nothing (a store
 * the schema sync is about to create has no ledger table yet).
 *
 * It refuses only where the guard in `start()` is certain to refuse with the
 * same reason: the organization-ownership row is verified at this release's
 * shape generation (that guard passes, so this act is the one owed and a
 * database owing both still hears of the older one first), and the switch
 * row is absent or not verified. A verified switch row, or an ownership row
 * that does not pass, returns `undefined` and leaves the judgment to
 * `start()`. Pure: it writes nothing and never asks how the rows were read,
 * so `os serve` asks it of the raw SQLite file before the kernel boots too.
 */
export async function formTypeSwitchRefusalBeforeWrites(
  read: (id: string) => Promise<FormTypeSwitchLedgerRow> | FormTypeSwitchLedgerRow,
  opts: FormTypeSwitchBootGuardOptions = {},
): Promise<FormTypeSwitchBootRefusal | undefined> {
  let ownership: FormTypeSwitchLedgerRow;
  let row: FormTypeSwitchLedgerRow;
  try {
    ownership = await read(ORGANIZATION_OWNERSHIP_MIGRATION_ID);
    row = await read(FORM_TYPE_SWITCH_MIGRATION_ID);
  } catch {
    return undefined;
  }
  if (!ownership || !isDataMigrationFlagVerified(asFlag(ownership))) return undefined;
  if (organizationOwnershipShapeGenerationOf(ownership.details) < ORGANIZATION_OWNERSHIP_SHAPE_GENERATION) return undefined;
  if (!row) return new FormTypeSwitchBootRefusal(formTypeSwitchRefusalMessage('absent', opts), 'absent');
  if (isDataMigrationFlagVerified(asFlag(row))) return undefined;
  return new FormTypeSwitchBootRefusal(formTypeSwitchRefusalMessage('unverified', opts), 'unverified');
}

/** A raw row as the spec's flag: `blocking` arrives as a number, a string or a bigint depending on the driver. */
function asFlag(row: Record<string, unknown>): DataMigrationFlag {
  return { ...row, blocking: Number(row.blocking) } as DataMigrationFlag;
}

/** The slice of a plugin context the early probe reads: the service registry, never a write. */
interface ProbeContext {
  getService?: (name: string) => unknown;
  getServices?: () => Map<string, unknown>;
}

/**
 * Can the ledger still move to another store during this boot? The stack's
 * `datasourceMapping` is installed by `AppPlugin` on the same
 * `objectql:drivers-ready` moment, after this guard's handler, and a rule can
 * route `sys_migration` to a declared datasource (connected only then) or to
 * another registered driver. So the store is final only when every declared
 * datasource is `default` and the ledger is on the default driver (the one
 * `os serve` declares itself), and every registered `driver.*` service is the
 * ledger's own store. "Cannot say" is not final.
 */
function ledgerStoreIsFinal(ctx: ProbeContext, engine: GuardEngine, ledger: GuardDriver): boolean {
  let onDefault = false;
  try {
    const name = engine.getDefaultDriverName?.();
    onDefault = typeof name === 'string' && engine.getDriverByName?.(name) === ledger;
  } catch {
    onDefault = false;
  }
  let declared: unknown;
  try {
    declared = ctx.getService?.(CODE_DATASOURCE_NAMES_SERVICE);
  } catch {
    declared = undefined; // no producer declared a datasource
  }
  if (declared !== undefined) {
    try {
      const names = (declared as { list?: () => string[] }).list?.();
      if (!Array.isArray(names) || names.some((name) => !(name === 'default' && onDefault))) return false;
    } catch {
      return false;
    }
  }
  let services: Map<string, unknown> | undefined;
  try {
    services = ctx.getServices?.();
  } catch {
    return false;
  }
  if (!(services instanceof Map)) return false;
  for (const [name, service] of services) {
    if (name.startsWith('driver.') && service !== ledger) return false;
  }
  return true;
}

/**
 * Does the store's own catalog say the ledger table is not there? On a database
 * the schema sync is about to create it is not, and reading it anyway makes a
 * SQL driver report a refused read on a boot that is healthy. Only a catalog
 * that answered with no column says so: a driver without the catalog read, or
 * one whose catalog read failed, answers `false`, and the ledger is read as
 * before, so a read that fails on a table that is there is still reported.
 */
async function ledgerTableIsAbsent(ledger: ProbeDriver): Promise<boolean> {
  if (typeof ledger.listPhysicalColumns !== 'function') return false;
  try {
    const columns = await ledger.listPhysicalColumns(DATA_MIGRATION_FLAG_OBJECT);
    return Array.isArray(columns) && columns.length === 0;
  } catch {
    return false;
  }
}

/**
 * [ADR-0159 D7] The early half of the guard, run at `objectql:drivers-ready`:
 * throws {@link FormTypeSwitchBootRefusal} when the ledger already proves the
 * refusal, before the schema sync or any other boot step writes to the
 * database. Reads the rows straight from the store's driver: nothing is
 * synced yet, so no engine pipeline is asked to read an object it has not
 * installed. Decides nothing, and returns, on any composition it cannot be
 * sure of; `start()` judges those.
 */
async function refuseBeforeWrites(ctx: ProbeContext, engine: GuardEngine, opts: FormTypeSwitchBootGuardOptions): Promise<void> {
  const ledger = storeOf(engine, DATA_MIGRATION_FLAG_OBJECT) as (GuardDriver & ProbeDriver) | undefined;
  if (!ledger || typeof ledger.findOne !== 'function') return;
  if (storeOf(engine, METADATA_OBJECT) !== ledger) return;
  if (!ledgerStoreIsFinal(ctx, engine, ledger)) return;
  if (await ledgerTableIsAbsent(ledger)) return;
  const refusal = await formTypeSwitchRefusalBeforeWrites(
    (id) => ledger.findOne!(DATA_MIGRATION_FLAG_OBJECT, { where: { id } }),
    opts,
  );
  if (refusal) throw refusal;
}

/** The protocol's reader of the stored bodies rule 7 closes; it prints its own line, once per row and process. */
interface UnreadableFormReader {
  getUnreadableFormBodies?: () => Promise<unknown>;
}

/**
 * [ADR-0159 D6 rule 7] Have the boot say which stored `view` bodies carry form
 * content that cannot be read. The words, the `error` level and "once per
 * process" are the protocol reader's own, the one the public form doors ask on
 * each request, so a later request repeats nothing. A composition with no
 * `protocol` service, or one whose protocol does not offer the reader, says
 * nothing. Never throws: a report must not fail the boot it reports on, so a
 * read that fails is one warning. A metadata table that does not exist yet
 * holds no row, and the reader answers that itself, quietly.
 */
async function reportUnreadableForms(ctx: PluginContext): Promise<void> {
  let protocol: UnreadableFormReader | undefined;
  try {
    protocol = ctx.getService('protocol') as UnreadableFormReader | undefined;
  } catch {
    return; // no protocol service: no stored form is served here
  }
  if (typeof protocol?.getUnreadableFormBodies !== 'function') return;
  try {
    await protocol.getUnreadableFormBodies();
  } catch (error) {
    ctx.logger.warn(
      '[form-type-switch] the stored forms could not be read at start-up, so a stored form that cannot be served, if ' +
        `there is one, was not reported (${error instanceof Error ? error.message : String(error)}). Run ` +
        "'os migrate stored-forms' to list them.",
    );
  }
}

/**
 * Refuse a composition in which another plugin carries the guard's name.
 *
 * Duplicate registration by name is last-one-wins on the kernel, by declared
 * contract: a plugin mounted after the guard under its name replaces it, the
 * guard never starts, and the boot goes unjudged. That would be a config key
 * that boots an unswitched database anyway, which the ruling excludes (record
 * 7303149461), so the host that composes the guard hands the plugins it
 * mounted from the stack here before any of them initializes. Throws
 * {@link FormTypeSwitchBootRefusal} (`guard-replaced`).
 */
export function assertFormTypeSwitchGuardNotReplaced(guard: unknown, composed: Iterable<unknown>): void {
  for (const plugin of composed) {
    if (plugin === guard) continue;
    if ((plugin as { name?: unknown } | null | undefined)?.name !== FORM_TYPE_SWITCH_BOOT_GUARD_PLUGIN_NAME) continue;
    throw new FormTypeSwitchBootRefusal(
      `Refusing to boot: a plugin of this stack is named '${FORM_TYPE_SWITCH_BOOT_GUARD_PLUGIN_NAME}', the name of the ` +
        `server's own protocol ${FORM_TYPE_SWITCH_PROTOCOL_MAJOR} boot guard, and a later registration under one name ` +
        'replaces the earlier one. The guard is not replaceable: remove that plugin from the stack, or give it a ' +
        'name of its own.',
      'guard-replaced',
    );
  }
}

export class FormTypeSwitchBootGuardPlugin implements Plugin {
  readonly name = FORM_TYPE_SWITCH_BOOT_GUARD_PLUGIN_NAME;
  readonly type = 'standard';
  readonly version = '1.0.0';
  readonly dependencies: string[] = [];
  /**
   * Started after the engine (its `start()` connects the drivers and runs the
   * schema sync), after the platform objects, which register `sys_migration`,
   * and after the organization-ownership guard: a database that owes both acts
   * hears of the older one first, and a store created from empty has that
   * guard's birth marker before this one's. Order-if-present: the guard still
   * loads (inert) on a kernel with no engine.
   */
  readonly optionalDependencies: string[] = [
    'com.objectstack.engine.objectql',
    'com.objectstack.platform-objects',
    'com.objectstack.organization-ownership-boot-guard',
  ];

  /**
   * {@link formTypeSwitchRefusalBeforeWrites}, reachable through the class a
   * host already imports: `os serve` asks it of the raw SQLite primary before
   * its pre-kernel telemetry merge writes there.
   */
  static readonly refusalBeforeWrites = formTypeSwitchRefusalBeforeWrites;

  constructor(private readonly options: FormTypeSwitchBootGuardOptions = {}) {}

  /**
   * [ADR-0159 D7] Subscribes the early half ({@link refuseBeforeWrites}) to
   * the engine's `objectql:drivers-ready`, the moment before its first schema
   * sync. A handler's throw propagates out of the engine's `start()` and
   * fails the boot with the refusal down the `cause` chain, as `start()`'s
   * own does. A context with no hook bus leaves the judgment to `start()`.
   *
   * [ADR-0159 D6 rule 7] And {@link reportUnreadableForms} to
   * `kernel:bootstrapped`: the line names the way out by whether the row's
   * package accepts saves, and packages still register until every
   * `kernel:ready` handler has settled (an installed package's rehydrate is
   * one). The server opens its port only after it, at `kernel:listening`.
   */
  async init(ctx: PluginContext): Promise<void> {
    if (typeof (ctx as { hook?: unknown }).hook !== 'function') return;
    ctx.hook(OBJECTQL_DRIVERS_READY_HOOK, async (engine: unknown) => {
      if (!engine || typeof (engine as GuardEngine).getDriverForObject !== 'function') return;
      await refuseBeforeWrites(ctx as unknown as ProbeContext, engine as GuardEngine, this.options);
    });
    ctx.hook('kernel:bootstrapped', () => reportUnreadableForms(ctx));
  }

  /** [ADR-0159 D7] Judges here, not at `kernel:ready`: a `start()` that throws stops the boot before the next plugin starts. */
  async start(ctx: PluginContext): Promise<void> {
    let engine: GuardEngine | undefined;
    try {
      engine = (ctx as any).getService?.('objectql');
    } catch {
      return; // no engine: no database to judge
    }
    if (!engine || typeof engine.getDriverForObject !== 'function') return;
    await assertFormTypeSwitched(engine, (ctx as any)?.logger, this.options);
  }
}

/**
 * [Ruling record 7308112533] The birth half alone, for a boot that composes no
 * guard: every CLI data and schema boot (`createStandaloneStack`), which can
 * be the boot that creates a fresh install's store (`os migrate apply`,
 * `os seed` before the first `os serve`). It writes the birth marker under
 * exactly the guard's conditions and never refuses: judging the database stays
 * the served boot's. Without it, the first `os serve` of an install whose
 * store a CLI boot created would find no marker on a store it did not create,
 * and refuse a fresh install.
 *
 * A boot that holds its DDL back (`deferSchemaDdl`) or skips schema sync
 * reports nothing created, so the plugin writes nothing there: the switch
 * command's own boots never trip it. A deferred boot that then creates the
 * tables calls {@link recordFormTypeSwitchBirth} itself once they exist (the
 * CLI's `flushSchemaDdl`), judged on the same counts.
 */
export class FormTypeSwitchBirthMarkerPlugin implements Plugin {
  readonly name = FORM_TYPE_SWITCH_BIRTH_MARKER_PLUGIN_NAME;
  readonly type = 'standard';
  readonly version = '1.0.0';
  readonly dependencies: string[] = [];
  /** As the guard: after the engine's schema sync and the ledger's registration. */
  readonly optionalDependencies: string[] = ['com.objectstack.engine.objectql', 'com.objectstack.platform-objects'];

  async init(_ctx: PluginContext): Promise<void> {}

  async start(ctx: PluginContext): Promise<void> {
    let engine: GuardEngine | undefined;
    try {
      engine = (ctx as any).getService?.('objectql');
    } catch {
      return;
    }
    if (!engine || typeof engine.getDriverForObject !== 'function') return;
    const logger = (ctx as any)?.logger as { info?: (msg: string) => void; error?: (msg: string) => void } | undefined;
    try {
      await recordFormTypeSwitchBirth(engine, logger);
    } catch (error) {
      // Durability: the store keeps looking healthy, and its first served boot
      // will refuse it as one an earlier release created.
      logger?.error?.(
        `[form-type-switch] this store was created from empty and its birth marker (sys_migration ` +
          `'${FORM_TYPE_SWITCH_MIGRATION_ID}') could not be written ` +
          `(${error instanceof Error ? error.message : String(error)}): the first 'os serve' will refuse it as a ` +
          `database an earlier release created. Fix the write and run this command again, or run 'os migrate ` +
          `protocol --to ${FORM_TYPE_SWITCH_PROTOCOL_MAJOR} --apply --yes' on it.`,
      );
    }
  }
}
