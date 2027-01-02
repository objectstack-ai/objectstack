// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `objectstack pull [ID]` — bring what people changed in the interface into a
 * syncable package's files (ADR-0171 D6).
 *
 * It writes files only, with one exception: a package that does not
 * say `syncable: true` on the server yet is marked so there.
 */

import { Command, Flags } from '@oclif/core';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { printInfo, printSuccess, printStep, printWarning } from '../utils/format.js';
import { runSyncCommand } from '../sync/command.js';
import { readFolder, sameFolder, type FolderFiles } from '../sync/package-source.js';
import { NoCommonSync, computePull, type PullResult, type Unpushed } from '../sync/pull.js';
import { NO_COMMON_SYNC_REMEDY } from '../sync/state.js';
import { startingPoint, type StartingPoint } from '../sync/starting-point.js';
import { SyncStop, confirmed, findingLines, lastSync, noteUnfinished, onlySyncablePackage, readLocalPackage, readServed, recordSync, syncArgs, syncFlags, type LocalPackage, type SyncSession } from '../sync/session.js';

export default class Pull extends Command {
  static override description =
    'Bring the changes made in the interface of a running server into the files of a syncable package (`packages/ID/`). '
    + 'A change made on both sides is left in the file with git conflict marks';

  static override examples = [
    '$ os pull',
    '$ os pull com.acme.leave',
    '$ os pull com.acme.leave --url https://acme.example.com --token osk_...',
  ];

  static override args = syncArgs;

