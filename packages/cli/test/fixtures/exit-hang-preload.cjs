// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Turns off two of V8's background compilers in a child that a test starts, so
 * that the child cannot hang at its exit (#45844, #45838).
 *
 * `process.exit()` waits for V8's worker threads. A worker that has to wait for
 * the main thread to collect garbage waits for a collection that no longer
 * comes, and neither ends. Node 24 turns on Maglev and concurrent Sparkplug by
 * default, and both allocate on those workers; Node 22 has both off. Measured on
 * 24.24.0 with one child of `published-entry-node-env-source-reroute.test.ts`,
 * eight at a time: 7 of 233 never ended, and 0 of 234 with this preload.
 *
 * `NODE_OPTIONS` refuses `--no-maglev` and `--no-concurrent-sparkplug`, so the
 * flags are set from here.
 *
 * REMOVE this file and its use in `helpers/serve-process.ts` when `.nvmrc` names
 * a Node 24 release that holds nodejs/node#66171 ("src: fix hang when joining
 * workers in process.exit()"). Node 26.15.1 has it; 24.24.0 does not.
 */
const { setFlagsFromString } = require('node:v8');

setFlagsFromString('--no-maglev');
setFlagsFromString('--no-concurrent-sparkplug');
