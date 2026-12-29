// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { MetadataTypeSchema } from '../kernel/metadata-plugin.zod';
import { InstalledPackageSourceSchema, PackageStatusEnum } from '../kernel/package-registry.zod';
import { lazySchema } from '../shared/lazy-schema';

/**
 * ## `GET /api/v1/packages/summary` — the package list, slim (#42129)
 *
 * The full list (`GET /api/v1/packages`) carries every installed package's
 * whole manifest: 605 KB on a hosted tenant, over 4 MB on one with a large
 * app. The console's app → Studio entries, the Studio surface, its lists and
 * item pages, and the Setup pages that name a package read the package id, its
 * name, scope, namespace and version, the server's `writable` verdict, and the
 * types a package that restricts them takes (`admittedTypes`) or a synced one
 * syncs (`syncedTypes`). Setup → Installed
 * Apps (#44850) draws its list from the row's `source`, `status`, `enabled`,
 * `disableable` and `uninstallable` too, and folds a module under its app by
 * the manifest's `type` and `dependencies`. This read answers exactly those, so
 * a page that needs no manifest whole downloads a few KB. ⛔ No `description`
 * and no metadata here: a surface that shows one package's reads
 * `GET /api/v1/packages/:id` when it opens.
 *
 * ## The rows
 *
 * Each row is the full list's row PROJECTED: the same nesting (`manifest`
 * beside the row's lifecycle state and the door's computed verdicts), with only
 * the members above kept.
 * A reader of the full list reads a summary row with the same code, and the
 * full list stays the one place every other member is read. Every package
 * the full list carries is here, the kernel packages (scope `system` /
 * `cloud`) included: whether an id is installed is the reader's question too.
 *
 * ## The validator
 *
 * The answer carries `Cache-Control: private, no-cache` and a weak `ETag`
 * that is the hash of the answer being sent (`representationEtag`,
 * `@objectstack/types`), and a request whose `If-None-Match` names it is
 * answered `304` with no body. Because the hash is of the answer the server
 * would send now, any change to these members — a package installed, removed,
 * switched off or switching writability, by a client or by a server-side producer such as
 * an agent — changes it. ⛔ Never a registry counter as the validator
 * (ADR-0156 D2: the counters do not go on the wire).
 *
 * ## The door
 *
 * The read gate is the full list's: `studio.access` or `setup.access`, or a
 * system context, asked before anything is read, so a refused caller is
 * answered `403` with or without a validator. The query set is CLOSED and
 * empty: a query parameter is refused `400 VALIDATION_ERROR`, naming it. No
 * request schema is declared, because the door reads no path id, no body and
 * no parameter. `summary` can never be a package id (one has at least two
 * dot-separated segments), so the path never shadows `GET /packages/:id`.
 *
 * Enveloped like its lifecycle siblings: the dispatcher answers
 * `{ success, data }`, and {@link ListPackageSummariesResponseSchema}
 * declares the `data`. Strict at every level: a member the door starts
 * serving is a change to this declaration first.
 */

/** The manifest members one summary row keeps. */
export const PackageSummaryManifestSchema = lazySchema(() => z.object({
  id: z.string().min(1).describe('The package id (reverse-domain, e.g. `com.acme.crm`).'),
  name: z.string().optional().describe(
    'The package\'s declared human name, as its manifest carries it. Absent when the manifest declares none '
    + '(a reader shows the id).',
  ),
  scope: z.string().optional().describe(
    'The manifest\'s `scope`, as stored. `system` and `cloud` mark a kernel package. Absent on a row stored '
    + 'without one.',
  ),
  namespace: z.string().optional().describe(
    'The manifest\'s declared object-name namespace. Absent when the manifest declares none (a reader derives '
    + 'it from the id, as the kernel does).',
  ),
  version: z.string().optional().describe(
    'The version the package\'s manifest declares, as stored: what a customization of a read-only package '
    + 'records as the version it was made on. Absent when the manifest carries none.',
  ),
  type: z.string().optional().describe(
    'The manifest\'s `type`, as stored (`app`, `module`, `plugin`, …). Absent when the manifest carries none.',
  ),
  dependencies: z.record(z.string(), z.string()).optional().describe(
    'The packages the manifest declares it depends on: package id to version range, as stored. With `type`, what '
    + 'tells which app a module belongs to. Absent when the manifest declares no such map (a plugin\'s boot-order '
    + 'list is not one).',
  ),
}).strict().describe('The manifest members of one package the summary read keeps.'));

