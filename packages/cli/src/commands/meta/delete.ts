// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { Args, Command, Flags } from '@oclif/core';
import type { DeleteMetaItemOptions } from '@objectstack/client';
import { printError, printSuccess, printWarning, emitJson, errorCodeFields } from '../../utils/format.js';
import { createApiClient, requireAuth } from '../../utils/api-client.js';
import { formatOutput } from '../../utils/output-formatter.js';

/**
 * [#13024] The refusal an EMPTY `--if-match` earns, before anything reaches
 * the door.
 *
 * The SDK deliberately OMITS the `If-Match` header for `''` — on that layer
 * the rule is right, because the door reads the header's PRESENCE as "pin this
 * reset", so an emitted empty header would pin against the empty string and
 * refuse a reset nobody asked to pin. At the CLI boundary the same rule is a
 * trap: `os meta delete view x --if-match "$VERSION"` with `VERSION` unset
 * expands to an empty argument, and inheriting the SDK's omission would run
 * the UNPINNED, last-write-wins reset while the operator reads their own
 * command line as pinned. That is precisely the silent destruction this card
 * exists to make unreachable, so the CLI refuses rather than degrades
 * (AGENTS.md "Absence must be loud" / prefer failing to falling back).
 *
 * Refusal only — the value is never rewritten. A non-empty token is forwarded
 * VERBATIM, because the version is opaque (`DeleteMetaItemOptions.ifMatch`:
 * "echo it verbatim, never parse it").
 */
export const EMPTY_IF_MATCH_REFUSAL =
  '--if-match needs the metadata version to pin the reset to, and was given an empty value. '
  + 'Echo the `version` a previous `os meta` save or publish resolved, or omit --if-match '
  + 'to accept the unpinned (last-write-wins) reset.';

/**
 * [#23350] The refusal an EMPTY `--package` earns, before anything reaches
 * the door — the `--if-match` rule above, for the same reason.
 *
 * The SDK sends nothing for `packageId: ''` (`DeleteMetaItemOptions.packageId`:
 * "`undefined` and `''` both send nothing"), and a delete that names no
 * package is not a refusal on every item: the door resolves it, removing the
 * row of the one package that holds the item, or the package-unbound row when
 * none does. So `os meta delete view x --package "$PKG"` with `PKG` unset would
 * remove whichever row that resolution picks while the operator reads their
 * command line as naming one package — and where the package they meant holds
 * no row, the named delete would have removed nothing. The CLI refuses rather
 * than degrades. A non-empty id is forwarded verbatim: the door, not this
 * command, decides what an id names.
 */
export const EMPTY_PACKAGE_DELETE_REFUSAL =
  '--package needs the id of the package whose row to delete, and was given an empty value. '
  + 'Name the package (for example com.acme.crm), or omit --package to delete the row '
  + 'the server resolves when the item belongs to one package.';

/**
 * [#13024] The `DeleteMetaItemOptions` bag this command's flags mean — the one
 * place the CLI decides what goes on the wire.
 *
 * Exported so the both-twins claim can be MEASURED rather than asserted: the
 * SDK carries two textually identical `deleteItem` declarations (unscoped and
 * environment-scoped), the trap #11713 records is a fix landing on one of a
 * pair, and a bag built inside `run()` could only ever be driven through the
 * one twin this command happens to call. Driving THIS value through both is
 * what makes "identical through both" a reading.
 *
 * Returns `undefined` — never `{}` — when no flag is set, so an ordinary
 * `os meta delete <type> <name>` hands the SDK the same argument list it has
 * always handed it and the request stays byte-identical.
 *
 * The reset door (`DELETE /meta/:type/:name`) reads these carriers: the
 * `If-Match` header and the `state`, `package`, `dropStorage` and `member`
 * query parameters (`META_ITEM_RESET_PARAMS` in `@objectstack/rest` is the
 * query half). This command sends the first three, each from its own flag:
 * `--if-match`, `--draft` and `--package` (#23350). The other two get no flag:
 *
 * ⛔ `?dropStorage` is NOT here and gets no flag, on purpose (commit cf71d73f8):
 * it ADDS destructive reach (it drops the object's physical table), no caller
 * was measured needing it, and the door's repeated-parameter refusal exists
 * because of that destructiveness. Publishing it from the CLI would reverse
 * that ruling from the layer above.
 *
 * `?member` (one member of a bundled type) gets no flag because
 * `DeleteMetaItemOptions` declares no member for it, and this command sends
 * only what the SDK bag carries.
 */
