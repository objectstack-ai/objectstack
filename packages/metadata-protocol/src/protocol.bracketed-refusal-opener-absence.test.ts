// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * THE PIN: no refusal this package raises opens with a bracketed lowercase tag.
 *
 * Every refusal `ObjectStackProtocolImplementation` and `SysMetadataRepository`
 * raised used to open with a `[lower_snake]` tag that was the restatement of the
 * `code` the very same throw declared — `[no_draft]` in front of `NO_DRAFT`,
 * `[item_locked]` in front of `ITEM_LOCKED`, and so on for the whole family.
 * The runtime authoring gate (`runtime-authoring-gate.ts`) is the third
 * producer: its one refusal opened with `[invalid_metadata]` in front of its own
 * `INVALID_METADATA` / 422, the same shape, and reached `dist` the same way.
 *
 * They were not invisible. `withoutDeclaredCodePrefix`
 * (`packages/rest/src/error-response.ts`) strips a leading restatement only when
 * the message opens with the producer's declared code followed by a colon
 * (`INVALID_REQUEST: …`). The bracketed lowercase spelling matches neither the
 * casing nor the separator, so it was never stripped and reached the caller in
 * `error.message` — the repo's own de-duplication mechanism existed and did not
 * fire here.
 *
 * The maintainer ruling of 2026-08-29 on the `/data` door shipping `FORBIDDEN:`
 * in front of a localized refusal is ONE envelope semantics: `error` is HUMAN
 * LANGUAGE, `code` is the MACHINE TOKEN, and a prefix is removed *because* the
 * same fact already rides the `code` axis. Each of these tags met that condition
 * by construction, so all of them are gone.
 *
 * ## Why this pin is written as an ABSENCE, over SOURCE
 *
 * Nothing else notices the tag coming back. The per-refusal pins elsewhere in
 * this package assert the prose a given door answers, so one re-introduced tag
 * reds exactly one of them and a newly-written refusal reds none — and a new
 * refusal copied from a neighbouring producer is precisely how the idiom spread
 * in the first place. Reading the source covers every throw site in every
 * producer file, including ones no test can provoke.
 *
 * ⚠️ A scan that matches nothing passes for free, so the family floor below is
 * part of the pin: the scanner must still be finding refusals to have an opinion
 * about. Without it, moving every `throw` out of these files would green this
 * file rather than red it.
 *
 * ⛔ Two bracketed vocabularies in this package are NOT this family and are
 * deliberately untouched, because neither restates a declared `code`:
 * `path [zod code]` locators inside `metadataIssueHeadline`'s issue list, and
 * the `[rule]` locators the author-time gate composes. They name WHICH finding,
 * which is a fact the envelope carries nowhere else.
 */

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { ObjectStackProtocolImplementation } from './protocol.js';
import {
  PLATFORM_SCHEDULE_CREATE_RECORD_ORG_MISSING,
  evaluateRuntimeAuthoringGate,
} from './runtime-authoring-gate.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The producers the ruling was applied to, each with its REFUSAL FLOOR: the
 * minimum `new Error(` count the scan must still see in that file for its
 * silence to mean anything.
 *
 * ⚠️ Per file, not one shared number. `runtime-authoring-gate.ts` constructs
 * exactly one error — its 422 — so the floor of 5 the first two producers
 * carry would red it for being small rather than for being wrong, and a
 * shared floor of 1 would let either large producer lose nearly every throw
 * site before this pin noticed.
 */
