// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `objectstack push [ID]` — send a syncable package's files to a running
 * server and publish them there (ADR-0171 D5).
 */

import { Command, Flags } from '@oclif/core';
import { printError, printInfo, printStep, printSuccess, printWarning } from '../utils/format.js';
import { quoted, setsOfNobody } from '../sync/access.js';
import { runSyncCommand } from '../sync/command.js';
import { itemKey, type StoredItem } from '../sync/documents.js';
import { writePushedMaps } from '../sync/logic.js';
import type { Document } from '../sync/package-source.js';
import { MOVED, MovedStop, PushStop, adoptDrafts, planPush, sendPush, type Refusal } from '../sync/push.js';
import { SyncStop, confirmed, dataLossFlag, judgeLogicTypes, lastSync, noteUnfinished, onlySyncablePackage, readServed, recordSync, syncArgs, syncFlags, type SyncSession } from '../sync/session.js';
import { hasScript } from '../sync/scripts.js';
import type { SyncServer } from '../sync/server.js';
import { startingPoint } from '../sync/starting-point.js';
import { syncedManifest } from '../sync/state.js';
import { sayFound, sayUnpushed } from './pull.js';

export default class Push extends Command {
  static override description =
    'Send the files of a syncable package (`packages/ID/`) to a running server and publish them there, all together or not at all. '
    + 'It stops when the server holds a change that was not pulled';

  static override examples = [
    '$ os push',
    '$ os push com.acme.leave',
    '$ os push com.acme.leave --url https://acme.example.com --token osk_...',
    '$ os push com.acme.leave --allow-data-loss object/leave_request',
  ];

  static override args = syncArgs;