/** One row of {@link ListPackageSummariesResponseSchema}. */
export const PackageSummarySchema = lazySchema(() => z.object({
  manifest: PackageSummaryManifestSchema,
  source: InstalledPackageSourceSchema.describe(
    'Where the package came from, the value the full list serves on the same row: `code`, `marketplace` or `authored`.',
  ),
  status: PackageStatusEnum.describe('The package\'s lifecycle status, the value the full list serves on the same row.'),
  enabled: z.boolean().describe('Whether the package is switched on, the value the full list serves on the same row.'),
  writable: z.boolean().describe(
    'The server\'s writability verdict for the package: the value the full list serves on the same row, from '
    + 'the predicate the write doors enforce.',
  ),
  disableable: z.boolean().describe(
    'The disable door\'s verdict for the package: the value the full list serves on the same row, from the '
    + 'predicate `PATCH /packages/:id/disable` enforces.',
  ),
  uninstallable: z.boolean().describe(
    'The uninstall door\'s verdict for the package: the value the full list serves on the same row, from the '
    + 'predicate `DELETE /packages/:id` enforces.',
  ),
  admittedTypes: z.array(MetadataTypeSchema).optional().describe(
    'The metadata types this package takes, the value the full list serves on the same row: present only on a '
    + 'package that restricts them (the organization customization package). Absent, the package restricts no type.',
  ),
  syncedTypes: z.array(MetadataTypeSchema).optional().describe(
    'The metadata types `os pull` and `os push` carry between this package and its files, the value the full list '
    + 'serves on the same row: present only on a syncable package.',
  ),
}).strict().describe('One installed package, projected onto the members the summary read keeps.'));

/** `GET /api/v1/packages/summary` — the answer (`data` of the envelope). */
export const ListPackageSummariesResponseSchema = lazySchema(() => z.object({
  packages: z.array(PackageSummarySchema).describe(
    'Every installed package the full list `GET /api/v1/packages` carries, in its order, each projected onto '
    + 'its id, name, scope, namespace, version, type and dependencies, its source and lifecycle state, the '
    + 'server\'s writable, disableable and uninstallable verdicts, the types it takes where it restricts '
    + 'them, and the types it syncs where it is synced with files. Kernel packages included.',
  ),
}).strict().describe(
  'Answer of `GET /api/v1/packages/summary`: the installed-package list slimmed to what a page that needs no '
  + 'whole manifest reads. '
  + 'Served with `Cache-Control: private, no-cache` and a weak `ETag` hashed from this answer; a matching '
  + '`If-None-Match` is answered `304` with no body.',
));

export type PackageSummaryManifest = z.input<typeof PackageSummaryManifestSchema>;
/** Post-parse shape of {@link PackageSummaryManifest} — defaults applied, transforms run (ADR-0122). */
export type PackageSummaryManifestParsed = z.infer<typeof PackageSummaryManifestSchema>;
export type PackageSummary = z.input<typeof PackageSummarySchema>;
/** Post-parse shape of {@link PackageSummary} — defaults applied, transforms run (ADR-0122). */
export type PackageSummaryParsed = z.infer<typeof PackageSummarySchema>;
export type ListPackageSummariesResponse = z.input<typeof ListPackageSummariesResponseSchema>;
/** Post-parse shape of {@link ListPackageSummariesResponse} — defaults applied, transforms run (ADR-0122). */
export type ListPackageSummariesResponseParsed = z.infer<typeof ListPackageSummariesResponseSchema>;
