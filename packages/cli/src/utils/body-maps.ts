// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The source maps of bundled bodies, kept beside the artifact and never in it.
 *
 * `os build` writes `body-maps/CHECKSUM.json` for each `handler` function it
 * bundled (`./bundle-handlers.ts`), named by the sha256 of `body.source`. The
 * artifact does not mention them, so what ships is the same with and without.
 * A map holds paths, names and positions, not the source text.
 *
 * `os push` keeps the maps of a syncable package's functions the same way, in
 * `.objectstack/sync/body-maps` of the project (`../sync/logic.ts`).
 *
 * Two readers: the runtime in development, which adds the file and line to its
 * own log line (`packages/runtime/src/sandbox/body-source-map.ts`), and
 * `os locate`, for the log of a production server.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { SourceMap } from 'node:module';
import path from 'node:path';

const MAP_FILE_RE = /^[0-9a-f]{64}\.json$/;

export const bodyMapsFolder = (artifactPath: string): string => path.join(path.dirname(artifactPath), 'body-maps');

export function bodyChecksum(source: string): string {
  return createHash('sha256').update(source, 'utf8').digest('hex');
}

/**
 * Make the folder hold the maps of this build and no older one. A map that is
 * gone comes back by building its release again: a bundle's text depends on the
 * sources and the pinned bundler alone.
 */
export function writeBodyMaps(artifactPath: string, bundled: ReadonlyArray<{ checksum: string; map: string }>): void {
  const folder = bodyMapsFolder(artifactPath);
  const files = new Map(bundled.map(({ checksum, map }) => [`${checksum}.json`, map]));
  if (files.size > 0) fs.mkdirSync(folder, { recursive: true });
  else if (!fs.existsSync(folder)) return;
  for (const file of fs.readdirSync(folder)) {
    if (MAP_FILE_RE.test(file) && !files.has(file)) fs.rmSync(path.join(folder, file));
  }
  for (const [file, map] of files) fs.writeFileSync(path.join(folder, file), map);
  if (fs.readdirSync(folder).length === 0) fs.rmdirSync(folder);
}

/** One failed body of a log, and where its text was written: `places` is absent when the folder has no readable map of it. */
export interface LocatedBody {
  /** The log's own words, `hook 'NAME' line 3, column 5 (called from …)`. */
  at: string;
  checksum: string;
  places: string[] | undefined;
}

const AT_RE = /\b(?:hook|action|job|flow) '[^']*' line \d+, column \d+(?: \(called from [^)]*\))?/;
const CHECKSUM_RE = /\bchecksum\W{1,5}([0-9a-f]{12})\b/;

/**
 * A source map's `sources` entry as the path on disk. esbuild writes the entry
 * as a URL path: a letter outside ASCII, a parenthesis and the like become
 * `%XX`, and a percent sign in the real name is always `%25`. An entry that is
 * no such encoding is answered as it stands.
 */
export function decodedMapSource(source: string): string {
  try {
    return decodeURIComponent(source);
  } catch {
    return source;
  }
}

/** Every failed body that `log` names, once each, in the log's order. */
export function locateBodies(log: string, ...folders: string[]): LocatedBody[] {
  const maps = folders.flatMap((folder) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((file) => MAP_FILE_RE.test(file)).map((file) => path.join(folder, file)) : []));
  const found = new Map<string, LocatedBody>();
  for (const line of log.split('\n')) {
    const at = AT_RE.exec(line)?.[0];
    const checksum = CHECKSUM_RE.exec(line)?.[1];
    if (at === undefined || checksum === undefined || found.has(`${checksum} ${at}`)) continue;
    const file = maps.find((name) => path.basename(name).startsWith(checksum));
    found.set(`${checksum} ${at}`, { at, checksum, places: file === undefined ? undefined : placesOf(at, file) });
  }
  return [...found.values()];
}

/** `undefined` when the file is not a map that can be read. */
function placesOf(at: string, file: string): string[] | undefined {
  try {
    return placesInMap(at, fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** `FILE:LINE:COLUMN` of each place that `at` names, by the source map of that body. */
export function placesInMap(at: string, mapText: string): string[] {
  const map = new SourceMap(JSON.parse(mapText));
  return [...at.matchAll(/line (\d+), column (\d+)/g)].flatMap(([, line, column]) => {
    const entry = map.findEntry(Number(line) - 1, Number(column) - 1);
    // An entry of an earlier line is the bundler's own text after it.
    return 'originalSource' in entry && entry.originalSource && entry.generatedLine === Number(line) - 1
      ? [`${entry.originalSource}:${entry.originalLine + 1}:${entry.originalColumn + 1}`]
      : [];
  });
}
