// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * From a place in a bundled body to the file it was written in, in development.
 *
 * `os build` bundles a `handler` function of `src/logic/` into `body.source`
 * and writes the source map of that text to `body-maps/CHECKSUM.json` beside
 * the artifact (`packages/cli/src/utils/body-maps.ts` holds the other half).
 * The artifact does not name the map. It is found by the checksum of the text
 * that failed, so a map of another build is never read for it, and a body that
 * was written as text has none.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { dirname, join } from 'node:path';

const BODY_MAPS_FOLDER = 'body-maps';

/** The folders beside the local artifacts this process has read. */
const folders = new Set<string>();

export function rememberBodyMapsOf(artifactFile: string): void {
  folders.add(join(dirname(artifactFile), BODY_MAPS_FOLDER));
}

export function bodyChecksum(source: string): string {
  return createHash('sha256').update(source, 'utf8').digest('hex');
}

/** `FILE:LINE:COLUMN` of each place in `source` that its map knows; none when there is no readable map. */
export function sourcePlaces(source: string, places: ReadonlyArray<{ line: number; column: number }>): string[] {
  const file = `${bodyChecksum(source)}.json`;
  for (const folder of folders) {
    try {
      const map = new SourceMap(JSON.parse(readFileSync(join(folder, file), 'utf8')));
      const lines = source.split('\n');
      return places.flatMap(({ line, column }) => {
        // The engine counts characters, a source map UTF-16 units.
        const offset = [...(lines[line - 1] ?? '')].slice(0, column - 1).join('').length;
        const entry = map.findEntry(line - 1, offset);
        // An entry of an earlier line is the bundler's own text after it.
        return 'originalSource' in entry && entry.originalSource && entry.generatedLine === line - 1
          ? [`${entry.originalSource}:${entry.originalLine + 1}:${entry.originalColumn + 1}`]
          : [];
      });
    } catch {
      // No map here, or not one that can be read: the log line keeps the place in the body.
    }
  }
  return [];
}