export function metaDeleteOptions(flags: {
  'if-match'?: string;
  draft?: boolean;
  package?: string;
}): DeleteMetaItemOptions | undefined {
  const pin = flags['if-match'];
  if (pin !== undefined && pin.trim() === '') {
    throw new Error(EMPTY_IF_MATCH_REFUSAL);
  }
  const packageId = flags.package;
  if (packageId !== undefined && packageId.trim() === '') {
    throw new Error(EMPTY_PACKAGE_DELETE_REFUSAL);
  }
  const options: DeleteMetaItemOptions = {};
  if (pin !== undefined) options.ifMatch = pin;
  // `state: 'active'` is never sent: it is the door's default said out loud,
  // and the SDK drops it. The flag is therefore a boolean, matching every
  // other binary opt-in in this CLI.
  if (flags.draft) options.state = 'draft';
  // [#23350] Verbatim, as the SDK takes it: `packageId` → `?package=`.
  if (packageId !== undefined) options.packageId = packageId;
  return Object.keys(options).length > 0 ? options : undefined;
}

/**
 * [#23479] The human line for a reset the door answered `reset: false` — the
 * delete's address held no row, so nothing was removed.
 *
 * Each sentence claims only what the door's own no-op receipt claims for the
 * address this command sent: nothing to delete; with `--package P`, that P
 * holds no row of the item — no pending draft, under `--draft`. It names no
 * cause the command did not read: not "already at artifact default", and not
 * which package holds the row instead. The package id is quoted verbatim, as
 * it was sent.
 */
function noOpLine(ref: string, flags: { draft?: boolean; package?: string }): string {
  const pkg = flags.package;
  if (flags.draft) {
    return pkg !== undefined
      ? `Nothing discarded: package '${pkg}' holds no pending draft of ${ref}`
      : `Nothing discarded: ${ref} has no pending draft`;
  }
  return pkg !== undefined
    ? `Nothing deleted: package '${pkg}' holds no row of ${ref}`
    : `Nothing deleted: ${ref} — the server found nothing to delete`;
}

export default class MetaDelete extends Command {
  static override description = 'Delete a metadata item';

  static override examples = [
    '$ os meta delete object my_custom_object',
    '$ os meta delete plugin my-plugin',
    '$ os meta delete object my_custom_object --format json',
    '$ os meta delete view shared_grid --if-match "$VERSION"',
    '$ os meta delete view shared_grid --draft',
    '$ os meta delete view shared_grid --package com.acme.crm',
  ];

  static override args = {
    type: Args.string({
      description: 'Metadata type',
      required: true,
    }),
    name: Args.string({
      description: 'Item name (snake_case)',
      required: true,
    }),
  };

  static override flags = {
    url: Flags.string({
      char: 'u',
      description: 'Server URL',
      env: 'OS_CLOUD_URL',
    }),
    token: Flags.string({
      char: 't',
      description: 'Authentication token',
      env: 'OS_TOKEN',
    }),
    format: Flags.string({
      char: 'f',
      description: 'Output format',
      options: ['json', 'table', 'yaml'],
      default: 'table',
    }),
    // [#13024] The ADR-0008 optimistic-concurrency pin. A string flag because
    // it carries an opaque token, like every other value-bearing flag here.
    'if-match': Flags.string({
      description:
        'Pin the reset to the version you last read (ADR-0008). Echo the `version` a previous '
        + 'save or publish resolved and a concurrent edit is refused with 409 metadata_conflict '
        + 'instead of being silently destroyed. Unpinned, this command is last-write-wins.',
    }),
    // [#13024] BOOLEAN, not `--state <active|draft>`, and the choice is the
    // CLI's own convention rather than a preference. Every value-listing flag
    // in `packages/cli/src/commands` (`--format`, `--visibility`,
    // `--log-level`, `--package-manager`, `--observability`) enumerates THREE
    // or more members with a meaningful non-boolean default; there is no
    // two-valued `options: [...]` flag anywhere in the tree. Binary opt-ins
    // that default off are `Flags.boolean` throughout (`--dry-run`, `--apply`,
    // `--strict`, `--pre-release`, `--submit`, `--fresh`, `--step`). And the
    // carrier itself is binary by construction: `state?: 'active' | 'draft'`
    // where `'active'` deliberately sends NOTHING, so `--state active` would
    // be a spelling with no effect on the wire — a boolean wearing a costume.
    draft: Flags.boolean({
      description:
        'Discard ONLY the pending draft overlay, leaving the published overlay serving. '
        + 'Without it the reset is the full one and drops the published overlay too.',
      default: false,
    }),
    // [#23350] The package whose row the delete removes, forwarded verbatim as
    // `DeleteMetaItemOptions.packageId` (`?package=`). It is the remedy the
    // door's `409 RESOURCE_CONFLICT` prescribes for an item two packages hold.
    package: Flags.string({
      description:
        'Delete only the row of this package (a package id, e.g. com.acme.crm). Required when '
        + 'two or more packages hold the item: without it the server refuses with 409 '
        + 'RESOURCE_CONFLICT and names the packages. Other packages\' rows are left in place. '
        + 'When the package ships the item and stores no row of it, the environment\'s own '
        + 'customization of the item is removed, if that is what the package\'s address serves. '
        + 'Not where the same delete without --package is refused with 403 NOT_OVERRIDABLE: that '
        + 'refusal names the way to remove the customization, where there is one.',
    }),
  };

