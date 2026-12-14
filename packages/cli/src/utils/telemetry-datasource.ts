// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { StandaloneStackConfig } from '@objectstack/runtime';

/**
 * ADR-0057 §3.6 — whether the dedicated telemetry datasource exists, and where.
 *
 * When a datasource named `telemetry` is registered, the engine routes every
 * `telemetry`/`event`/`audit`-classed object to it. Whether the CLI provisions
 * that second SQLite file is ONE rule for every boot — `os dev`, `os serve`,
 * `os start` and the one-shot commands that mirror them:
 *
 *   - `OS_TELEMETRY_DB` unset        → never: the lifecycle-classed objects
 *     (audit, activity, notifications, …) live in the primary database
 *   - `OS_TELEMETRY_DB=<path>`       → always, at that path
 *   - `OS_TELEMETRY_DB=0|false|off`  → never (explicit opt-out)
 *
 * No mode has a default sibling. A development boot used to default one ON
 * (`<primary>.telemetry.<ext>`) while serve/start kept those objects in the
 * primary, so a project moved from `os dev` to `os start` on one database file
 * stopped reading the audit, activity and notification rows dev had written
 * (ADR-0057 §3.6 amendment). A second file is a deployment-topology choice an
 * operator makes, in every mode. The file the old default left behind is named
 * by {@link legacyTelemetrySiblingPath} and merged back once by
 * `utils/telemetry-merge-back.ts`.
 */
export function resolveTelemetryDbPath(opts: {
  env: Record<string, string | undefined>;
}): string | undefined {
  const raw = opts.env.OS_TELEMETRY_DB?.trim();
  if (!raw) return undefined;
  const lowered = raw.toLowerCase();
  if (lowered === '0' || lowered === 'false' || lowered === 'off') return undefined;
  return raw.replace(/^file:/i, '').replace(/^sqlite:/i, '');
}

/**
 * The file a development boot used to keep lifecycle-classed objects in by
 * default: `<primary>.telemetry.<ext>`, same directory (`dev.db` →
 * `dev.telemetry.db`). No boot creates or opens it any more; this is the ONE
 * spelling of the name for what still has to find the file: the boot's one-shot
 * merge back into the primary, `os db clean`, and the development ownership
 * upgrade's backup copy. `undefined` when the primary is not an on-disk file.
 */
export function legacyTelemetrySiblingPath(primaryPath: string): string | undefined {
  const primary = primaryPath.trim();
  if (!primary || primary === ':memory:' || primary.startsWith(':')) return undefined;
  if (/\.(db|sqlite3|sqlite)$/i.test(primary)) {
    return primary.replace(/\.(db|sqlite3|sqlite)$/i, '.telemetry.$1');
  }
  return `${primary}.telemetry.db`;
}

/**
 * The name the sibling's driver is registered under — `driver.telemetry` — and
 * the datasource lifecycle-classed objects route to when it exists (ObjectQL's
 * `LIFECYCLE_DATASOURCE`). One spelling for the provision that names the
 * driver and the one-shot boot that finds it again.
 */
export const TELEMETRY_DATASOURCE = 'telemetry';

/** What {@link provisionTelemetryDatasource} needs from the boot that calls it. */
export interface ProvisionTelemetryDatasourceOptions {
  /**
   * The primary datasource's on-disk SQLite path, or `undefined` when the
   * primary is not a file-backed native SQLite database (another engine,
   * `:memory:`) — then nothing is provisioned, whatever `OS_TELEMETRY_DB` says.
   */
  primaryPath: string | undefined;
  env: Record<string, string | undefined>;
  /**
   * The SERVING boot's dev declaration — the same value its primary datasource
   * was built under. It decides how the sibling is OPENED (the dev self-heal),
   * never whether it exists ({@link resolveTelemetryDbPath} reads the
   * environment alone), so a one-shot boot passes the reading of the serving
   * boot it mirrors (`isDevelopmentBoot`), never a value of its own.
   */
  dev: boolean;
  /** Register a plugin with the booting kernel (`kernel.use`). */
  use: (plugin: unknown) => unknown;
  /** Where the sqlite step-down's own warnings go. */
  warn: (message: string) => void;
  /**
   * [#22579] Set by a ONE-SHOT command boot (`bootSchemaStack`), which provisions
   * the sibling exactly when the serving boot would, and opens it the way it
   * opens its primary:
   *
   *  - never under the dev self-heal, whatever {@link dev} says — a one-shot boot
   *    applies only what its operator confirmed (`devAutoMigrateConfig`'s own
   *    rule, #21733);
   *  - with `readOnlyProbe`, an absent sibling file opens as an empty in-memory
   *    database instead of being created (#6743) — a dry run brings no telemetry
   *    file into existence, as it brings no primary one.
   *
   * Omitted by the serving boots: the dev self-heal on a dev boot, and SQLite's
   * own create-if-absent.
   */
  oneShot?: { readonly readOnlyProbe: boolean };
}

