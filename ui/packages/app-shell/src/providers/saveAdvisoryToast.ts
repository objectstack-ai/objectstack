/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Turning the runtime authoring gate's advisory findings (objectui#4133,
 * backend objectstack#7435) into the message the author reads.
 *
 * Lives apart from the client factory that wires it — and, deliberately,
 * imports NOTHING that renders — so the wording and the grouping can be
 * exercised directly. Same split, and the same reason, as its sibling
 * `writeWarningToast.ts`: the caller owns the sink, the test hands over its
 * own, and no module mock is needed.
 *
 * ## Why the save is acknowledged, never failed
 *
 * These findings ride a **200**. The row persisted, the version bumped, and the
 * author's change is live; the gate merely noticed something worth saying about
 * it. So the affordance is the warning tier, and the title says "Saved" first —
 * the mistake this module exists to avoid is a successful save that reads as a
 * failure. `severity` on this channel is never `'error'` (an error-severity
 * finding is a 422 and never reaches a 2xx body), which is why nothing here
 * branches on it.
 *
 * ## Why the finding text is not translated here
 *
 * The finding's prose is SERVER data — composed by the gate's rules, which
 * name the offending node, object and field — and is rendered verbatim. Only
 * the frame around it (the title, and the "rule — text" scaffolding) is i18n
 * copy. Putting server prose through `t()` would need a key per rule and would
 * go stale the moment a rule's wording changed upstream.
 *
 * Which prose: the finding's `userMessage` when the producer sent one
 * (`RuntimeAuthoringIssueSchema.userMessage` — the rule's sentence for the
 * person who saved, composed in the request's language, the workspace default,
 * else `en`), in place of the developer-facing English `message` and `hint`.
 * A finding the producer wrote no sentence for carries no `userMessage` and
 * keeps the `message` + `hint` face. The rule id and `where` are developer
 * locators (`where` is English and names things by their API names), so they
 * frame the developer face only: the author's sentence is shown alone.
 *
 * @module providers/saveAdvisoryToast
 */

import type { MetadataSaveAdvisoryEvent } from '@object-ui/data-objectstack';
import type { TranslateFn } from '@object-ui/i18n';
import { werePublishChecksShown } from '../preview/publishChecksShown.js';

/**
 * i18next's `t`, narrowed to what this module uses — RE-EXPORTED from its one
 * authority in `@object-ui/i18n`, never re-declared.
 *
 * This module carried its own byte-identical copy until objectui#8165, which
 * re-pointed it at `writeWarningToast` — then the de facto owner, and the
 * module `AdapterProvider` imports it from when it hands one `t` to all three
 * emitters. The objectui#6172 甲/A1 ruling is that every exported name has
 * exactly one authority, and
 * `scripts/__tests__/one-authority-per-exported-name-6273.test.ts` is the gate
 * that re-derives it: `export type { X } from '<the-owner>'` is a re-export,
 * not a second declaration, and the gate does not count it.
 *
 * objectui#8261 then moved the one declaration DOWN into `@object-ui/i18n`
 * (the maintainer's ruling on objectui#8165, option A), because the copy in
 * `packages/fields/src/widgets/file-size-guard.ts` could not re-export from
 * app-shell — `@object-ui/app-shell` depends on `@object-ui/fields`, so that
 * arrow is a package cycle. This module points at the owner itself rather than
 * at `writeWarningToast`, which is now a re-export too: a reader following the
 * import lands on the declaration in one hop.
 */
export type { TranslateFn } from '@object-ui/i18n';

/**
 * Where the message goes. Structurally satisfied by sonner's `toast`, which is
 * what the console metadata client factory passes.
 *
 * Required rather than defaulted to `sonner` for the same reason the write
 * warning sink is: a default would mean importing the toaster here, which is
 * precisely the dependency that has to stay out of this module.
 */
export interface SaveAdvisorySink {
  warning(title: string, options?: { description?: string; duration?: number }): void;
}

/**
 * How long the advisory stays on screen. Longer than the 4s default because
 * the body is multi-line prose the author has to actually read — the same
 * 10s the pre-publish capability lint uses for its findings toast
 * (`preview/usePublishAllDrafts.ts`), so the two advisory surfaces behave
 * alike.
 */
const ADVISORY_TOAST_MS = 10_000;

/**
 * Render one finding as a line.
 *
 * The author's face: the producer's localized `userMessage`, alone — the
 * sentence already says what is wrong and where, in the author's words.
 *
 * The developer face, for a finding with no such sentence: the rule id that
 * produced it, `where` when the gate supplied it (the flow/node the finding is
 * about), then its message and remedy. `path` is deliberately NOT rendered on
 * either face: it is a document pointer (`flows[0].nodes[2].config…`) meant
 * for tooling.
 */