  async run(): Promise<void> {
    const { args, flags } = await this.parse(MetaDelete);

    try {
      // FIRST — before the client exists and before anything can reach the
      // network. A malformed pin must not run the destructive default while
      // the operator's command line reads as pinned.
      const options = metaDeleteOptions(flags);

      const { client, token } = await createApiClient({
        url: flags.url,
        token: flags.token,
      });

      requireAuth(token);

      const result = await client.meta.deleteItem(args.type, args.name, options);

      // [#13023] `deleted` is THIS COMMAND's output key; its value is the reset
      // door's `DeleteMetaItemResponse.reset`. Two different booleans live in
      // this payload and must not be conflated — the top-level `success` is the
      // CLI envelope's "the command completed", while `deleted` reports whether
      // a customization overlay row actually went away (`reset: false` means
      // none existed and the item was already at its artifact default). This
      // read was `result.deleted` until now — a key no branch of the door has
      // ever sent, so it evaluated to `undefined` and `JSON.stringify` /
      // `yaml.stringify` dropped it: the key this command has always declared
      // never appeared in a single run. Exactly the treatment #5638 gave the
      // sibling `os data delete`, one door over.
      if (flags.format === 'json') {
        await formatOutput({ success: true, type: args.type, name: args.name, deleted: result.reset }, 'json');
      } else if (flags.format === 'yaml') {
        await formatOutput({ success: true, type: args.type, name: args.name, deleted: result.reset }, 'yaml');
      } else {
        const ref = `${args.type}/${args.name}`;
        // [#23479] The human arm reads the SAME `result.reset` the two machine
        // arms lower into `deleted` above. It used to print its success
        // sentence unconditionally, so `os meta delete view nothing_here`
        // printed "✓ Metadata deleted" on the run whose `--format json` said
        // `deleted: false` — one call, two opposite facts, depending only on
        // `--format`. The sibling `os data delete` arm had the same defect
        // and took the same fix (#19413).
        //
        // Read as `=== false`, NOT as falsiness: `false` is the door's
        // positive "the delete's address held no row" (see
        // `DeleteMetaItemResponseSchema`), while an absent flag is no signal,
        // and turning no signal into "nothing deleted" would deny a deletion
        // that really happened.
        //
        // The exit code does NOT move, on either value. The machine arms
        // publish `success: true` (the command completed) beside
        // `deleted: false` and exit `0`: that is the no-op exit this command
        // already declares. Moving only this arm off `0` would re-create the
        // disagreement one layer down; moving all three would narrow a
        // published CLI accept set. `delete-noop-line.test.ts` pins both.
        if (result.reset === false) {
          printWarning(noOpLine(ref, flags));
        } else {
          // [#13024] `--draft` discards the pending draft and leaves the
          // published overlay serving, so the full-reset sentence would be a
          // false report of what just happened — on the run where the
          // operator deliberately chose the narrower verb.
          printSuccess(
            flags.draft
              ? `Pending draft discarded: ${ref}`
              : `Metadata deleted: ${ref}`,
          );
        }
      }
    } catch (error: any) {
      if (flags.format === 'json') {
        await emitJson({
          success: false,
          error: error.message,
          ...errorCodeFields(error),
        });
        this.exit(1);
      }
      printError(error.message || String(error));
      this.exit(1);
    }
  }
}