const PRODUCERS: Readonly<Record<string, number>> = {
  // [#30147] 3: three of its throw sites moved to the two modules below.
  // [#30020] 2: `publishPackageDrafts`' throw site moved to its facet below.
  'protocol.ts': 2,
  // [#30020] The history and publish facet, which `publishPackageDrafts`' body
  // (and its throw site) joined when the codemod's members pass moved it out of
  // `protocol.ts`; the floor is the module's `new Error(` count after that move.
  'protocol-history-and-publish.ts': 4,
  // [#30147] The write gates' and the registry hydration's refusals, moved out
  // of `protocol.ts` by the codemod's members pass into modules it had split
  // out before; the floor is each module's `new Error(` count after that move.
  'protocol-write-gates.ts': 4,
  'protocol-registry-hydration.ts': 4,
  // The bulk data writes, moved out of `protocol.ts` whole: their throw sites
  // are still this family's, so the scan follows them. The floor is the
  // module's own `new Error(` count when it was split out.
  'protocol-batch-data.ts': 4,
  // The query validation, moved out of `protocol.ts` whole on the same terms.
  'protocol-query-validation.ts': 17,
  // [#43835] The nested-projection refusal, beside it.
  'protocol-expand-projections.ts': 1,
  // The lock gate and the OCC write addresses, moved out of `protocol.ts` whole
  // on the same terms.
  'protocol-lock-version-gates.ts': 4,
  // The save door's refusals, moved out of `protocol.ts` whole on the same terms.
  'protocol-save-door-refusals.ts': 5,
  // Package install and update, moved out of `protocol.ts` whole on the same terms.
  'protocol-package-install.ts': 3,
  // The served lock state and the stored-row decline, moved out of `protocol.ts`
  // whole on the same terms.
  'protocol-lock-state.ts': 1,
  // The publish backfill pair, moved out of `protocol.ts` whole on the same
  // terms.
  'protocol-publish-backfill.ts': 3,
  // The package door's save refusal, moved out of `protocol.ts` whole on the
  // same terms.
  'protocol-packaged-base-refusal.ts': 1,
  // [#25467 cut 33] The named-base rule and the app package-id key, the `/meta`
  // mint door's refusal, the MetadataService 503 and the overlay-index DDL
  // probe, moved out of `protocol.ts` whole on the same terms.
  'protocol-package-scope.ts': 2,
  'protocol-unmintable-meta-type.ts': 1,
  'protocol-loud-degradations.ts': 1,
  'protocol-overlay-index.ts': 1,
  // [#25467 cut 35] The package uninstall verb and the unmanaged-import
  // rollback, moved out of `protocol.ts` whole on the same terms.
  'protocol-package-uninstall.ts': 2,
  'protocol-unmanaged-import.ts': 1,
  'sys-metadata-repository.ts': 5,
  'runtime-authoring-gate.ts': 1,
};

/**
 * A string literal whose FIRST characters are a bracketed tag — the shape
 * `withoutDeclaredCodePrefix` cannot strip, in all three spellings it was
 * found in.
 *
 * ⚠️ The INTERPOLATED arm is not thoroughness for its own sake. One site wrote
 * its opener as `[${code}]` from the same variable it assigned to `err.code` a
 * few lines down — the most redundant member of the whole family, and the one
 * every grep for a literal tag walked straight past. A detector that reads only
 * literals would let exactly that shape back in.
 */