  static override flags = {
    ...syncFlags,
    ...dataLossFlag,
    replace: Flags.boolean({
      description: 'Make the server equal to the files, discarding what only the server holds. Asks first',
      default: false,
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Push);
    const done = await runSyncCommand({ ...flags, title: 'Push', packages: (root) => [args.id ?? onlySyncablePackage(root)] }, async (open) => {
      const [session] = await open();
      const end = await pushPackage(session!, { yes: flags.yes, replace: flags.replace, allow: new Set(flags['allow-data-loss'] ?? []) });
      if (end === 'same') printSuccess(`${session!.server.url} already holds everything in packages/${session!.id}`);
      if (end === 'sent') printSuccess(`${session!.server.url} now holds packages/${session!.id}`);
      // Somebody answered no on purpose: not a failure.
      return end === 'same' || end === 'sent' || end === 'declined';
    });
    if (!done) this.exit(1);
  }
}

/**
 * How the push of a package ended: `same` when there was nothing to send,
 * `declined` when somebody answered no, `undeleted` when it is published and
 * something could not be deleted, `stopped` when it is not published, or
 * nobody knows.
 */
export type PushEnd = 'same' | 'sent' | 'declined' | 'undeleted' | 'stopped';

/** Sends one package. Throws {@link MovedStop} when the server is not as it was read, and another stop when there is nothing to try again for. */
export async function pushPackage(session: SyncSession, flags: { yes: boolean; replace: boolean; allow: ReadonlySet<string> }): Promise<PushEnd> {
  const { id, server, folder, stored: source, made, reader } = session;
  if (!folder || !source) throw new SyncStop(`There is no folder packages/${id} to push.`);
  let { served = null } = session;
  if (!served) {
    printStep(`Comparing packages/${id} with ${server.url}`);
    const held = await server.package(id);
    served = held && await readServed(session, held);
  }
  const last = served && await lastSync(session, served);
  // After a pull in the same run there is a record, and what the files went back behind is settled.
  const start = served && last && !session.served && !flags.replace && !last.elsewhere ? await startingPoint(session, served, last.state, false) : undefined;
  if (start?.found) sayFound();
  const state = (start ?? last)?.state ?? null;

  const plan = planPush({ id, source, state, served, elsewhere: last?.elsewhere, replace: flags.replace, allowDataLoss: flags.allow });
  const { adopted, stale, left } = await adoptDrafts(id, server, plan, served?.drafts ?? [], last?.unfinished);
  if (plan.lines.length === 0 && stale.length === 0) {
    recordSync(session, { items: plan.settled, manifest: syncedManifest(source.manifest.value), files: folder, entry: served?.entry });
    noteUnfinished(session, null);
    return 'same';
  }
  judgeLogicTypes(session);
  for (const remark of made?.remarks ?? []) printWarning(remark);
  const objects: string[] = [];
  for (const { type, name } of plan.remove) if (type === 'object' && !flags.allow.has(`object/${name}`) && !await server.hasNoRecords(name)) objects.push(name);
  if (objects.length > 0) {
    throw new PushStop('These objects are not in the files any more. Deleting one takes it out of the app and leaves its table and records in the database:',
      objects, `If that is meant, a person runs this on a terminal with ${objects.map((name) => `--allow-data-loss object/${name}`).join(' ')}.`);
  }

  console.log(`  On ${server.url} this will:`);
  for (const { type, name } of stale) console.log(`    take back the draft of ${type} '${name}' that an earlier push left`);
  for (const line of plan.lines) console.log(`    ${line}`);
  if (start && start.wentBack.length > 0) {
    printWarning('These files went back to an older version, so this undoes what was changed on the server after it:');
    sayUnpushed(start.wentBack);
  }
  for (const what of left) printInfo(`Not published by this push: ${what} has a draft that nobody published yet. It stays as it is.`);
  await sayWhatWillNotRun(server, plan.save.filter(hasScript));
  await sayFlowsWillNotRun(server, plan.save.filter(({ type }) => type === 'flow'));
  await saySetsOfNobody(server, source.docs.values());
  const allowed = [...plan.save, ...plan.remove].some((item) => flags.allow.has(itemKey(item)));
  if (!await confirmed('Go on?', server, { yes: flags.yes, always: flags.replace || allowed })) {
    printInfo('Stopped. Nothing was sent.');
    return 'declined';
  }

  // Before it sends: a push whose end nobody sees has its maps too.
  if (made) writePushedMaps(session.projectRoot, id, made);
  const outcome = await sendPush(plan, {
    id, server, reader, source, folder, state, served, adopted, stale, allowDataLoss: flags.allow,
    record: (next) => recordSync(session, next),
    note: (push) => noteUnfinished(session, push),
  });
  if (outcome.unknown) {
    printError(`It is not known whether these changes are live. ${outcome.unknown.message}`);
    for (const what of outcome.unknown.changes) console.log(`    ${what}`);
    printInfo('Run this again: it finds what is live, and takes over the drafts of this push that are still there.');
    return 'stopped';
  }
  if (outcome.refused) {
    const { reasons, undiscarded } = outcome.refused;
    const kept = plan.create ? '. The package itself was created' : plan.manifest ? '. The change of the manifest was made and stays' : '';
    if (reasons.every(({ message }) => message === MOVED)) throw new MovedStop(`The server changed while this ran, and no item of the package was published${kept}:`, reasons.map(({ what }) => what));
    printError(`The push was not published, and no item of the package changed${kept}:`);
    sayRefusals(id, reasons);
    if (undiscarded.length > 0) {
      printWarning('These drafts could not be taken back yet. The next push does it:');
      for (const line of undiscarded) console.log(`    ${line}`);
    }
    return 'stopped';
  }
  if (outcome.alsoPublished.length > 0) {
    printWarning(`${server.url} is older than this command and published these drafts too, though nobody asked for it:`);
    for (const what of outcome.alsoPublished) console.log(`    ${what}`);
  }
  for (const what of outcome.unregistered) printWarning(`${what} is published, and the server could not take it into use. Restart the server.`);
  if (plan.save.length > 0 && !outcome.commitId) printWarning('The server recorded no commit for this push, so it cannot be reverted in one step.');
  if (outcome.undeleted.length > 0) {
    printWarning('Published, but these could not be deleted. The next push tries again:');
    sayRefusals(id, outcome.undeleted);
    return 'undeleted';
  }
  return 'sent';
}

/** A server may be set to run no script that was not shipped with its own code. The push still goes on: it stores them. */
async function sayWhatWillNotRun(server: SyncServer, scripted: ReadonlyArray<Pick<StoredItem, 'type' | 'name'>>): Promise<void> {
  if (scripted.length === 0) return;
  const unrun = await server.unrunScripts();
  const kindOf = (type: string): 'hook' | 'action' | 'flow' => (type === 'hook' || type === 'flow' ? type : 'action');
  const kinds = (['hook', 'action', 'flow'] as const).filter((kind) => unrun.has(kind) && scripted.some(({ type }) => kindOf(type) === kind));
  if (kinds.length === 0) return;
  printWarning(`${server.url} runs no ${kinds.join(' or ')} script that comes from a push or from Studio. These are saved there, and their scripts will not run:`);
  for (const { type, name } of scripted) if (unrun.has(kindOf(type))) console.log(`    ${type} '${name}'`);
  printInfo(`Whoever runs that server decides this, with ${kinds.map((kind) => `OS_DISABLE_AUTHORED_${kind === 'flow' ? 'FLOW_SCRIPT' : kind.toUpperCase()}S`).join(' and ')}.`);
}

/** A server whose config does not ask for automation stores a flow, and nothing starts it. */
async function sayFlowsWillNotRun(server: SyncServer, flows: ReadonlyArray<Pick<StoredItem, 'name'>>): Promise<void> {
  if (flows.length === 0 || await server.runsFlows()) return;
  printWarning(`${server.url} runs no flows. These are saved there, and will not run:`);
  for (const { name } of flows) console.log(`    flow '${name}'`);
  printInfo("The config of that server turns flows on, with `requires: ['automation', 'triggers']`.");
}

/** The set may still come, with another package, so the push goes on. */
async function saySetsOfNobody(server: SyncServer, docs: Iterable<Document>): Promise<void> {
  const nobodys = await setsOfNobody(docs, () => server.permissionSets());
  if (nobodys.length === 0) return;
  printWarning(`Neither these files nor ${server.url} holds a permission set of this name, so it gives the holders of the position nothing:`);
  for (const { position, sets } of nobodys) console.log(`    position '${position}' names ${quoted(sets)}`);
}

function sayRefusals(id: string, refusals: readonly Refusal[]): void {
  for (const { what, file, message, details } of refusals) {
    console.log(`    ${what}${file ? ` (packages/${id}/${file})` : ''}: ${message}`);
    for (const line of details) console.log(`      ${line}`);
  }
}