  static override flags = {
    ...syncFlags,
    replace: Flags.boolean({
      description: 'Make the files equal to the server, discarding what only the files hold. Asks first',
      default: false,
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Pull);
    const done = await runSyncCommand({ ...flags, title: 'Pull', packages: (root) => [args.id ?? onlySyncablePackage(root)] }, async (open) => {
      const [session] = await open();
      const pulled = await pullPackage(session!, { ...flags, bringBack: true });
      // Somebody answered no on purpose: not a failure.
      if (!pulled) return true;
      return sayWhatIsLeft(session!, pulled);
    });
    if (!done) this.exit(1);
  }
}

/** What a pull leaves to a push and to Studio, and how it ended. Resolves false when something of the server is not in the files yet. */
function sayWhatIsLeft({ id, server, served, unfinished }: SyncSession, pulled: PullResult): boolean {
  const { changes, unpulled, conflicts, edited, unpushed } = pulled;
  for (const { type, name } of served?.drafts ?? []) {
    if (!unfinished?.sent.has(`${type}/${name}`)) printInfo(`Not pulled: ${type} '${name}' has a draft that nobody published yet.`);
  }
  if (unpushed.length > 0) {
    printInfo(`Not on ${server.url}: here these files say something else, and a push sends it:`);
    sayUnpushed(unpushed);
    console.log('    If you did not change these here, the files are an older version, for example of another git branch: a push would undo what the server has. `os pull --replace` takes the server\'s side.');
  }
  if (conflicts.length > 0 || unpulled.length > 0 || edited.length > 0) return false;
  if (changes.length > 0) printSuccess(`packages/${id} now holds the changes made on ${server.url}`);
  else if (unpushed.length > 0) printSuccess(`Nothing new on ${server.url} since the last sync`);
  else printSuccess(`packages/${id} already holds everything on ${server.url}`);
  return true;
}

/** What the files say and the server does not, or the other way round. */
export function sayUnpushed(unpushed: readonly Unpushed[]): void {
  for (const { what, differences } of unpushed) lines(what, differences, '    ');
}

export type Pulled = PullResult & Pick<StartingPoint, 'wentBack'>;

/**
 * Brings what the server changed into the files of one package, and says what
 * it did and what somebody has to settle. Resolves null when somebody answered
 * no. With `bringBack`, a change that the files went back behind comes in
 * again; else it is in `wentBack`, and the files stay as they are there.
 */
export async function pullPackage(session: SyncSession, flags: { yes: boolean; replace: boolean; bringBack: boolean }): Promise<Pulled | null> {
  const { id, server, projectRoot, packageDir } = session;
  printStep(`Reading '${id}' from ${server.url}`);
  const held = await server.package(id);
  if (!held) throw new SyncStop(`${server.url} holds no package '${id}', so there is nothing to pull. No file was changed.`);
  if (!session.folder && session.state && !flags.replace) {
    throw new SyncStop(`packages/${id} was synced before and is gone.`, ['Bring the folder back from git, or write it again from the server with `os pull --replace`.']);
  }
  const served = await readServed(session, held);
  const { state, elsewhere, unfinished } = await lastSync(session, served);

  let local: LocalPackage = session;
  for (let reading = 1; ; reading += 1) {
    const { folder } = local;
    const start: StartingPoint = flags.replace || elsewhere ? { state, wentBack: [] } : await startingPoint({ ...session, ...local }, served, state, flags.bringBack);
    if (start.found && reading === 1) sayFound();
    const result = await computePull({ ...session, ...local, state: start.state, elsewhere, made: local.made?.scripts, served, replace: flags.replace }).catch((error: unknown) => {
      if (!(error instanceof NoCommonSync)) throw error;
      throw new SyncStop(error.message, [...error.differences, NO_COMMON_SYNC_REMEDY]);
    });

    if (flags.replace && folder && result.changes.length > 0) {
      report(result);
      if (!await confirmed(`Make packages/${id} equal to ${server.url}?`, server, { yes: flags.yes, always: true })) return declined();
    }
    if (held.manifest.syncable !== true) {
      printInfo(`'${id}' is not marked as synced yet: this sets \`syncable: true\` on it at ${server.url}.`);
      if (!await confirmed('Go on?', server, { yes: flags.yes })) return declined();
      await server.request('PATCH', `/packages/${encodeURIComponent(id)}`, { syncable: true });
      held.manifest.syncable = true;
    }
    // The reads of the server and the questions above take seconds or longer, and an editor or an AI agent may save a file meanwhile.
    if (sameFolder(readFolder(packageDir), folder)) {
      const written = writeFolder(packageDir, folder, result);
      recordSync(session, { ...result.state, entry: served.entry });
      // Whether that push went through does not count after this record. Its drafts still do, for the next push.
      noteUnfinished(session, unfinished && { sent: unfinished.sent });
      session.served = served;
      if (!flags.replace || !folder) report(result);
      if (folder && written.length > 0) lines('Files it changed:', written.map((rel) => `packages/${id}/${rel}`), '    ');
      sayWhatToSettle(session, result);
      if (result.conflicts.length > 0 && start.found?.shallow) printInfo('This clone lacks the older commits, which may tell more of these apart: `git fetch --unshallow` brings them.');
      return { ...result, wentBack: start.wentBack };
    }
    if (reading === READINGS) throw new SyncStop(`The files in packages/${id} keep changing while this runs, so nothing was written. Run it again when they are saved.`);
    printInfo('The files changed while this ran, so it reads them again.');
    local = await readLocalPackage(projectRoot, id);
  }
}

/** What stands for a record that is not there. */
export function sayFound(): void {
  printInfo('No sync is recorded on this machine, so git and the history on the server say what both sides had in common.');
}

function declined(): null {
  printInfo('Stopped. Nothing was changed.');
  return null;
}

function report({ changes }: PullResult): void {
  for (const change of changes) console.log(`    ${change[0]!.toUpperCase()}${change.slice(1)}`);
}

function sayWhatToSettle({ id, packageDir, projectRoot, stateFile }: SyncSession, { unpulled, notes, conflicts, edited }: PullResult): void {
  for (const note of notes) printWarning(`${note[0]!.toUpperCase()}${note.slice(1)}`);
  if (unpulled.length > 0) {
    printWarning('Not pulled, and still only on the server:');
    for (const { what, reason, file, line } of unpulled) {
      const [text] = findingLines([{ file: file ?? '', ...(line === undefined ? {} : { line }), message: reason }], packageDir, projectRoot);
      console.log(`    ${what}: ${file ? text : reason}`);
    }
    if (unpulled.some(({ file }) => !file)) printInfo('Nothing can be pushed as long as they are there. Change what cannot be synced in Studio, or move the item to another package, then run this again.');
  }
  if (conflicts.length > 0) {
    printWarning('Changed on both sides. Between the marks each file holds both versions of a place. Put them together so that it says what both sides changed, then delete the marker lines:');
    for (const { file, here, there } of conflicts) {
      console.log(`    packages/${id}/${file}`);
      lines('changed in these files:', here);
      lines('changed on the server:', there);
    }
  }
  if (edited.length > 0) {
    printWarning('These scripts changed on the server, and the files take them from `logic/`, so the change is not in the files. If somebody pushed a newer `logic/`, get it with git and run this again. If somebody edited the script, carry over what you want to keep: the next push puts the text from `logic/` back.');
    for (const { key, what, from, source } of edited) {
      const file = join(dirname(stateFile), `${id}.scripts`, `${key.slice(key.indexOf('/') + 1).replace(/[^\p{L}\p{N}_-]/gu, '.')}.${key.slice(0, key.indexOf('/'))}.js`);
      if (source !== null) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, source);
      }
      console.log(`    ${what}, from ${from}: ${source === null ? 'it has no script there any more' : `the server's text is in ${relative(projectRoot, file)}`}`);
    }
  }
}

/** A heading with some lines under it, a few at most. */
function lines(heading: string, under: readonly string[], indent = '      '): void {
  console.log(`${indent}${heading}`);
  for (const line of under.slice(0, MOST_LINES)) console.log(`${indent}  ${line}`);
  if (under.length > MOST_LINES) console.log(`${indent}  and ${under.length - MOST_LINES} more`);
}

const MOST_LINES = 12;

/** How often the files are read before a run gives up on writing between two saves. */
const READINGS = 3;

/** Writes the folder as the pull leaves it. Resolves the files that are not as they were, the removed ones included. */
function writeFolder(packageDir: string, folder: FolderFiles | null, { files }: PullResult): string[] {
  const changed = [...files].filter(([rel, text]) => folder?.get(rel) !== text);
  for (const [rel, text] of changed) {
    mkdirSync(dirname(join(packageDir, rel)), { recursive: true });
    writeFileSync(join(packageDir, rel), text);
  }
  const gone = [...folder?.keys() ?? []].filter((rel) => !files.has(rel));
  for (const rel of gone) rmSync(join(packageDir, rel));
  return [...changed.map(([rel]) => rel), ...gone.map((rel) => `${rel} (deleted)`)];
}