/**
 * Provision the dedicated `telemetry` datasource next to a file-backed SQLite
 * primary (ADR-0057 §3.6) — the ONE provision every serving boot runs.
 *
 * Returns the telemetry file it registered, or `undefined` when none was:
 * {@link resolveTelemetryDbPath} declined (no `OS_TELEMETRY_DB`, or
 * `OS_TELEMETRY_DB=0`), the primary is not an on-disk file, the sqlite
 * step-down could only offer an in-memory engine, or the provision failed.
 * Best-effort by design: a failed telemetry provision must never block boot —
 * the lifecycle-classed objects simply stay on the primary datasource.
 *
 * Two serving boots call it (#21733): the config-load fallback
 * (`resolveStorageDefinition`'s `sqliteFilePath`) and the standalone stack every
 * plain `os dev` / `os serve` / `os start` composes (its resolved `default`
 * database). It used to live inline in the first of them, so the second never
 * provisioned the sibling the first did.
 *
 * And the one-shot boot `os migrate` runs (`bootSchemaStack`, #22579), keyed on
 * its standalone primary ({@link standaloneTelemetryPrimary}) and opened under
 * {@link ProvisionTelemetryDatasourceOptions.oneShot}. Without it, `os migrate
 * plan` / `apply` planned every lifecycle-classed object against the primary
 * and created it there — an orphan table beside the one the served boot uses.
 *
 * The telemetry driver stays a pre-built `DriverPlugin` — the documented escape
 * hatch for named auxiliary drivers (ADR-0062): the engine keys datasources by
 * driver name, so naming the driver `telemetry` is the WHOLE wiring —
 * `DriverPlugin.init` registers `driver.telemetry`, ObjectQL's discovery loop
 * adopts it, and lifecycle-classed objects route to it. Its dev self-heal is
 * the shared decision (`devAutoMigrateConfig`), the same one the primary reads.
 */
export async function provisionTelemetryDatasource(
  opts: ProvisionTelemetryDatasourceOptions,
): Promise<string | undefined> {
  if (!opts.primaryPath) return undefined;
  const telemetryPath = resolveTelemetryDbPath({ env: opts.env });
  if (!telemetryPath) return undefined;
  try {
    const { resolveSqliteDriver } = await import('@objectstack/service-datasource');
    const { DriverPlugin, devAutoMigrateConfig } = await import('@objectstack/runtime');
    const telemetry = await resolveSqliteDriver({
      filename: telemetryPath,
      dev: opts.dev,
      // A one-shot boot is never a self-healing one (`devAutoMigrateConfig`'s
      // own `dev` contract), so it asks the one decision with `false`.
      ...devAutoMigrateConfig('sqlite', opts.oneShot ? false : opts.dev),
      ...(opts.oneShot?.readOnlyProbe ? { sqliteAbsentFile: 'empty-in-memory' as const } : {}),
      warn: opts.warn,
    });
    // The ABI-broken step-down case: separating one in-memory store into
    // another has no reclamation value, and would lose telemetry on restart.
    if (telemetry.engine === 'memory') return undefined;
    Object.defineProperty(telemetry.driver, 'name', { value: TELEMETRY_DATASOURCE });
    await opts.use(new DriverPlugin(telemetry.driver));
    return telemetryPath;
  } catch {
    return undefined;
  }
}

/**
 * The file-backed native SQLite database a standalone stack built from `input`
 * declares as its `default` datasource — the primary its `telemetry` sibling is
 * keyed on — or `undefined` for every other kind and for `:memory:`.
 *
 * Read through the runtime's own pre-boot resolution (`resolveStandaloneDatabase`,
 * the answer `createStandaloneStack` builds its definition from), so the sibling
 * can never sit next to a different file than the one the boot opens. Only the
 * native `sqlite` kind counts — the same kind the config-load fallback hands a
 * `sqliteFilePath` (`resolveStorageDefinition`): a `sqlite-wasm` primary gets no
 * sibling on either path.
 */
export async function standaloneTelemetryPrimary(input: StandaloneStackConfig): Promise<string | undefined> {
  const { resolveStandaloneDatabase } = await import('@objectstack/runtime');
  const db = resolveStandaloneDatabase(input);
  return db.driver === 'sqlite' && db.sqliteFile ? db.sqliteFile : undefined;
}
