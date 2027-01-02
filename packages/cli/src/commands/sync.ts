// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `objectstack sync [ID]` — `os pull`, then `os push`, for every syncable
 * package of a project (ADR-0171 D4). An AI agent runs it before it changes
 * the files and when it is done, so it stops where somebody has to decide, and
 * says what, and it sends nothing while the files lack something of the server.
 */

import { Args, Command } from '@oclif/core';
import { printInfo, printSuccess, printWarning } from '../utils/format.js';
import { runSyncCommand } from '../sync/command.js';
import { readFolder, sameFolder } from '../sync/package-source.js';
import { MovedStop } from '../sync/push.js';
import { SyncStop, dataLossFlag, everySyncablePackage, readLocalPackage, syncFlags, type SyncSession } from '../sync/session.js';
import { pullPackage, sayUnpushed } from './pull.js';
import { pushPackage } from './push.js';

/** How often a run starts over when somebody changes something under it. */
const ROUNDS = 3;

export default class Sync extends Command {
  static override description =
    'Make the syncable packages of a project (`packages/ID/`) and a running server hold the same: bring in what was changed in the interface, then send the files and publish them. '
    + 'It sends nothing when both sides changed the same thing, and says what to settle first';

  static override examples = [
    '$ os sync',
    '$ os sync com.acme.leave',
    '$ os sync --url https://acme.example.com --token osk_... --yes',
  ];

  static override args = {
    id: Args.string({ description: 'The id of one package, which is the name of its folder in `packages/`. By default every syncable package of the project' }),
  };

  static override flags = { ...syncFlags, ...dataLossFlag };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Sync);
    const packages = (root: string): string[] => (args.id ? [args.id] : everySyncablePackage(root));
    const done = await runSyncCommand({ ...flags, title: 'Sync', packages }, async (open) => {
      for (let round = 1; ; round += 1) {
        const sessions = await open();
        const pulled = await pullAll(sessions, flags.yes);
        const end = pulled !== 'done' ? pulled : await pushAll(inOrder(sessions), { yes: flags.yes, replace: false, allow: new Set(flags['allow-data-loss'] ?? []) });
        // Somebody answered no on purpose: not a failure.
        if (end !== 'moved') return end !== 'open';
        if (round === ROUNDS) throw new SyncStop('The files or the server keep changing while this runs. Run `os sync` again when they are settled.');
        printInfo('Something changed while this ran, so it starts over.');
      }
    });
    if (!done) this.exit(1);
  }
}

/** `open` when somebody has to settle something, and `declined` when somebody answered no. */
type End = 'done' | 'open' | 'declined';

async function pullAll(sessions: readonly SyncSession[], yes: boolean): Promise<End> {
  let settled = true;
  for (const session of sessions) {
    const { id, server, folder, state } = session;
    if (!await server.package(id)) {
      if (!folder) throw new SyncStop(`There is no package '${id}', neither in packages/ nor on ${server.url}.`);
      // In another database it was never there, and the push creates it.
      if (state?.entry !== undefined && await server.holdsEntry(state.entry)) {
        throw new SyncStop(`Somebody deleted the package '${id}' on ${server.url}.`, [`Delete packages/${id} too, or create the package there again with \`os push ${id}\`.`]);
      }
      continue;
    }
    const pulled = await pullPackage(session, { yes, replace: false, bringBack: false });
    if (!pulled) return 'declined';
    const { wentBack } = pulled;
    const unpushed = pulled.unpushed.flatMap(({ what, differences }) => {
      const back = wentBack.find((found) => found.what === what);
      const others = differences.filter((line) => !back?.differences.includes(line));
      return back && others.length === 0 ? [] : [{ what, differences: others }];
    });
    if (unpushed.length > 0) {
      printInfo(`Changed here, and not on ${server.url} yet:`);
      sayUnpushed(unpushed);
    }
    if (wentBack.length > 0) {
      printWarning(`These files went back to an older version, so sending them would undo what was changed on ${server.url} after it:`);
      sayUnpushed(wentBack);
      printInfo(`Which one counts is a person's to say: \`os pull ${id}\` brings the change into the files again, \`os push ${id}\` undoes it on the server.`);
    }
    settled &&= [pulled.unpulled, pulled.conflicts, pulled.edited, pulled.notes, wentBack].every((found) => found.length === 0);
  }
  if (!settled) {
    printInfo('Nothing was sent. Settle what is listed above, then run `os sync` again.');
    return 'open';
  }
  for (const session of sessions) {
    if (!sameFolder(readFolder(session.packageDir), session.folder)) Object.assign(session, await readLocalPackage(session.projectRoot, session.id));
  }
  return 'done';
}

/** `moved` when the files or the server are not as they were read any more, and the run has to start over. */
async function pushAll(sessions: readonly SyncSession[], flags: Parameters<typeof pushPackage>[1]): Promise<End | 'moved'> {
  let end: End = 'done';
  for (const session of sessions) {
    try {
      const pushed = await pushPackage(session, flags);
      if (pushed === 'declined') return end === 'done' ? pushed : end;
      if (pushed === 'stopped') return 'open';
      // It is published, so what depends on it can follow.
      if (pushed === 'undeleted') end = 'open';
    } catch (error) {
      if (error instanceof MovedStop) return 'moved';
      throw error;
    }
  }
  if (sessions.some(({ packageDir, folder }) => !sameFolder(readFolder(packageDir), folder))) return 'moved';
  if (end === 'done') for (const { id, server } of sessions) printSuccess(`packages/${id} and ${server.url} hold the same`);
  return end;
}

/** Each package after those that its manifest depends on. */
function inOrder(sessions: readonly SyncSession[]): SyncSession[] {
  const ordered: SyncSession[] = [];
  const seen = new Set<SyncSession>();
  const visit = (session: SyncSession): void => {
    if (seen.has(session)) return;
    seen.add(session);
    const needs = (session.source?.manifest.value.dependencies ?? {}) as Record<string, unknown>;
    for (const other of sessions) if (other.id in needs) visit(other);
    ordered.push(session);
  };
  sessions.forEach(visit);
  return ordered;
}
