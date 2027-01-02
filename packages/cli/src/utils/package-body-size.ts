// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a package weighs when a command sends it, said before the upload
 * (#47976): an app grows past a server's request-body limit one handler at a
 * time, and the answer used to come from the upload itself.
 *
 * A notice, never a stop. The command cannot read another server's limit, and
 * an operator may have set a higher one.
 */

import { publishedBundle, withoutRepeatedActions } from './artifact-actions.js';

const MIB = 1024 * 1024;

/** The request-body limit of a server at default settings: for every route of an older server, its install door too. */
export const SERVER_DEFAULT_BODY_LIMIT = 10 * MIB;
/** What the install door of a server of this version takes (`MAX_INSTALL_BODY_BYTES` in `@objectstack/cloud-connection`). */
export const SERVER_INSTALL_BODY_LIMIT = 32 * MIB;
/** What ObjectOS Cloud takes for one published version. */
export const CLOUD_PUBLISH_BODY_LIMIT = 16 * MIB;

/** How many of the largest parts a notice names. */
const PARTS_NAMED = 5;

const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');
const mib = (bytes: number): string => (bytes / MIB).toFixed(1);

/** `13.9 MiB (actions 6.4, hooks 2.0, …)`: the size of `bundle` as sent, and its largest parts in MiB. */
export function describePackageBody(bundle: unknown): string {
  const parts = bundle !== null && typeof bundle === 'object' && !Array.isArray(bundle)
    ? Object.entries(bundle)
      .map(([name, value]) => ({ name, bytes: bytesOf(value) }))
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, PARTS_NAMED)
      .filter((part) => part.bytes >= MIB / 20)
    : [];
  const named = parts.length > 0 ? ` (${parts.map((part) => `${part.name} ${mib(part.bytes)}`).join(', ')})` : '';
  return `${mib(bytesOf(bundle))} MiB${named}`;
}

/** What to know before `bundle` is sent to a runtime's install door; `undefined` when any server takes it. */
export function installSizeNotice(bundle: unknown): string | undefined {
  const bytes = bytesOf(bundle);
  if (bytes <= SERVER_DEFAULT_BODY_LIMIT) return undefined;
  const size = `The package to install is ${describePackageBody(bundle)}.`;
  return bytes > SERVER_INSTALL_BODY_LIMIT
    ? `${size} A server takes up to ${SERVER_INSTALL_BODY_LIMIT / MIB} MiB, unless its operator set OS_HTTP_MAX_BODY_BYTES higher.`
    : `${size} A server older than this CLI may take only ${SERVER_DEFAULT_BODY_LIMIT / MIB} MiB, unless its operator set OS_HTTP_MAX_BODY_BYTES higher.`;
}

/** What to know before `bundle` is published; `undefined` when it is within what ObjectOS Cloud takes. */
export function publishSizeNotice(bundle: unknown): string | undefined {
  if (bytesOf(bundle) <= CLOUD_PUBLISH_BODY_LIMIT) return undefined;
  return `The package to publish is ${describePackageBody(bundle)}. ObjectOS Cloud takes up to ${CLOUD_PUBLISH_BODY_LIMIT / MIB} MiB for one version.`;
}

/** The notices for a built `artifact`, each judged on the body its command sends. */
export function builtSizeNotices(artifact: unknown): string[] {
  return [installSizeNotice(withoutRepeatedActions(artifact)), publishSizeNotice(publishedBundle(artifact))]
    .filter((notice): notice is string => notice !== undefined);
}