function formatFinding(f: MetadataSaveAdvisoryEvent['advisories'][number]): string {
  if (typeof f.userMessage === 'string' && f.userMessage.trim() !== '') {
    return f.userMessage;
  }
  const head = f.where ? `[${f.rule}] ${f.where}` : `[${f.rule}]`;
  const hint = f.hint ? ` ${f.hint}` : '';
  return `${head} — ${f.message}${hint}`;
}

/**
 * The frame's verb, chosen by the door the write came through.
 *
 * An exhaustive `switch` with a `never` check rather than a two-way ternary,
 * and the difference is the whole point of the field. A ternary answers
 * "is it publish, else save" — so a THIRD door added to the union would
 * compile everywhere, declare itself honestly at its constructor, and still
 * silently render "Saved". That is precisely the silent-wrong-verb class
 * `door` exists to kill, reintroduced one level up. Here a new member makes
 * this function a compile error instead, which is the only form of the
 * guarantee worth having: the type must not merely be STATED, it must be
 * HANDLED.
 *
 * The `default` branch is unreachable for type-checked callers — it exists
 * for an untyped one (the event type is published, and JS consumers are not
 * bound by it). It throws rather than falling back to the save wording,
 * because both emitters wrap the sink in a try/catch that swallows: the
 * failure mode is therefore "no toast", never "a toast that says the wrong
 * thing about what just happened to the author's data".
 */
function advisoryTitle(ev: MetadataSaveAdvisoryEvent, t: TranslateFn): string {
  const count = ev.advisories.length;
  switch (ev.door) {
    case 'save':
      return t('console.saveAdvisoryTitle', {
        count,
        defaultValue: 'Saved — the authoring check raised {{count}} advisory finding(s)',
      });
    case 'publish':
      return t('console.publishAdvisoryTitle', {
        count,
        defaultValue: 'Published — the authoring check raised {{count}} advisory finding(s)',
      });
    default: {
      const unhandled: never = ev.door;
      throw new Error(
        `saveAdvisoryToast: no title for advisory door ${JSON.stringify(unhandled)}`,
      );
    }
  }
}

/**
 * Announce the gate's advisory findings for a metadata write that SUCCEEDED.
 *
 * Says nothing when there is nothing to say: the server omits `advisories`
 * entirely on a clean write, so the common case never reaches here, and an
 * event that somehow carried an empty list is dropped rather than toasted as
 * "0 findings".
 *
 * ## One renderer, two doors (#5026)
 *
 * The publish door reports through this same function, the same warning tier,
 * the same duration and the same per-finding formatting — a second SOURCE, not
 * a second surface. Only the frame's verb changes, and it has to: Save and
 * Publish are two different buttons in this product, so "Saved" after a Publish
 * would tell the author their change is still a draft. `ev.door` is what says
 * which one, because `ev.mode` cannot — a direct active save and a draft
 * promotion both report `mode: 'publish'`. The choice is an exhaustive switch,
 * not a two-way test: see {@link advisoryTitle} for why that distinction is
 * the field's actual guarantee.
 */
export function emitSaveAdvisories(
  event: MetadataSaveAdvisoryEvent,
  t: TranslateFn,
  sink: SaveAdvisorySink,
): void {
  if (!event.advisories || event.advisories.length === 0) return;
  const ev = withoutExpected(event);
  if (ev.advisories.length === 0) return;
  if (heldBack(ev, t, sink)) return;

  if (listedBeforePublish(ev)) {
    sink.warning(advisoryTitle(ev, t), { duration: ADVISORY_TOAST_MS });
    return;
  }
  sink.warning(
    advisoryTitle(ev, t),
    {
      description: ev.advisories.map(formatFinding).join('\n'),
      duration: ADVISORY_TOAST_MS,
    },
  );
}

/**
 * Whether the author reviewed these findings right before this publish
 * (objectstack#34818): the pending-changes sheet or the flow designer's
 * Problems tab listed them, worded for the builder, and the author published
 * from there (`preview/publishChecksShown.ts`). Repeating them as a block of
 * text after the publish says nothing new, so the toast keeps its one title
 * line. Every other publish, and the save door, keep the full body: there the
 * toast is the only place the findings reach the author.
 */
function listedBeforePublish(ev: MetadataSaveAdvisoryEvent): boolean {
  return ev.door === 'publish' && werePublishChecksShown(ev.type, ev.name, ev.member);
}

/**
 * A finding one write is known to raise because its caller wrote that shape
 * on purpose, and is showing it to the author as the write lands.
 */
export interface ExpectedAdvisory {
  /** The door the write goes through. */
  readonly door: MetadataSaveAdvisoryEvent['door'];
  /** The written item. */
  readonly type: string;
  readonly name: string;
  /** The finding's rule id (`RuntimeAuthoringIssue.rule`, the key a renderer suppresses by). */
  readonly rule: string;
}

