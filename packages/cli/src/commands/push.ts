// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `objectstack push [ID]` — send a syncable package's files to a running
 * server and publish them there (ADR-0171 D5).
 */

import { Command, Flags } from '@oclif/core';
import { isExitSignal, printError, printHeader, printInfo, printStep, printSuccess, printWarning } from '../utils/format.js';
import { quoted, setsOfNobody } from '../sync/access.js';
import { itemKey, type StoredItem } from '../sync/documents.js';
import { writePushedMaps } from '../sync/logic.js';
import type { Document } from '../sync/package-source.js';
import { PushStop, adoptDrafts, planPush, sendPush, type Refusal } from '../sync/push.js';
import { SyncStop, confirmed, judgeLogicTypes, lastSync, openSyncSession, readServed, recordSync, settleProjectServer, syncArgs, syncFlags, type SyncSession } from '../sync/session.js';
import { hasScript } from '../sync/scripts.js';
import type { SyncServer } from '../sync/server.js';
import { noteUnfinishedPush, syncedManifest } from '../sync/state.js';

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
    'allow-data-loss': Flags.string({
      description: 'Let this item change although data would be lost or hidden, or delete this object: TYPE/NAME, as the refusal prints it. Repeat it for more items',
      multiple: true,
    }),
    replace: Flags.boolean({
      description: 'Make the server equal to the files, discarding what only the server holds. Asks first',
      default: false,
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(Push);
    printHeader('Push');
    try {
      const session = await openSyncSession(process.cwd(), { id: args.id, url: flags.url, token: flags.token });
      if (session.passedOver) printInfo(session.passedOver);
      const done = await this.push(session, { yes: flags.yes, replace: flags.replace, allow: new Set(flags['allow-data-loss'] ?? []) });
      const line = settleProjectServer(session);
      if (line) printInfo(line);
      if (!done) this.exit(1);
    } catch (error) {
      if (isExitSignal(error)) throw error;
      printError((error as Error).message);
      if (error instanceof SyncStop) for (const line of error.details) console.log(`    ${line}`);
      if (error instanceof PushStop) {
        for (const line of error.reasons) console.log(`    ${line}`);
        if (error.remedy) printInfo(error.remedy);
      }
      this.exit(1);
    }
  }

  /** Resolves false when something the files say is not on the server. */
  private async push(session: SyncSession, flags: { yes: boolean; replace: boolean; allow: ReadonlySet<string> }): Promise<boolean> {
    const { id, server, folder, stored: source, made, reader, stateFile } = session;
    if (!folder || !source) throw new SyncStop(`There is no folder packages/${id} to push.`);
    judgeLogicTypes(session);
    for (const remark of made?.remarks ?? []) printWarning(remark);
    printStep(`Comparing packages/${id} with ${server.url}`);
    const held = await server.package(id);
    const served = held && await readServed(session, held);
    const last = served && await lastSync(session, served);
    const state = last?.state ?? null;

    const plan = planPush({ id, source, state, served, elsewhere: last?.elsewhere, replace: flags.replace, allowDataLoss: flags.allow });
    const { adopted, stale, left } = await adoptDrafts(id, server, plan, served?.drafts ?? [], last?.unfinished);
    if (plan.lines.length === 0 && stale.length === 0) {
      recordSync(session, { items: plan.settled, manifest: syncedManifest(source.manifest.value), files: folder, entry: served?.entry });
      noteUnfinishedPush(stateFile, null);
      printSuccess(`${server.url} already holds everything in packages/${id}`);
      return true;
    }
    const objects = plan.remove.filter((item) => item.type === 'object' && !flags.allow.has(`object/${item.name}`));
    if (objects.length > 0) {
      throw new PushStop('These objects are not in the files any more. Deleting one takes it out of the app and leaves its table and records in the database:',
        objects.map((item) => item.name), `To delete them, pass ${objects.map((item) => `--allow-data-loss object/${item.name}`).join(' ')}.`);
    }

    console.log(`  On ${server.url} this will:`);
    for (const { type, name } of stale) console.log(`    take back the draft of ${type} '${name}' that an earlier push left`);
    for (const line of plan.lines) console.log(`    ${line}`);
    for (const what of left) printInfo(`Not published by this push: ${what} has a draft that nobody published yet. It stays as it is.`);
    await this.sayWhatWillNotRun(server, plan.save.filter(hasScript));
    await this.sayFlowsWillNotRun(server, plan.save.filter(({ type }) => type === 'flow'));
    await this.saySetsOfNobody(server, source.docs.values());
    const allowed = [...plan.save, ...plan.remove].some((item) => flags.allow.has(itemKey(item)));
    if (!await confirmed('Go on?', server, { yes: flags.yes, always: flags.replace || allowed })) {
      // Somebody answered no on purpose: not a failure.
      printInfo('Stopped. Nothing was changed.');
      return true;
    }

    // Before it sends: a push whose end nobody sees has its maps too.
    if (made) writePushedMaps(session.projectRoot, id, made);
    const outcome = await sendPush(plan, {
      id, server, reader, source, folder, state, served, adopted, stale, allowDataLoss: flags.allow,
      record: (next) => recordSync(session, next),
      note: (push) => noteUnfinishedPush(stateFile, push),
    });
    if (outcome.unknown) {
      printError(`It is not known whether these changes are live. ${outcome.unknown.message}`);
      for (const what of outcome.unknown.changes) console.log(`    ${what}`);
      printInfo('Push again: it finds what is live, and takes over the drafts of this push that are still there.');
      return false;
    }
    if (outcome.refused) {
      const kept = plan.create ? '. The package itself was created' : plan.manifest ? '. The change of the manifest was made and stays' : '';
      printError(`The push was not published, and no item of the package changed${kept}:`);
      this.refusals(id, outcome.refused.reasons);
      if (outcome.refused.undiscarded.length > 0) {
        printWarning('These drafts could not be taken back yet. The next push does it:');
        for (const line of outcome.refused.undiscarded) console.log(`    ${line}`);
      }
      return false;
    }
    if (outcome.alsoPublished.length > 0) {
      printWarning(`${server.url} is older than this command and published these drafts too, though nobody asked for it:`);
      for (const what of outcome.alsoPublished) console.log(`    ${what}`);
    }
    for (const what of outcome.unregistered) printWarning(`${what} is published, and the server could not take it into use. Restart the server.`);
    if (plan.save.length > 0 && !outcome.commitId) printWarning('The server recorded no commit for this push, so it cannot be reverted in one step.');
    if (outcome.undeleted.length > 0) {
      printWarning('Published, but these could not be deleted. The next push tries again:');
      this.refusals(id, outcome.undeleted);
      return false;
    }
    printSuccess(`${server.url} now holds packages/${id}`);
    return true;
  }

  /** A server may be set to run no script that was not shipped with its own code. The push still goes on: it stores them. */
  private async sayWhatWillNotRun(server: SyncServer, scripted: ReadonlyArray<Pick<StoredItem, 'type' | 'name'>>): Promise<void> {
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
  private async sayFlowsWillNotRun(server: SyncServer, flows: ReadonlyArray<Pick<StoredItem, 'name'>>): Promise<void> {
    if (flows.length === 0 || await server.runsFlows()) return;
    printWarning(`${server.url} runs no flows. These are saved there, and will not run:`);
    for (const { name } of flows) console.log(`    flow '${name}'`);
    printInfo("The config of that server turns flows on, with `requires: ['automation', 'triggers']`.");
  }

  /** The set may still come, with another package, so the push goes on. */
  private async saySetsOfNobody(server: SyncServer, docs: Iterable<Document>): Promise<void> {
    const nobodys = await setsOfNobody(docs, () => server.permissionSets());
    if (nobodys.length === 0) return;
    printWarning(`Neither these files nor ${server.url} holds a permission set of this name, so it gives the holders of the position nothing:`);
    for (const { position, sets } of nobodys) console.log(`    position '${position}' names ${quoted(sets)}`);
  }

  private refusals(id: string, refusals: readonly Refusal[]): void {
    for (const { what, file, message, details } of refusals) {
      console.log(`    ${what}${file ? ` (packages/${id}/${file})` : ''}: ${message}`);
      for (const line of details) console.log(`      ${line}`);
    }
  }
}
