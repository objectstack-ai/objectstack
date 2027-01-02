// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `objectstack-scenarios` — the published command line (`npx @objectstack/scenarios run …`).
 *
 * A thin dispatcher over the runner's own CLI (`runner/cli.ts`): `run` hands
 * every argument after it to the same `main` that
 * `pnpm --filter @objectstack/scenarios run-scenarios` runs, so the flags, the
 * defaults and the refusals are that CLI's (no API-billed login, the published
 * packages by default). Not an `os` subcommand, and it carries no scoring of
 * a customer's own app: the cards it runs are the open library the package
 * ships (`runner/library.ts`), or a `--cards` directory loaded as the overlay.
 *
 * `bin/objectstack-scenarios.js` imports the BUILT form of this file
 * (`dist/bin.js`), so npm runs JavaScript, never a `.ts` source.
 *
 * The runner is imported only for `run`, and the build keeps it out of this
 * file (`tsup.config.ts` turns the import into one of the built `dist/cli.js`):
 * its graph (the scorer's objectql and plugin-sharing among it) takes about a
 * second warm and several cold, which `help` and `version` must not pay.
 * `export-gallery --check DIR` (the gallery check, `export/check-cli.ts`) is
 * imported the same way, from the built `dist/export-check.js`, and so is
 * `gallery-publish` (`export/publish-cli.ts`, which that entry re-exports).
 * The export itself is not offered here: it reads a checkout's run records
 * and cards.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const USAGE = `Usage: objectstack-scenarios <command> [flags]

Commands:
  run [flags]   run the scenario cards end to end and write one run record per card
                (the flags of run-scenarios: --only, --modes, --driver, --cards, --out, …;
                see the package README, "Running from npm"); over the questions of a
                real app: run --cards DIR --modes ask --template dist/objectstack.json
                (README, "The questions of a real app")
  summary [--card ID[,ID]] [--mode M[,M]] <record.json|dir>…
                read run records (a directory at every depth) and print one markdown
                table per card and mode: rows the author model, columns the ask model;
                reads files only (no model, no network)
  background [--cards DIR] [--only ID[,ID]] [--repeats N] [--timeout SEC] [--wire recorded:F] [flags]
                grade the agents an existing environment runs in the background: create
                each case's record, wait for the run, grade the field it wrote; the target
                is read from OS_SCENARIOS_TARGET_URL with OS_SCENARIOS_TARGET_EMAIL and
                OS_SCENARIOS_TARGET_PASSWORD (or OS_SCENARIOS_TARGET_API_KEY); spends the
                target's AI allowance, not yours
  export-gallery --check DIR
                check a gallery tree (index.json, apps/) as a PR on objectstack-ai/gallery
                must pass: one line per finding, exit 1 on any
  gallery-publish --gallery DIR --id-prefix PREFIX [--icon-url URL] [--dry-run] [flags]
                publish each gallery app whose framework version the marketplace does not
                hold yet, as a template (os package publish --submit); the API key is read
                from OS_CLOUD_API_KEY only; an app already published is skipped
  help          print this text
  version       print the package version

"run" runs on your own Claude Code login: it refuses to start when an Anthropic API key is configured.`;

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
}

const consoleIo: CliIo = { out: (l) => console.log(l), err: (l) => console.error(l) };

function packageVersion(): string {
  // `src/bin.ts` and `dist/bin.js` both sit one directory below the package root.
  const manifest = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
  return (JSON.parse(readFileSync(manifest, 'utf8')) as { version: string }).version;
}

/** Run one command line; answers the process exit code. */
export async function runCli(argv: readonly string[], io: CliIo = consoleIo): Promise<number> {
  const [command, ...rest] = argv;
  if (command === 'run') return (await import('./runner/cli.js')).main(rest);
  // `summary` (`runner/summary.ts`) through the same built runner entry, which re-exports it.
  if (command === 'summary') return (await import('./runner/cli.js')).summaryMain(rest, io);
  // `background` (`runner/background.ts`) through the same built runner entry.
  if (command === 'background') return (await import('./runner/cli.js')).runBackground(rest, io);
  if (command === 'export-gallery') return (await import('./export/check-cli.js')).mainCheck(rest, { io });
  if (command === 'gallery-publish') return (await import('./export/check-cli.js')).mainPublish(rest, { io });
  if (command === 'help' || command === '--help' || command === '-h') {
    io.out(USAGE);
    return 0;
  }
  if (command === 'version' || command === '--version' || command === '-v') {
    io.out(packageVersion());
    return 0;
  }
  io.err(command === undefined ? 'objectstack-scenarios: name a command' : `objectstack-scenarios: unknown command \`${command}\``);
  io.err(USAGE);
  return 2;
}
