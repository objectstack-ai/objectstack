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
import { isExitSignal, printError, printHeader, printInfo, printSuccess, printStep, printWarning } from '../utils/format.js';
import { readFolder, type FolderFiles } from '../sync/package-source.js';
import { NoCommonSync, computePull, type PullResult } from '../sync/pull.js';
import { SyncStop, confirmed, findingLines, lastSync, openSyncSession, readLocalPackage, readServed, recordSync, settleProjectServer, syncArgs, syncFlags, type LocalPackage, type SyncSession } from '../sync/session.js';
import { noteUnfinishedPush } from '../sync/state.js';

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
    printHeader('Pull');
    try {
      const session = await openSyncSession(process.cwd(), { id: args.id, url: flags.url, token: flags.token });
      if (session.passedOver) printInfo(session.passedOver);
      const complete = await this.pull(session, flags);
      const line = settleProjectServer(session);
      if (line) printInfo(line);
      if (!complete) this.exit(1);
    } catch (error) {
      if (isExitSignal(error)) throw error;
      printError((error as Error).message);
      if (error instanceof SyncStop) for (const line of error.details) console.log(`    ${line}`);
      this.exit(1);
    }
  }

  /** Resolves false when something of the server is not in the files yet; a run that somebody answered no to resolves true. */
  private async pull(session: SyncSession, flags: { yes: boolean; replace: boolean }): Promise<boolean> {
    const { id, server, projectRoot, packageDir, stateFile } = session;
    printStep(`Reading '${id}' from ${server.url}`);
    const held = await server.package(id);
    if (!held) throw new SyncStop(`${server.url} holds no package '${id}', so there is nothing to pull. No file was changed.`);
    if (!session.folder && session.state && !flags.replace) {
      throw new SyncStop(`packages/${id} was synced before and is gone.`, ['Bring the folder back from git, or pass --replace to write it again from the server.']);
    }
    const served = await readServed(session, held);
    const { state, elsewhere, unfinished } = await lastSync(session, served);
    for (const { type, name } of served.drafts) printInfo(`Not pulled: ${type} '${name}' has a draft that nobody published yet.`);

    let local: LocalPackage = session;
    for (let reading = 1; ; reading += 1) {
      const { folder } = local;
      const result = await computePull({ ...session, ...local, state, elsewhere, made: local.made?.scripts, served, replace: flags.replace }).catch((error: unknown) => {
        if (!(error instanceof NoCommonSync)) throw error;
        throw new SyncStop(error.message, [...error.differences, 'To take the server\'s side, pass --replace: the files are made equal to it.']);
      });

      if (flags.replace && folder && result.changes.length > 0) {
        this.report(result);
        if (!await confirmed(`Make packages/${id} equal to ${server.url}?`, server, { yes: flags.yes, always: true })) return this.declined();
      }
      if (reading === 1 && held.manifest.syncable !== true) {
        printInfo(`'${id}' is not marked as synced yet: this sets \`syncable: true\` on it at ${server.url}.`);
        if (!await confirmed('Go on?', server, { yes: flags.yes })) return this.declined();
        await server.request('PATCH', `/packages/${encodeURIComponent(id)}`, { syncable: true });
      }
      // The reads of the server and the questions above take seconds or longer, and an editor or an AI agent may save a file meanwhile.
      if (sameFolder(readFolder(packageDir), folder)) {
        writeFolder(packageDir, folder, result);
        recordSync(session, { ...result.state, entry: served.entry });
        // Whether that push went through does not count after this record. Its drafts still do, for the next push.
        noteUnfinishedPush(stateFile, unfinished && { sent: unfinished.sent });
        if (!flags.replace || !folder) this.report(result);
        return this.close(session, result);
      }
      if (reading === READINGS) throw new SyncStop(`The files in packages/${id} keep changing while this runs, so nothing was written. Run it again when they are saved.`);
      printInfo('The files changed while this ran, so it reads them again.');
      local = await readLocalPackage(projectRoot, id);
    }
  }

  /** Somebody answered no on purpose: not a failure. */
  private declined(): true {
    printInfo('Stopped. Nothing was changed.');
    return true;
  }

  private report({ changes }: PullResult): void {
    for (const change of changes) console.log(`    ${change[0]!.toUpperCase()}${change.slice(1)}`);
  }

  private close({ id, packageDir, projectRoot, server, stateFile }: SyncSession, { changes, unpulled, notes, conflicts, edited, unpushed }: PullResult): boolean {
    for (const note of notes) printWarning(`${note[0]!.toUpperCase()}${note.slice(1)}`);
    if (unpulled.length > 0) {
      printWarning('Not pulled, and still only on the server:');
      for (const { what, reason, file, line } of unpulled) {
        const [text] = findingLines([{ file: file ?? '', ...(line === undefined ? {} : { line }), message: reason }], packageDir, projectRoot);
        console.log(`    ${what}: ${file ? text : reason}`);
      }
      if (unpulled.some(({ file }) => !file)) printInfo(`\`os push\` stops as long as they are there. Change what cannot be synced in Studio, or move the item to another package, then pull again.`);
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
      printWarning('These scripts changed on the server, and the files take them from `logic/`, so the change is not in the files. If somebody pushed a newer `logic/`, get it with git and pull again. If somebody edited the script, carry over what you want to keep, then push: a push puts the text from `logic/` back.');
      for (const { key, what, from, source } of edited) {
        const file = join(dirname(stateFile), `${id}.scripts`, `${key.slice(key.indexOf('/') + 1).replace(/[^\p{L}\p{N}_-]/gu, '.')}.${key.slice(0, key.indexOf('/'))}.js`);
        if (source !== null) {
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, source);
        }
        console.log(`    ${what}, from ${from}: ${source === null ? 'it has no script there any more' : `the server's text is in ${relative(projectRoot, file)}`}`);
      }
    }
    if (unpushed.length > 0) {
      printInfo(`Not on ${server.url}: here these files say something else, and a push sends it:`);
      for (const { what, differences } of unpushed) lines(what, differences, '    ');
      console.log('    If you did not change these here, the files are an older version, for example of another git branch: a push would undo what the server has. `os pull --replace` takes the server\'s side.');
    }
    if (conflicts.length > 0 || unpulled.length > 0 || edited.length > 0) return false;
    if (changes.length > 0) printSuccess(`packages/${id} now holds the changes made on ${server.url}`);
    else if (unpushed.length > 0) printSuccess(`Nothing new on ${server.url} since the last sync`);
    else printSuccess(`packages/${id} already holds everything on ${server.url}`);
    return true;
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

const sameFolder = (a: FolderFiles | null, b: FolderFiles | null): boolean =>
  a?.size === b?.size && [...a ?? []].every(([rel, text]) => b!.get(rel) === text);

function writeFolder(packageDir: string, folder: FolderFiles | null, { files }: PullResult): void {
  for (const [rel, text] of files) {
    if (folder?.get(rel) === text) continue;
    mkdirSync(dirname(join(packageDir, rel)), { recursive: true });
    writeFileSync(join(packageDir, rel), text);
  }
  for (const rel of folder?.keys() ?? []) if (!files.has(rel)) rmSync(join(packageDir, rel));
}
