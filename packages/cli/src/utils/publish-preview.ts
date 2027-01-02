// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os package publish --dry-run` without `--install`: what the publish would
 * send, printed for the person who approves it. Built from the same bodies the
 * publish posts, before any request, so it needs no key. (With `--install` the
 * dry run is the control plane's upgrade plan: `publish-dry-run.ts`.)
 */

import { createHash } from 'node:crypto';
import { printKV, printStep, printSuccess } from './format.js';

export interface PublishRequests {
  baseUrl: string;
  /** The bytes of the artifact file; their SHA-256 is what `sha256sum` prints for the file. */
  artifactBytes: Uint8Array;
  /** The body of the package request. */
  packageBody: Record<string, unknown>;
  /** The body of the version request. Its `bundle` is described, not printed. */
  versionBody: Record<string, unknown>;
  /** The icon `--icon-file` uploads between the two, when given. */
  icon: { bytes: number; contentType: string } | undefined;
}

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;

/** What the version request asks the marketplace for. */
function listingAsked(versionBody: Record<string, unknown>): string {
  if (versionBody.auto_approve === true) return 'asks for approval without a review (--auto-approve)';
  if (versionBody.submit_for_review === true) return 'asks for a review (--submit)';
  return 'stays a draft (neither --submit nor --auto-approve)';
}

/** Print every request the publish would send, in order. Sends nothing. */
export function printPublishRequests({ baseUrl, artifactBytes, packageBody, versionBody, icon }: PublishRequests): void {
  const checksum = createHash('sha256').update(artifactBytes).digest('hex');
  const packagesUrl = `${baseUrl}/api/v1/cloud/packages`;
  const bundleSize = kb(Buffer.byteLength(JSON.stringify(versionBody.bundle) ?? '', 'utf8'));
  const requests: Array<[title: string, body: string]> = [
    [`POST ${packagesUrl}`, JSON.stringify(packageBody, null, 2)],
    ...(icon ? [[`POST ${packagesUrl}/<package id>/icon`, `(${icon.contentType}, ${kb(icon.bytes)})`] as [string, string]] : []),
    [
      `POST ${packagesUrl}/<package id>/versions`,
      JSON.stringify({ ...versionBody, bundle: `<the artifact, ${bundleSize} as sent>` }, null, 2),
    ],
  ];

  console.log('');
  printStep('Dry run: what this publish would send');
  printKV('  Package', String(packageBody.manifest_id));
  printKV('  Version', String(versionBody.version));
  printKV('  Artifact SHA-256', checksum);
  printKV('  Visibility', String(packageBody.visibility
    ?? "not sent (an existing package keeps its own, a new one gets the control plane's default)"));
  printKV('  Owner Org', String(packageBody.owner_org_id ?? 'not sent (the active organization of the key)'));
  printKV('  Listing', listingAsked(versionBody));
  requests.forEach(([title, body], i) => {
    console.log('');
    printStep(`Request ${i + 1} of ${requests.length}: ${title}`);
    console.log(body);
  });
  console.log('');
  printSuccess(
    'Dry run: nothing was sent, so nothing was published. Whether your key may publish, whether the listing is '
    + 'complete and whether the version number is free is checked by the control plane when you publish.',
  );
}
