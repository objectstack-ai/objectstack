// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import fs from 'node:fs';
import path from 'node:path';
import { Args, Command, Flags } from '@oclif/core';
import { bodyMapsFolder, locateBodies } from '../utils/body-maps.js';
import { printError } from '../utils/format.js';
import { pushedMapsFolder } from '../sync/logic.js';

export default class Locate extends Command {
  static override description =
    'Find the source file and line of a failed hook, action, job or flow script in a server log. Reads the `[BodyRunner]` lines of the log and the source maps that `os build` wrote beside the artifact or `os push` kept in `.objectstack/sync`.';

  static override examples = [
    '$ os locate server.log',
    '$ os locate < server.log',
    '$ os locate server.log --artifact releases/1.4.0/objectstack.json',
  ];

  static override args = {
    // `ignoreStdin`: oclif would put a piped log itself in the place of the file name.
    log: Args.string({ description: 'Log file to read (standard input when left out)', required: false, ignoreStdin: true }),
  };

  static override flags = {
    artifact: Flags.string({
      char: 'a',
      description: 'The artifact the server ran; its source maps are in `body-maps/` beside it',
      default: 'dist/objectstack.json',
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Locate);
    let log: string;
    try {
      log = fs.readFileSync(args.log ?? 0, 'utf8');
    } catch (error) {
      printError(`Cannot read the log: ${(error as Error).message}`);
      this.exit(1);
    }
    const folder = bodyMapsFolder(path.resolve(flags.artifact));
    const bodies = locateBodies(log, folder, pushedMapsFolder(process.cwd()));
    if (bodies.length === 0) {
      printError('The log has no line of a failed hook, action, job or flow script with `at` and `checksum`.');
      this.exit(1);
    }
    for (const { at, checksum, places } of bodies) {
      console.log(at);
      if (places === undefined) {
        console.log(`  no source map for ${checksum} in ${folder}: build the release the server ran, look on the machine that ran \`os push\`, or, for a body `
          + 'written as text, read the line in the body itself');
      } else if (places.length === 0) {
        console.log('  the place is in the text the build added, not in a source file');
      }
      places?.forEach((place, i) => console.log(`  ${i === 0 ? '' : 'called from '}${place}`));
    }
    if (bodies.some(({ places }) => !places?.length)) this.exit(1);
  }
}
