/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The post-save advisory affordance (objectui#4133).
 *
 * The save SUCCEEDED, so the whole point of these pins is the tier: the
 * findings land on the WARNING channel and never the error one. A successful
 * save that reads as a failure is the specific defect this surface must not
 * ship — the card says so, and the sibling write-warning toast
 * (`writeWarningToast.ts`) learned the same lesson at objectui#3484 point B.
 *
 * The sink is handed over rather than mocked, exactly as its sibling does, so
 * nothing here depends on vitest project isolation.
 */

import { describe, it, expect, vi } from 'vitest';
import type { MetadataSaveAdvisoryEvent } from '@object-ui/data-objectstack';
import {
  emitSaveAdvisories,
  settleHeldAdvisories,
  withAdvisoriesHeldPerItem,
  withExpectedAdvisory,
  withHeldSaveAdvisories,
  type TranslateFn,
} from './saveAdvisoryToast';
import { clearPublishChecksShown, markPublishChecksShown } from '../preview/publishChecksShown';

/** i18next-shaped `t` that renders the inline default with its holes filled. */
const t: TranslateFn = (key, options) => {
  const raw = (options?.defaultValue as string) ?? key;
  let out = raw;
  for (const [k, v] of Object.entries(options ?? {})) {
    if (k === 'defaultValue') continue;
    out = out.split(`{{${k}}}`).join(String(v));
  }
  return out;
};

function makeSink() {
  return {
    warning: vi.fn<(title: string, opts?: { description?: string; descriptionClassName?: string; duration?: number }) => void>(),
    // Present so a mistaken `sink.error(...)` would be observable rather than
    // a TypeError — the assertion below is that it is never reached.
    error: vi.fn(),
    success: vi.fn(),
  };
}

const FINDING = {
  severity: 'warning' as const,
  rule: 'flow/delete-without-filter',
  where: 'flow "nightly_purge" · node "purge old rows"',
  path: 'flows[0].nodes[2].config.filters',
  message: 'this delete_record node sets multi: true with no filter, so it deletes every row',
  hint: 'add a filter, or set multi: false to delete a single record',
};

function event(overrides: Partial<MetadataSaveAdvisoryEvent> = {}): MetadataSaveAdvisoryEvent {
  return {
    type: 'flow',
    name: 'nightly_purge',
    door: 'save',
    mode: 'publish',
    advisories: [FINDING],
    ...overrides,
  };
}

describe('emitSaveAdvisories: a save with many findings (objectstack#39770)', () => {
  const findings = (n: number) => Array.from({ length: n }, (_, i) => ({ ...FINDING, userMessage: `Finding ${i + 1}` }));

  it.each(['save', 'publish'] as const)('writes out the first five and says how many more, the %s title counting them all', (door) => {
    const sink = makeSink();

    emitSaveAdvisories(event({ door, advisories: findings(50) }), t, sink);

    const [title, opts] = sink.warning.mock.calls[0]!;
    expect(title).toContain('50 advisory finding(s)');
    expect(opts!.description).toBe('Finding 1\nFinding 2\nFinding 3\nFinding 4\nFinding 5\n… and 45 more');
    expect(opts!.descriptionClassName, 'a finding to a line').toBe('whitespace-pre-line');
  });

  it('writes out five of five, with no line after them', () => {
    const sink = makeSink();

    emitSaveAdvisories(event({ advisories: findings(5) }), t, sink);

    expect(sink.warning.mock.calls[0]![1]!.description).toBe('Finding 1\nFinding 2\nFinding 3\nFinding 4\nFinding 5');
  });
});

describe('emitSaveAdvisories (#4133)', () => {
  it('renders the findings on the WARNING channel, never the error one', () => {
    const sink = makeSink();

    emitSaveAdvisories(event(), t, sink);

    expect(sink.warning).toHaveBeenCalledTimes(1);
    expect(sink.error).not.toHaveBeenCalled();
  });

  it('acknowledges the save in the title — it succeeded', () => {
    const sink = makeSink();

    emitSaveAdvisories(event(), t, sink);

    const [title] = sink.warning.mock.calls[0]!;
    expect(title).toMatch(/^Saved/);
    expect(title).toContain('1');
  });

  it('lists rule, message and hint for each finding', () => {
    const sink = makeSink();

    emitSaveAdvisories(event(), t, sink);

    const description = sink.warning.mock.calls[0]![1]!.description!;
    expect(description).toContain('flow/delete-without-filter');
    expect(description).toContain(FINDING.message);
    expect(description).toContain(FINDING.hint);
  });

  it('a finding with a userMessage (objectstack#32657, objectstack#36746): that sentence is the whole line, without the rule id or where', () => {
    const sink = makeSink();
    const userMessage = '流程“nightly_purge”中的删除步骤没有筛选条件，会删除所有记录。请添加筛选条件。';

    emitSaveAdvisories(event({ advisories: [{ ...FINDING, userMessage }] }), t, sink);

    const description = sink.warning.mock.calls[0]![1]!.description!;
    expect(description).toBe(userMessage);
    expect(description).not.toContain(`[${FINDING.rule}]`);
    expect(description).not.toContain(FINDING.where!);
    expect(description).not.toContain(FINDING.message);
    expect(description).not.toContain(FINDING.hint);
  });

  it('CONTROL: a blank userMessage is no sentence, and the message + hint face stays', () => {
    const sink = makeSink();

    emitSaveAdvisories(event({ advisories: [{ ...FINDING, userMessage: '  ' }] }), t, sink);

    const description = sink.warning.mock.calls[0]![1]!.description!;
    expect(description).toContain(FINDING.message);
    expect(description).toContain(FINDING.hint);
  });

  it('renders `where` as secondary context and omits the machine `path`', () => {
    const sink = makeSink();

    emitSaveAdvisories(event(), t, sink);

    const description = sink.warning.mock.calls[0]![1]!.description!;
    expect(description).toContain('flow "nightly_purge" · node "purge old rows"');
    expect(description).not.toContain('flows[0].nodes[2].config.filters');
  });

  it('renders server prose verbatim — message and hint are not translated', () => {
    const sink = makeSink();
    // A `t` that mangles everything it is given. The finding text must survive
    // it untouched, because it is server data and not an i18n key.
    const shoutingT: TranslateFn = () => 'TRANSLATED-TITLE';

    emitSaveAdvisories(event(), shoutingT, sink);

    const [title, opts] = sink.warning.mock.calls[0]!;
    expect(title).toBe('TRANSLATED-TITLE');
    expect(opts!.description).toContain(FINDING.message);
    expect(opts!.description).toContain(FINDING.hint);
  });

  it('lists every finding when the gate returned several', () => {
    const sink = makeSink();
    const second = { ...FINDING, rule: 'flow/unreachable-node', message: 'node 4 is unreachable' };

    emitSaveAdvisories(event({ advisories: [FINDING, second] }), t, sink);

    const [title, opts] = sink.warning.mock.calls[0]!;
    expect(title).toContain('2');
    expect(opts!.description).toContain('flow/delete-without-filter');
    expect(opts!.description).toContain('flow/unreachable-node');
    expect(opts!.description!.split('\n')).toHaveLength(2);
  });

  it('stays on screen long enough to be read', () => {
    const sink = makeSink();

    emitSaveAdvisories(event(), t, sink);

    expect(sink.warning.mock.calls[0]![1]!.duration).toBeGreaterThanOrEqual(10_000);
  });

  it('says nothing when there is nothing to say — a clean save renders no new UI', () => {
    const sink = makeSink();

    emitSaveAdvisories(event({ advisories: [] }), t, sink);

    expect(sink.warning).not.toHaveBeenCalled();
    expect(sink.error).not.toHaveBeenCalled();
    expect(sink.success).not.toHaveBeenCalled();
  });

  it('tolerates a finding with no `where`', () => {
    const sink = makeSink();
    const bare = { ...FINDING, where: '' };

    emitSaveAdvisories(event({ advisories: [bare] }), t, sink);

    const description = sink.warning.mock.calls[0]![1]!.description!;
    expect(description).toContain('[flow/delete-without-filter]');
    expect(description).toContain(FINDING.message);
  });
});

/**
 * The publish door renders through this SAME function (objectui#5026) — same
 * warning tier, same duration, same per-finding formatting. One source more,
 * not one surface more. What must differ is the frame's verb, because in this
 * product Save and Publish are two different buttons: a toast that says "Saved"
 * after a Publish tells the author their change is still a draft, which is the
 * opposite of what happened.
 */
describe('emitSaveAdvisories — the publish door (#5026)', () => {
  const published = () => event({ door: 'publish' });

  it('says "Published", not "Saved", when the findings came through the publish door', () => {
    const sink = makeSink();

    emitSaveAdvisories(published(), t, sink);

    const [title] = sink.warning.mock.calls[0]!;
    expect(title).toContain('Published');
    expect(title).not.toContain('Saved');
  });

  it('keeps saying "Saved" for the save door — the existing wording is untouched', () => {
    const sink = makeSink();

    emitSaveAdvisories(event({ door: 'save' }), t, sink);

    expect(sink.warning.mock.calls[0]![0]).toContain('Saved');
  });

  it('reads the DOOR, not the mode — both doors report `mode: "publish"`', () => {
    // The discriminating case: a direct active save also carries
    // `mode: 'publish'`, so a renderer that branched on `mode` would call it a
    // publish. Same mode on both events here; only `door` differs.
    const saveSink = makeSink();
    const publishSink = makeSink();

    emitSaveAdvisories(event({ door: 'save', mode: 'publish' }), t, saveSink);
    emitSaveAdvisories(event({ door: 'publish', mode: 'publish' }), t, publishSink);

    expect(saveSink.warning.mock.calls[0]![0]).toContain('Saved');
    expect(publishSink.warning.mock.calls[0]![0]).toContain('Published');
  });

  it('is the same surface otherwise — warning tier, same body, same duration', () => {
    const sink = makeSink();

    emitSaveAdvisories(published(), t, sink);

    expect(sink.warning).toHaveBeenCalledTimes(1);
    expect(sink.error).not.toHaveBeenCalled();
    const [, opts] = sink.warning.mock.calls[0]!;
    expect(opts!.description).toContain(FINDING.message);
    expect(opts!.description).toContain(FINDING.hint);
    expect(opts!.duration).toBeGreaterThanOrEqual(10_000);
  });

  it('says nothing on a clean publish', () => {
    const sink = makeSink();

    emitSaveAdvisories(event({ door: 'publish', advisories: [] }), t, sink);

    expect(sink.warning).not.toHaveBeenCalled();
  });
});

/**
 * The exhaustiveness guarantee (#5026, contract-review condition 2).
 *
 * `door` being REQUIRED buys "every type-checked constructor must state a
 * door". It does NOT by itself buy "the renderer handles the door it was
 * given" — with a two-way ternary, a third union member would compile at its
 * constructor, declare itself honestly, and still silently render "Saved",
 * which is the exact class `door` exists to kill, reintroduced one level up.
 *
 * The compile-time half of the fix is the `never` check in `advisoryTitle`,
 * enforced by `tsc` and not expressible here. What IS pinned here is its
 * runtime consequence, which is what an untyped consumer would hit: an
 * unhandled door must NOT come out wearing the save wording.
 */
describe('emitSaveAdvisories — the door union is handled exhaustively', () => {
  it('refuses an unhandled door instead of silently calling it "Saved"', () => {
    const sink = makeSink();
    // An untyped consumer's event. The cast is the point: inside the type
    // system this is unreachable, which is what the `never` check enforces.
    const rogue = event({ door: 'rollback' as unknown as MetadataSaveAdvisoryEvent['door'] });

    expect(() => emitSaveAdvisories(rogue, t, sink)).toThrow(/advisory door/);

    // The load-bearing assertion: nothing was rendered. A wrong verb about a
    // write that already touched the author's data is worse than no toast,
    // and both emitters swallow this throw, so "no toast" is what ships.
    expect(sink.warning).not.toHaveBeenCalled();
    expect(sink.error).not.toHaveBeenCalled();
  });

  it('still handles every door the union actually declares', () => {
    // The control for the case above: the refusal must be specific to an
    // unhandled member, not a renderer that throws at everything.
    for (const door of ['save', 'publish'] as const) {
      const sink = makeSink();
      emitSaveAdvisories(event({ door }), t, sink);
      expect(sink.warning).toHaveBeenCalledTimes(1);
    }
  });
});

/**
 * objectstack#34818 item 1 — 「发布后的提示只留一句结果」. A publish whose
 * checks the author just reviewed (the pending-changes sheet or the flow
 * designer's Problems tab listed them) keeps the title line alone; every other
 * publish keeps the body, because there the toast is the only place the
 * findings reach the author.
 */
describe('emitSaveAdvisories — a publish whose checks were reviewed (objectstack#34818)', () => {
  const reviewed = (run: () => void) => {
    markPublishChecksShown('flow', 'nightly_purge');
    try {
      run();
    } finally {
      clearPublishChecksShown('flow', 'nightly_purge');
    }
  };

  it('keeps the one title line, on the same tier and duration', () => {
    const sink = makeSink();
    reviewed(() => emitSaveAdvisories(event({ door: 'publish' }), t, sink));
    expect(sink.warning).toHaveBeenCalledTimes(1);
    const [title, opts] = sink.warning.mock.calls[0]!;
    expect(title).toContain('Published');
    expect(opts?.description).toBeUndefined();
    expect(opts!.duration).toBeGreaterThanOrEqual(10_000);
    expect(sink.error).not.toHaveBeenCalled();
  });

  it('CONTROL: the same publish, not reviewed, keeps the body', () => {
    const sink = makeSink();
    emitSaveAdvisories(event({ door: 'publish' }), t, sink);
    expect(sink.warning.mock.calls[0]![1]!.description).toContain(FINDING.message);
  });

  it('CONTROL: the save door keeps the body even for a reviewed item', () => {
    const sink = makeSink();
    reviewed(() => emitSaveAdvisories(event({ door: 'save' }), t, sink));
    expect(sink.warning.mock.calls[0]![1]!.description).toContain(FINDING.message);
  });

  it('CONTROL: another item published alongside keeps its body', () => {
    const sink = makeSink();
    reviewed(() => emitSaveAdvisories(event({ door: 'publish', name: 'other_flow' }), t, sink));
    expect(sink.warning.mock.calls[0]![1]!.description).toContain(FINDING.message);
  });
});

describe('emitSaveAdvisories — a finding its write declared (objectstack#39427)', () => {
  const SEED = { door: 'publish' as const, type: 'flow', name: 'nightly_purge', rule: FINDING.rule };
  const other = { ...FINDING, rule: 'flow/other-rule', message: 'another finding' };

  it('the write that declared it toasts nothing when that finding is all it raised', async () => {
    const sink = makeSink();
    await withExpectedAdvisory(SEED, async () => emitSaveAdvisories(event({ door: 'publish' }), t, sink));
    expect(sink.warning).not.toHaveBeenCalled();
  });

  it('drops that one finding, and toasts the others of the same write', async () => {
    const sink = makeSink();
    await withExpectedAdvisory(SEED, async () =>
      emitSaveAdvisories(event({ door: 'publish', advisories: [FINDING, other] }), t, sink),
    );
    expect(sink.warning).toHaveBeenCalledTimes(1);
    const [title, opts] = sink.warning.mock.calls[0];
    expect(title).toBe('Published — the authoring check raised 1 advisory finding(s)');
    expect(opts?.description).toBe('[flow/other-rule] flow "nightly_purge" · node "purge old rows" — another finding ' + FINDING.hint);
  });

  it.each([
    ['another door', { door: 'save' as const }],
    ['another item', { door: 'publish' as const, name: 'other_flow' }],
    ['another type', { door: 'publish' as const, type: 'view' }],
    ['a bundle member', { door: 'publish' as const, member: 'zh-CN' }],
  ])('a write to %s still toasts the finding', async (_case, overrides) => {
    const sink = makeSink();
    await withExpectedAdvisory(SEED, async () => emitSaveAdvisories(event(overrides), t, sink));
    expect(sink.warning).toHaveBeenCalledTimes(1);
  });

  it('covers one write: a second event for the item in the same window toasts the finding', async () => {
    const sink = makeSink();
    await withExpectedAdvisory(SEED, async () => {
      emitSaveAdvisories(event({ door: 'publish', advisories: [other] }), t, sink);
      emitSaveAdvisories(event({ door: 'publish' }), t, sink);
    });
    expect(sink.warning).toHaveBeenCalledTimes(2);
    expect(sink.warning.mock.calls[1][1]?.description).toContain(`[${FINDING.rule}]`);
  });

  it('ends with its write, settled or thrown', async () => {
    const sink = makeSink();
    await withExpectedAdvisory(SEED, async () => undefined);
    await expect(
      withExpectedAdvisory(SEED, async () => {
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    emitSaveAdvisories(event({ door: 'publish' }), t, sink);
    expect(sink.warning).toHaveBeenCalledTimes(1);
  });

  it('returns what the write returns', async () => {
    await expect(withExpectedAdvisory(SEED, async () => 'published')).resolves.toBe('published');
  });
});

describe('withHeldSaveAdvisories — a save that publishes at once (objectstack#42683)', () => {
  const ITEM = { type: 'flow', name: 'nightly_purge' };

  it('raises no "Saved" toast for the draft when the publish is refused', async () => {
    const sink = makeSink();
    const answer = await withHeldSaveAdvisories(
      ITEM,
      async () => {
        emitSaveAdvisories(event({ door: 'save', mode: 'draft' }), t, sink);
        return { kind: 'refused' as const };
      },
      (r) => r.kind !== 'refused',
    );
    expect(answer).toEqual({ kind: 'refused' });
    expect(sink.warning).not.toHaveBeenCalled();
  });

  it('raises no toast when the write throws, and lets the error through', async () => {
    const sink = makeSink();
    await expect(
      withHeldSaveAdvisories(
        ITEM,
        async () => {
          emitSaveAdvisories(event({ door: 'save', mode: 'draft' }), t, sink);
          throw new Error('refused');
        },
        () => true,
      ),
    ).rejects.toThrow('refused');
    expect(sink.warning).not.toHaveBeenCalled();
  });

  it('tells the held findings once the publish landed, under "Published", with the full body', async () => {
    const sink = makeSink();
    await withHeldSaveAdvisories(
      ITEM,
      async () => {
        emitSaveAdvisories(event({ door: 'save', mode: 'draft' }), t, sink);
        expect(sink.warning).not.toHaveBeenCalled();
        return 'published';
      },
      (r) => r === 'published',
    );
    expect(sink.warning).toHaveBeenCalledTimes(1);
    const [title, opts] = sink.warning.mock.calls[0];
    expect(title).toBe('Published — the authoring check raised 1 advisory finding(s)');
    expect(opts?.description).toContain(FINDING.message);
  });

  it('does not repeat a finding the publish door already announced for the item', async () => {
    const sink = makeSink();
    await withHeldSaveAdvisories(
      ITEM,
      async () => {
        emitSaveAdvisories(event({ door: 'save', mode: 'draft' }), t, sink);
        emitSaveAdvisories(event({ door: 'publish' }), t, sink);
        return 'published';
      },
      () => true,
    );
    expect(sink.warning).toHaveBeenCalledTimes(1);
    expect(sink.warning.mock.calls[0][0]).toBe('Published — the authoring check raised 1 advisory finding(s)');
  });

  it('CONTROL: another item, and the same item after the hold, toast as before', async () => {
    const sink = makeSink();
    await withHeldSaveAdvisories(
      ITEM,
      async () => {
        emitSaveAdvisories(event({ name: 'other_flow' }), t, sink);
        return 'refused';
      },
      () => false,
    );
    expect(sink.warning).toHaveBeenCalledTimes(1);
    emitSaveAdvisories(event(), t, sink);
    expect(sink.warning).toHaveBeenCalledTimes(2);
    expect(sink.warning.mock.calls[1][0]).toBe('Saved — the authoring check raised 1 advisory finding(s)');
  });
});

describe('withHeldSaveAdvisories — an item published as a step of a longer save (objectstack#43966)', () => {
  const ITEM = { type: 'flow', name: 'nightly_purge' };
  const step = { resolves: (f: { path: string }) => f.path === 'made.true.later' };
  const LATER = { ...FINDING, path: 'made.true.later', message: 'true a moment later' };

  it('both doors wait for the save; then what it resolved is dropped and the rest told once', async () => {
    const sink = makeSink();
    await withHeldSaveAdvisories(
      ITEM,
      async () => {
        emitSaveAdvisories(event({ door: 'save', mode: 'draft', advisories: [LATER, FINDING] }), t, sink);
        emitSaveAdvisories(event({ door: 'publish', advisories: [LATER, FINDING] }), t, sink);
        expect(sink.warning).not.toHaveBeenCalled();
      },
      () => true,
      step,
    );
    expect(sink.warning).toHaveBeenCalledTimes(1);
    const [title, opts] = sink.warning.mock.calls[0]!;
    expect(title).toBe('Published — the authoring check raised 1 advisory finding(s)');
    expect(opts?.description).toContain(FINDING.message);
    expect(opts?.description).not.toContain(LATER.message);
  });

  it('a save refused after the step was published tells none of its findings', async () => {
    const sink = makeSink();
    await expect(
      withHeldSaveAdvisories(
        ITEM,
        async () => {
          emitSaveAdvisories(event({ door: 'publish', advisories: [LATER, FINDING] }), t, sink);
          throw new Error('refused');
        },
        () => true,
        step,
      ),
    ).rejects.toThrow('refused');
    expect(sink.warning).not.toHaveBeenCalled();
  });
});

describe('withAdvisoriesHeldPerItem — a Studio save over several items (objectstack#43060)', () => {
  const A = { type: 'flow', name: 'nightly_purge' };
  const B = { type: 'permission', name: 'sales_perms' };
  const draftOf = (item: typeof A, message: string) =>
    event({ ...item, mode: 'draft', advisories: [{ ...FINDING, message }] });

  it('tells the finding of the item whose publish landed, once and as "Published", and drops the refused one', async () => {
    const sink = makeSink();
    await withAdvisoriesHeldPerItem(async () => {
      emitSaveAdvisories(draftOf(A, 'about the flow'), t, sink);
      emitSaveAdvisories(draftOf(B, 'about the set'), t, sink);
      expect(sink.warning).not.toHaveBeenCalled();
      settleHeldAdvisories(A, false);
      settleHeldAdvisories(B, true);
    });
    expect(sink.warning).toHaveBeenCalledTimes(1);
    const [title, opts] = sink.warning.mock.calls[0]!;
    expect(title).toBe('Published — the authoring check raised 1 advisory finding(s)');
    expect(opts?.description).toContain('about the set');
  });

  it('does not repeat a finding the publish door already announced for the item', async () => {
    const sink = makeSink();
    await withAdvisoriesHeldPerItem(async () => {
      emitSaveAdvisories(draftOf(A, FINDING.message), t, sink);
      emitSaveAdvisories(event({ door: 'publish' }), t, sink);
      settleHeldAdvisories(A, true);
    });
    expect(sink.warning).toHaveBeenCalledTimes(1);
  });

  it('an item drafted and never published keeps its "Saved" toast, told when the save ends or throws', async () => {
    const sink = makeSink();
    await expect(
      withAdvisoriesHeldPerItem(async () => {
        emitSaveAdvisories(draftOf(A, 'about the flow'), t, sink);
        throw new Error('stopped');
      }),
    ).rejects.toThrow('stopped');
    expect(sink.warning).toHaveBeenCalledTimes(1);
    expect(sink.warning.mock.calls[0]![0]).toBe('Saved — the authoring check raised 1 advisory finding(s)');
  });

  it('CONTROL: a direct live save inside it, and a draft save after it, toast as they land', async () => {
    const sink = makeSink();
    await withAdvisoriesHeldPerItem(async () => {
      emitSaveAdvisories(event({ mode: 'publish' }), t, sink);
      expect(sink.warning).toHaveBeenCalledTimes(1);
    });
    emitSaveAdvisories(draftOf(A, 'about the flow'), t, sink);
    expect(sink.warning).toHaveBeenCalledTimes(2);
    settleHeldAdvisories(A, true);
    expect(sink.warning).toHaveBeenCalledTimes(2);
  });
});

describe('a finding the editor shows as a tip (objectstack#47371)', () => {
  const tip = { ...FINDING, rule: 'dataset-member-no-vocabulary', userMessage: 'The measure "Invoices" has no synonyms.' };
  const event = (advisories: MetadataSaveAdvisoryEvent['advisories']): MetadataSaveAdvisoryEvent =>
    ({ type: 'dataset', name: 'invoices', mode: 'publish', door: 'publish', advisories }) as MetadataSaveAdvisoryEvent;

  it('raises no toast on its own', () => {
    const sink = makeSink();
    emitSaveAdvisories(event([tip, tip]), t, sink);
    expect(sink.warning).not.toHaveBeenCalled();
  });

  it('is left out of the toast, and of its count, beside another finding', () => {
    const sink = makeSink();
    emitSaveAdvisories(event([tip, FINDING]), t, sink);
    expect(sink.warning).toHaveBeenCalledTimes(1);
    const [title, options] = sink.warning.mock.calls[0];
    expect(title).toContain('1 advisory');
    expect(options?.description).not.toContain('synonyms');
  });
});