const TAGGED_OPENER = /(`|')\[(?:([A-Za-z][A-Za-z0-9_]*)\]|\$\{([^}]*))/;

/**
 * The bracketed openers that are NOT this family, by name.
 *
 * Both are LOGGER subsystem prefixes on log lines — they say which component is
 * speaking into a shared stream, a fact no envelope carries because a log line
 * has no envelope. Neither restates a declared `code`, and neither is addressed
 * to a caller.
 *
 * ⚠️ Declared by name rather than by a "looks like a log" heuristic: a new
 * vocabulary should red this pin and be argued, which is the ratchet. Adding a
 * refusal tag here instead of removing it is ⛔ the one edit this list must
 * never absorb.
 */
const NON_REFUSAL_PREFIXES = new Set(['Protocol', 'SysMetadataRepository']);

/**
 * The INTERPOLATED bracket that is NOT this family, by the expression it
 * interpolates.
 *
 * `advisory.rule` is the `[rule]` locator the author-time gate composes on its
 * advisory log line: it opens a continuation literal in the middle of that
 * line, after the `[Protocol]` prefix, and names WHICH rule produced the
 * finding. That is the `[rule]`-locator vocabulary the header above already
 * declares out of scope — it restates no declared `code`, and no throw sits
 * beside it. The line-based scan cannot tell a mid-message continuation from
 * an opener, so the exemption is spelled here rather than inferred.
 *
 * ⚠️ Keyed on the exact expression, never on "anything interpolated": the
 * interpolated arm exists because an opener written as `[${code}]` from the
 * throw's own `code` variable is the most redundant member of the family.
 * ⛔ Never add an expression here that holds a declared error code.
 */
const NON_REFUSAL_LOCATORS = new Set(['advisory.rule']);

function scan(file: string): { openers: string[]; refusals: number } {
  const lines = readFileSync(join(HERE, file), 'utf8').split('\n');
  const openers: string[] = [];
  let refusals = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    refusals += line.split('new Error(').length - 1;
    // Prose ABOUT a refusal is not a refusal: comments may name a code freely.
    if (trimmed.startsWith('*') || trimmed.startsWith('//') || trimmed.startsWith('/*')) continue;
    const m = TAGGED_OPENER.exec(line);
    // The bracket must open the literal, not merely appear inside it.
    if (!m || line[m.index + 1] !== '[') continue;
    if (m[2] !== undefined && NON_REFUSAL_PREFIXES.has(m[2])) continue;
    if (m[3] !== undefined && NON_REFUSAL_LOCATORS.has(m[3].trim())) continue;
    openers.push(`${file}:${i + 1}  ${trimmed.slice(0, 100)}`);
  }
  return { openers, refusals };
}

describe('refusal messages open with prose, never with a bracketed restatement of their own code', () => {
  it.each(Object.entries(PRODUCERS))('%s raises no message opening with a bracketed lowercase tag', (file, floor) => {
    const { openers, refusals } = scan(file);

    // THE FLOOR — the scan has to still be looking at refusals for its silence
    // to mean anything. A `new Error(` count, not a total of matched openers:
    // the quantity this pin is about is zero, so it can never be its own floor.
    expect(
      refusals,
      `${file} no longer constructs errors here — this pin is scanning the wrong file`,
    ).toBeGreaterThanOrEqual(floor);

    expect(
      openers,
      `these refusals open with a tag restating their own declared code:\n${openers.join('\n')}`,
    ).toEqual([]);
  });

  it('the whole family is covered — the producers together still raise the refusals this pin is about', () => {
    const total = Object.keys(PRODUCERS).reduce((n, f) => n + scan(f).refusals, 0);
    expect(total).toBeGreaterThanOrEqual(30);
  });
});

describe('the refusal a caller actually receives', () => {
  /** The envelope guards below refuse before any engine call, so none is needed. */
  function protocol() {
    return new ObjectStackProtocolImplementation({
      registry: { getObject: () => undefined },
      findOne: vi.fn(async () => null),
    } as any);
  }

  async function refusalFrom(run: () => Promise<unknown>): Promise<any> {
    try {
      await run();
    } catch (e) {
      return e;
    }
    throw new Error('expected a refusal, got a resolved call');
  }

  it('carries the token on `code` and opens with the sentence — `INVALID_REQUEST`', async () => {
    const err = await refusalFrom(() => (protocol() as any).saveMetaItem({ type: 'view', name: 'task_list' }));

    // The machine axis is unchanged: this change moved nothing off it.
    expect(err.code).toBe('INVALID_REQUEST');
    expect(err.status).toBe(400);

    // …and the human axis opens with the human sentence. Asserted as an absence
    // AND as the prose that opens instead, so the pin cannot go green by the
    // message becoming empty or generic.
    expect(err.message.startsWith('['), `message opens with a tag: ${err.message.slice(0, 48)}`).toBe(false);
    expect(err.message).not.toContain('[invalid_request]');
    expect(err.message).toContain("saveMetaItem requires an 'item' body for 'view/task_list'");
  });

  it('carries the token on `code` and opens with the sentence — the rollback envelope guard', async () => {
    const err = await refusalFrom(
      () => (protocol() as any).rollbackMetaItem({ type: 'view', name: 'task_list', toVersion: 0 }),
    );

    expect(err.code).toBe('INVALID_REQUEST');
    expect(err.status).toBe(400);
    expect(err.message.startsWith('['), `message opens with a tag: ${err.message.slice(0, 48)}`).toBe(false);
    expect(err.message).toContain("rollbackMetaItem requires a positive integer 'toVersion'");
  });

  it('carries the token on `code` and opens with the sentence — the author-time gate `INVALID_METADATA`', () => {
    // A schedule-triggered, platform-level flow that creates rows naming no
    // organization, on a deployment that walls organizations: the gate-local
    // refusal, which needs no engine and no registry to fire.
    const { error: err } = evaluateRuntimeAuthoringGate({
      type: 'flow',
      name: 'nightly_sweep',
      state: 'active',
      orgWallEnforced: true,
      body: {
        name: 'nightly_sweep',
        label: 'Nightly Sweep',
        type: 'schedule',
        status: 'active',
        runAs: 'system',
        nodes: [
          { id: 'start', type: 'start', label: 'Start', config: { schedule: '0 1 * * *' } },
          {
            id: 'log',
            type: 'create_record',
            label: 'Write sweep log',
            config: { objectName: 'sweep_log', fields: { note: 'swept' } },
          },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'log' }],
      },
    }) as { error: any };

    expect(err, 'the gate let a refused publish through — nothing to assert on').not.toBeNull();
    expect(err.code).toBe('INVALID_METADATA');
    expect(err.status).toBe(422);
    expect(err.message.startsWith('['), `message opens with a tag: ${err.message.slice(0, 48)}`).toBe(false);
    expect(err.message).not.toContain('[invalid_metadata]');
    expect(err.message).toMatch(/^flow\/nightly_sweep failed author-time validation: \d+ issues? — /);
    // The `[rule]` locator is NOT this family and stays in the sentence.
    expect(err.message).toContain(`[${PLATFORM_SCHEDULE_CREATE_RECORD_ORG_MISSING}]`);
  });
});
