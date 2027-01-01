// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `objectstack package export` — take a running deployment's whole ontology
 * out as installable packages (#28914).
 *
 *   os package export [--out DIR]
 *
 * One read, `GET /api/v1/packages/export` (`client.packages.exportAll()`,
 * `PackageExportBundleSchema`): every installed package the deployment's own
 * code does not register — the marketplace and authored packages, each base's
 * `.custom` pair among them — each exactly as `GET /packages/:id/export`
 * answers it, dependencies first. This command writes them as they came, one
 * directory per package, numbered in that order:
 *
 *   DIR/01-com.acme.crm/objectstack.json
 *   DIR/02-com.acme.crm.custom/objectstack.json
 *
 * Each file is the package's export, written as it came. The closing lines
 * print `os package install DIR/NN-ID/objectstack.json` for each package an
 * open runtime installs as it is, in the numbered order: the order is the
 * read's, and this command never re-sorts it.
 *
 * A package carrying access adjustments of an installed app that an install
 * does not take as they are (`pairCarriedAccessAdjustments`,
 * `@objectstack/cloud-connection`, the answer the install door's own refusals
 * read) gets no install line. Its file still records them; the closing lines
 * name the package and each such key with the permission sets, positions or
 * objects it adjusts: a non-empty `permissionExtensions` or
 * `positionExtensions` is always refused (ADR-0168 D3.3 / D3.2), and an
 * `objectExtensions` row carrying a `sharingModel` is refused unless the
 * target environment already holds the same value (ADR-0168 D3.1). Those keys
 * are removed from the file before it is installed, and the adjustments are
 * made again in Setup in the target environment.
 *
 * Loud, never partial: the read is whole or absent (a package whose export
 * cannot be assembled fails it, and the runtime's refusal names that package),
 * and this command prints that refusal with its status and code and writes
 * nothing. It refuses an `--out` directory that already holds files, so an
 * export is never mixed into an older one.
 *
 * What a package holds and its file does not carry is named in the closing
 * lines, per package, with the reason: the read's `leftOut` (a datasource, say,
 * which holds the connection details of the exported environment, or the
 * package's functions, which are code; an item the file holds only in part,
 * because the exporting account is served only part of it) and its
 * `withheldMaps` (a connector's header and environment-variable maps). A last
 * line says what is not part of a package at all: business records, users and
 * position assignments.
 *
 * A package's directory is one path segment directly inside `--out`: every
 * entry's directory is placed and checked (`exportedPackagePath`) for the whole
 * read before anything is written, and an entry whose id is not one such
 * segment is refused and nothing is written. The id's grammar is not judged
 * here: the install doors judge it.
 *
 * No credential value travels: the runtime withholds credential positions on
 * this read as on every served metadata read, and a connector's
 * `credentialRef` stays the reference it is.
 */

import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';
import { Command, Flags } from '@oclif/core';
import { printHeader, printKV, printSuccess, printWarning, printError, printInfo, printStep, isExitSignal } from '../../utils/format.js';
import { createApiClient, requireAuth } from '../../utils/api-client.js';
import type { PairCarriedAccessAdjustment } from '@objectstack/cloud-connection';
import type { PackageExportManifest } from '@objectstack/spec/api';

/** The file each package directory holds: the name `os package install` is shown first in its examples. */
export const EXPORTED_PACKAGE_FILE = 'objectstack.json';

/** `NN-ID`: the package's place in the read's order, zero-padded so a listing sorts in install order. */
export function exportedPackageDirectory(index: number, total: number, id: string): string {
  const width = Math.max(2, String(total).length);
  return `${String(index + 1).padStart(width, '0')}-${id}`;
}

/**
 * Where a package is written: `outDir` resolved, joined with its `NN-ID`
 * directory. Throws when the id is not one path segment — it contains `/`, a
 * backslash or NUL, or is `.` or `..` as a whole — or when the resolved
 * directory is not a direct child of the resolved `outDir` whose name is
 * exactly `NN-ID`.
 */
export function exportedPackagePath(outDir: string, index: number, total: number, id: string): string {
  const name = exportedPackageDirectory(index, total, id);
  const root = resolvePath(outDir);
  const dir = resolvePath(root, name);
  if (
    /[\\/\u0000]/.test(id)
    || id === '.'
    || id === '..'
    || dirname(dir) !== root
    || basename(dir) !== name
  ) {
    throw new Error(
      `Entry ${index + 1} of the export does not name one directory inside ${root}. Nothing was written.`,
    );
  }
  return dir;
}

const ADJUSTED_WHAT: Record<PairCarriedAccessAdjustment['kind'], string> = {
  permission_set: "adjustments of the app's permission sets",
  position: "adjustments of the app's positions",
  default_visibility: 'the default visibility (`sharingModel`) of objects',
};

const SETUP_PAGE: Record<PairCarriedAccessAdjustment['kind'], string> = {
  permission_set: 'Setup → Permission sets',
  position: 'Setup → Positions',
  default_visibility: "Setup → Access overview (each object's default visibility)",
};

/**
 * The closing warning for a written package carrying access adjustments an
 * install does not take as they are: the file, each key with what it adjusts,
 * that installing the file as it is is refused, what to remove first, and the
 * Setup pages that make the same adjustments in the target environment.
 */
export function carriedAdjustmentsWarning(file: string, adjustments: readonly PairCarriedAccessAdjustment[]): string {
  const keys = adjustments.map((a) => {
    const names = a.names.map((n) => (n === undefined ? '?' : `'${n}'`)).join(', ');
    const when = a.refusal === 'always'
      ? 'refused by every install'
      : 'refused unless the target environment already holds the same value';
    return `\`${a.key}\`: ${ADJUSTED_WHAT[a.kind]} ${names} (${when})`;
  });
  const remove = adjustments.map((a) => (a.refusal === 'always'
    ? `\`${a.key}\``
    : `\`sharingModel\` from each \`${a.key}\` row named`));
  const pages = [...new Set(adjustments.map((a) => SETUP_PAGE[a.kind]))];
  const refused = adjustments.some((a) => a.refusal === 'always')
    ? 'Installing this file as it is is refused.'
    : 'Installing this file as it is is refused wherever the target environment holds another value.';
  return `${file} carries access adjustments an install does not take as they are: ${keys.join('; ')}. `
    + `${refused} Remove ${remove.join(' and ')} from it before installing it, `
    + `then make the same adjustments in the target environment in ${pages.join(', ')}.`;
}

type LeftOut = NonNullable<PackageExportManifest['leftOut']>[number];
type WithheldMap = NonNullable<PackageExportManifest['withheldMaps']>[number];

/** Why a package's items were left out, and what to do about it. */
const LEFT_OUT_WHY: Record<LeftOut['reason'], string> = {
  connection_details: 'connection details stay in this environment. Set it up again in the target environment.',
  database_snapshot: 'a copy of what a connected database holds. Read the database again in the target environment.',
  customization_package: 'an install of a customization package does not accept this type. Make the change again in the target environment.',
  no_language: 'no language is set. Set one, then export again.',
  code: "code cannot travel in this file. It is in the package's own build: install that build to have it.",
  deployment_settings: 'a setting of the server, not of the package. Set it on the target server.',
  not_readable: 'your account may not open this. Export again with an account that may.',
  not_supported: 'this version of the export cannot carry it. Make it again in the target environment.',
  served_in_part: 'in the file, but without the parts your account may not read. Export again with an account that also holds `manage_metadata`.',
};

/**
 * How an entry's `type` reads after its count: a metadata type in words
 * (`2 email templates`), a manifest key as it is spelled.
 */
function leftOutNoun(entry: LeftOut): string {
  const type = String(entry.type);
  if (entry.reason === 'code' || entry.reason === 'deployment_settings' || type === 'syncable' || /[A-Z]/.test(type)) return `\`${type}\``;
  return `${type.replace(/_/g, ' ')}${entry.count === 1 ? '' : 's'}`;
}

const quoted = (names: readonly string[]): string => names.map((name) => `'${name}'`).join(', ');

/**
 * What one package holds and its file does not carry, one line per entry: the
 * read's `leftOut`, then the connector maps it withheld whole. Empty when the
 * read names neither. A reason this command does not know (a newer runtime's)
 * is printed as the runtime sent it.
 */
export function leftOutLines(leftOut: unknown, withheldMaps: unknown): string[] {
  const lines = (Array.isArray(leftOut) ? leftOut as LeftOut[] : []).map((entry) => {
    const what = `${entry.count} ${leftOutNoun(entry)}`;
    const named = Array.isArray(entry.names) && entry.names.length > 0 ? ` (${quoted(entry.names)})` : '';
    if (entry.type === 'syncable' && entry.reason === 'not_supported') return `${what}: this file cannot carry it. To keep the package synced on another server, push its files there with \`os push\`.`;
    const why = Object.prototype.hasOwnProperty.call(LEFT_OUT_WHY, entry.reason) ? LEFT_OUT_WHY[entry.reason] : undefined;
    return `${what}${named}: ${why ?? `reason given by the runtime: ${String(entry.reason)}.`}`;
  });
  for (const map of Array.isArray(withheldMaps) ? withheldMaps as WithheldMap[] : []) {
    lines.push(`\`${map.path}\` of ${map.type} '${map.name}': it may hold credentials. Enter it again in the target environment.`);
  }
  return lines;
}

/** Whether the read says that the file holds some of the package's items only in part. */
export const servedInPart = (leftOut: unknown): boolean =>
  Array.isArray(leftOut) && leftOut.some((entry) => (entry as LeftOut | null)?.reason === 'served_in_part');

/** The closing line on what no package holds. */
export const NOT_PART_OF_A_PACKAGE =
  'Business records, users and position assignments are not part of a package, so they are not in these files.';

export default class PackageExport extends Command {
  static override description =
    "Export a running deployment's whole ontology as installable packages (one directory per package, in install order)";

  static override examples = [
    '$ os package export',
    '$ os package export --out ./ontology --url https://acme.objectos.app',
    '$ os package install ./ontology/01-com.acme.crm/objectstack.json   # then each directory, in order',
  ];

  static override flags = {
    out: Flags.string({
      char: 'o',
      description: 'Directory to write the packages into (created; refused when it already holds files)',
      default: './objectstack-export',
    }),
    url: Flags.string({
      char: 'u',
      description: 'Server URL of the deployment to export',
      env: 'OS_CLOUD_URL',
    }),
    token: Flags.string({
      char: 't',
      description: 'Authentication token',
      env: 'OS_TOKEN',
    }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(PackageExport);

    printHeader('Export Packages');
    const outDir = resolvePath(process.cwd(), flags.out);

    try {
      const existing = await readdir(outDir).catch((err: NodeJS.ErrnoException) => {
        if (err?.code === 'ENOENT') return [] as string[];
        throw err;
      });
      if (existing.length > 0) {
        printError(`${outDir} already holds files. Export into a new or empty directory (--out DIR).`);
        this.exit(1);
        return;
      }

      const { client, token, baseUrl } = await createApiClient({ url: flags.url, token: flags.token });
      requireAuth(token);

      printStep(`Reading the whole-deployment export from ${baseUrl}...`);
      let bundle: unknown;
      try {
        bundle = await client.packages.exportAll();
      } catch (err: any) {
        const status = typeof err?.httpStatus === 'number' ? err.httpStatus : undefined;
        const code = typeof err?.code === 'string' ? err.code : undefined;
        const tag = [status, code].filter((v) => v !== undefined).join(' ');
        printError(`Export refused${tag ? ` (${tag})` : ''}: ${err?.message ?? String(err)}. Nothing was written.`);
        this.exit(1);
        return;
      }

      const packages = (bundle as { packages?: unknown } | null | undefined)?.packages;
      if (!Array.isArray(packages)) {
        printError('The runtime answered no `packages` list: it does not serve the whole-deployment export. Nothing was written.');
        this.exit(1);
        return;
      }
      const nameless = packages.findIndex(
        (entry) => typeof (entry as { id?: unknown } | null)?.id !== 'string' || (entry as { id: string }).id === '',
      );
      if (nameless !== -1) {
        printError(`Entry ${nameless + 1} of the export names no package id, so it cannot be installed. Nothing was written.`);
        this.exit(1);
        return;
      }
      if (packages.length === 0) {
        printWarning(
          'Nothing to export: every package of this deployment is registered by its own code, which carries it. Nothing was written.',
        );
        return;
      }

      // Read before anything is written, so a package that cannot be loaded still writes nothing. Loaded here, not
      // at module load: the package carries the install doors, and only this command's closing lines need it.
      const { pairCarriedAccessAdjustments } = await import('@objectstack/cloud-connection');

      // Every directory is placed before the first one is made, so a refusal still writes nothing.
      const planned = packages.map((entry, index) => ({
        entry,
        dir: exportedPackagePath(outDir, index, packages.length, (entry as { id: string }).id),
      }));
      await mkdir(outDir, { recursive: true });
      const written: Array<{ file: string; adjustments: PairCarriedAccessAdjustment[]; id: string; notCarried: string[]; inPart: boolean }> = [];
      for (const { entry, dir } of planned) {
        await mkdir(dir);
        const file = join(dir, EXPORTED_PACKAGE_FILE);
        await writeFile(file, `${JSON.stringify(entry, null, 2)}\n`, 'utf-8');
        const { id, leftOut, withheldMaps } = entry as { id: string; leftOut?: unknown; withheldMaps?: unknown };
        written.push({
          file,
          adjustments: pairCarriedAccessAdjustments(entry as Record<string, unknown>),
          id,
          notCarried: leftOutLines(leftOut, withheldMaps),
          inPart: servedInPart(leftOut),
        });
      }

      console.log('');
      printSuccess(`Exported ${packages.length} package${packages.length === 1 ? '' : 's'}`);
      printKV('  Directory', outDir);
      console.log('');
      console.log('  Install them on an open runtime in this order:');
      for (const { file, adjustments } of written) {
        console.log(adjustments.length === 0
          ? `    os package install ${file}`
          : `    (no install line: ${file} carries access adjustments, see below)`);
      }
      console.log('');
      for (const { file, adjustments } of written) {
        if (adjustments.length > 0) printWarning(carriedAdjustmentsWarning(file, adjustments));
      }
      for (const { id, notCarried, inPart } of written) {
        if (notCarried.length === 0) continue;
        printWarning(inPart ? `The export of ${id} is not complete. Left out of ${id}:` : `Left out of ${id}:`);
        for (const line of notCarried) console.log(`      ${line}`);
      }
      printInfo(NOT_PART_OF_A_PACKAGE);
    } catch (error) {
      if (isExitSignal(error)) throw error;
      printError((error as Error).message);
      this.exit(1);
    }
  }
}
