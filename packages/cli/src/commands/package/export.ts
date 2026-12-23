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
 * The files carry each package's published items. What a package holds and its
 * file does not carry (its datasources, which hold connection details, its
 * code) the runtime names in the entry's `leftOut` with the reason, and the
 * closing lines print each one. They also say what a package never holds:
 * business records, users and position assignments.
 *
 * Loud, never partial: the read is whole or absent (a package whose export
 * cannot be assembled fails it, and the runtime's refusal names that package),
 * and this command prints that refusal with its status and code and writes
 * nothing. It refuses an `--out` directory that already holds files, so an
 * export is never mixed into an older one.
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
import { printHeader, printKV, printSuccess, printWarning, printError, printStep, isExitSignal } from '../../utils/format.js';
import { createApiClient, requireAuth } from '../../utils/api-client.js';
import type { PairCarriedAccessAdjustment } from '@objectstack/cloud-connection';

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

/** What a package never holds, said on every export so the files are not taken for a backup. */
export const NOT_PART_OF_A_PACKAGE =
  'Business records, users and position assignments are not part of a package, so they are not in these files.';

/**
 * One line per thing a written package holds and its file does not carry, as
 * the runtime names it (`leftOut` of `PackageExportManifestSchema`): the type,
 * the names and the reason. Empty when nothing was left out.
 */
export function leftOutLines(entry: unknown): string[] {
  const leftOut = (entry as { leftOut?: unknown } | null | undefined)?.leftOut;
  if (!Array.isArray(leftOut)) return [];
  return leftOut.map((left: { type?: unknown; names?: unknown; reason?: unknown } | null) => {
    const names = Array.isArray(left?.names) ? left.names.map(String).join(', ') : '';
    return `${String(left?.type ?? 'unknown')}${names ? ` ${names}` : ''}: ${String(left?.reason ?? 'no reason given')}`;
  });
}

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
      const written: Array<{ file: string; adjustments: PairCarriedAccessAdjustment[]; leftOut: string[] }> = [];
      for (const { entry, dir } of planned) {
        await mkdir(dir);
        const file = join(dir, EXPORTED_PACKAGE_FILE);
        await writeFile(file, `${JSON.stringify(entry, null, 2)}\n`, 'utf-8');
        written.push({ file, adjustments: pairCarriedAccessAdjustments(entry as Record<string, unknown>), leftOut: leftOutLines(entry) });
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
      const incomplete = written.filter(({ leftOut }) => leftOut.length > 0);
      if (incomplete.length > 0) {
        printWarning('These packages hold more than their files carry:');
        for (const { file, leftOut } of incomplete) {
          console.log(`    ${file}`);
          for (const line of leftOut) console.log(`      ${line}`);
        }
        console.log('');
      }
      console.log(`  ${NOT_PART_OF_A_PACKAGE}`);
    } catch (error) {
      if (isExitSignal(error)) throw error;
      printError((error as Error).message);
      this.exit(1);
    }
  }
}