/** The expectations of the writes in flight. */
const expected = new Set<ExpectedAdvisory>();

/**
 * Run `write`, declaring the one finding it is known to raise
 * (objectstack#39427, ruling record 7406157162: the design mode's 「new
 * dashboard」 publishes an empty dashboard and opens it in edit, so its toast
 * does not tell the admin that the dashboard is empty).
 *
 * The declaration covers exactly one write and exactly one finding: the first
 * advisory event on `door` for that item, while `write` runs, loses one
 * finding with that rule, and nothing else. Every other finding on that
 * write, every finding on any other write, and the same finding on any later
 * write of the item are toasted as before. Only the toast changes: the door's
 * response and the advisory event still carry the finding.
 */
export async function withExpectedAdvisory<T>(
  expectation: ExpectedAdvisory,
  write: () => Promise<T>,
): Promise<T> {
  const entry: ExpectedAdvisory = { ...expectation };
  expected.add(entry);
  try {
    return await write();
  } finally {
    expected.delete(entry);
  }
}

/**
 * `ev` less the finding its write declared ({@link withExpectedAdvisory}),
 * the declaration spent on it. `ev` itself when no write in flight declared
 * one for its door and item.
 */
function withoutExpected(ev: MetadataSaveAdvisoryEvent): MetadataSaveAdvisoryEvent {
  if (ev.member !== undefined) return ev;
  for (const entry of expected) {
    if (entry.door !== ev.door || entry.type !== ev.type || entry.name !== ev.name) continue;
    expected.delete(entry);
    const at = ev.advisories.findIndex((f) => f.rule === entry.rule);
    if (at < 0) return ev;
    return { ...ev, advisories: ev.advisories.filter((_, i) => i !== at) };
  }
  return ev;
}

/**
 * A save-door finding raised while a Setup editor saves at once
 * (objectstack#42683). The editor writes a draft and then publishes it
 * (`views/metadata-admin/detailSaveAtOnce.ts`). The draft's 200 carries the
 * gate's advisories, and toasting them as "Saved" at that moment would speak
 * before the publish answered. When the publish is then refused, the toast
 * says "Saved" over the dialog's own "Not saved".
 */
interface HeldAdvisories {
  readonly type: string;
  readonly name: string;
  /** The save-door events held back, each with the sink and wording it was raised with. */
  readonly events: Array<{ ev: MetadataSaveAdvisoryEvent; t: TranslateFn; sink: SaveAdvisorySink }>;
  /** The findings the publish door itself announced for the item while held, by rule and message. */
  readonly announced: Set<string>;
}

/** The holds of the saves in flight. */
const holds = new Set<HeldAdvisories>();

function findingKey(f: MetadataSaveAdvisoryEvent['advisories'][number]): string {
  return JSON.stringify([f.rule, f.message]);
}

/**
 * Whether `ev` is held back by a save in flight ({@link withHeldSaveAdvisories}).
 * A save-door event for the held item is kept, not toasted. A publish-door
 * event for it is toasted as usual, and its findings are noted so that a
 * release does not repeat them.
 */
function heldBack(ev: MetadataSaveAdvisoryEvent, t: TranslateFn, sink: SaveAdvisorySink): boolean {
  if (ev.member !== undefined) return false;
  for (const hold of holds) {
    if (hold.type !== ev.type || hold.name !== ev.name) continue;
    if (ev.door === 'save') {
      hold.events.push({ ev, t, sink });
      return true;
    }
    for (const f of ev.advisories) hold.announced.add(findingKey(f));
    return false;
  }
  return false;
}

/**
 * Run a save that writes an item's draft and then publishes it, holding the
 * save door's advisory toast until the publish answers (objectstack#42683).
 *
 * - `landed(result)` true: the item is live, so the held findings are
 *   announced under the publish wording ("Published — …"), less any the
 *   publish door already announced for the item.
 * - `landed(result)` false, or `run` throws: the held findings are dropped.
 *   The editor shows why the save did not go through, and a "Saved" toast
 *   beside that would contradict it.
 *
 * Only the toast changes: the draft door's response and the advisory event
 * still carry the findings.
 */
export async function withHeldSaveAdvisories<T>(
  item: { readonly type: string; readonly name: string },
  run: () => Promise<T>,
  landed: (result: T) => boolean,
): Promise<T> {
  const hold: HeldAdvisories = { type: item.type, name: item.name, events: [], announced: new Set() };
  holds.add(hold);
  let result: T;
  try {
    result = await run();
  } finally {
    holds.delete(hold);
  }
  if (landed(result)) {
    for (const { ev, t, sink } of hold.events) {
      const advisories = ev.advisories.filter((f) => !hold.announced.has(findingKey(f)));
      if (advisories.length > 0) emitSaveAdvisories({ ...ev, door: 'publish', advisories }, t, sink);
    }
  }
  return result;
}
