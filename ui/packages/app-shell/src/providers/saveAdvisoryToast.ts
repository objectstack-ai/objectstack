/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
  warning(title: string, options?: { description?: string; descriptionClassName?: string; duration?: number }): void;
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
 * How many findings one toast writes out. One save can raise dozens (a
 * permission set that fifty approval flows need), and a toast that long covers
 * the screen. The title keeps the count of all of them.
 */
const FINDINGS_SHOWN = 5;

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

/** The toast's body: the first {@link FINDINGS_SHOWN} findings, a line each, then how many more there are. */
function advisoryBody(advisories: MetadataSaveAdvisoryEvent['advisories'], t: TranslateFn): string {
  const lines = advisories.slice(0, FINDINGS_SHOWN).map(formatFinding);
  const more = advisories.length - lines.length;
  if (more > 0) lines.push(t('console.saveAdvisoryMore', { count: more, defaultValue: '… and {{count}} more' }));
  return lines.join('\n');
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
  const ev = withoutTips(withoutExpected(event));
  if (ev.advisories.length === 0) return;
  if (heldBack(ev, t, sink)) return;

  for (const watch of watches) if (watch.type === ev.type && watch.name === ev.name) watch.announced = true;
  if (listedBeforePublish(ev)) {
    sink.warning(advisoryTitle(ev, t), { duration: ADVISORY_TOAST_MS });
    return;
  }
  sink.warning(
    advisoryTitle(ev, t),
    {
      description: advisoryBody(ev.advisories, t),
      // Without it the toast runs the findings together into one paragraph.
      descriptionClassName: 'whitespace-pre-line',
      duration: ADVISORY_TOAST_MS,
    },
  );
}

/**
 * Findings the item's own editor shows as an optional tip beside the input
 * they are about, so a save does not repeat them (objectstack#47371):
 * `dataset-member-no-vocabulary` asks for words that only help an AI find a
 * dataset member, and `DatasetMemberVocabulary` says so where they are typed.
 */
const TIPS_IN_THE_EDITOR: ReadonlySet<string> = new Set(['dataset-member-no-vocabulary']);

function withoutTips(ev: MetadataSaveAdvisoryEvent): MetadataSaveAdvisoryEvent {
  const advisories = ev.advisories.filter((f) => !TIPS_IN_THE_EDITOR.has(f.rule));
  return advisories.length === ev.advisories.length ? ev : { ...ev, advisories };
}

/** One item's save in flight, and whether its findings were toasted ({@link watchingAdvisories}). */
interface AdvisoryWatch {
  readonly type: string;
  readonly name: string;
  announced: boolean;
}

const watches = new Set<AdvisoryWatch>();

/**
 * Run the save of one item and say whether this module toasted findings for it
 * (objectstack#42846). That toast says the save landed ("Published — …"), so an
 * editor that says the same of a save without findings then stays silent: one
 * toast per save.
 */
export async function watchingAdvisories<T>(
  item: { readonly type: string; readonly name: string },
  save: () => Promise<T>,
): Promise<{ result: T; announced: boolean }> {
  const watch: AdvisoryWatch = { type: item.type, name: item.name, announced: false };
  watches.add(watch);
  try {
    const result = await save();
    return { result, announced: watch.announced };
  } finally {
    watches.delete(watch);
  }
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
 * The save-door findings of one item, raised while a save that publishes at
 * once is in flight (objectstack#42683, objectstack#43060). Such a save
 * writes a draft and then publishes it. The draft's 200 carries the gate's
 * advisories, and toasting them as "Saved" at that moment would speak before
 * the publish answered. When the publish is then refused, the toast says
 * "Saved" over the editor's own "Not saved".
 *
 * Every kind of caller:
 *
 *  - Setup's permission-set and position editors (`permissionSetWrites.ts`,
 *    `positionWrites.ts`) and the metadata item page (`ResourceEditPage.tsx`),
 *    which know the one item they save: {@link withHeldSaveAdvisories};
 *  - the creates that go live at once, one item each: Studio's new-app door
 *    (`newAppDoor.ts`), the console's create-app route
 *    (`ConsoleCreateAppPage.tsx`) and Studio's new object and new flow
 *    (`MetadataListCreateDialog.tsx`): {@link withHeldSaveAdvisories};
 *  - Studio's Save (`studioSaveBar.tsx`), one press over every buffer of the
 *    page, and a confirm that sends a buffer again: one press may write
 *    several items, each published by `publishSavedItem`, so the hold is per
 *    item and that publish settles it: {@link withAdvisoriesHeldPerItem};
 *  - the on/off switch of a flow in Studio (`AutomationsPillar.tsx`), which
 *    writes the flow's status and publishes that flow by the same
 *    `publishSavedItem`: {@link withAdvisoriesHeldPerItem};
 *  - the design mode's menu save (`designModeMenuSave.ts`), which publishes the
 *    menu's translation as a step before the menu: {@link withHeldSaveAdvisories}
 *    with a {@link HeldStep}.
 */
interface HeldAdvisories {
  readonly type: string;
  readonly name: string;
  /** The save-door events held back, each with the sink and wording it was raised with. */
  readonly events: Array<{ ev: MetadataSaveAdvisoryEvent; t: TranslateFn; sink: SaveAdvisorySink }>;
  /** The findings the publish door itself announced for the item while held, by rule and message. */
  readonly announced: Set<string>;
  /** Set when the item is a step of its save ({@link HeldStep}): its publish-door events are held too. */
  readonly step?: HeldStep;
}

/**
 * The held item is published as a step of a save that publishes more after it
 * (objectstack#43966): its publish does not end the save, so the findings of
 * its publish door wait for the save's outcome as those of its save door do.
 */
export interface HeldStep {
  /**
   * Whether the rest of the save, once landed, makes `finding` untrue, or the
   * screen that saves has said it already (Studio's sync wizard): it is then
   * never announced. Every other finding is.
   */
  readonly resolves: (finding: MetadataSaveAdvisoryEvent['advisories'][number]) => boolean;
}

/** The holds of the one-item saves in flight. */
const holds = new Set<HeldAdvisories>();

/** The Studio saves in flight, each with a hold per item it wrote ({@link withAdvisoriesHeldPerItem}). */
const passes = new Set<Map<string, HeldAdvisories>>();

function newHold(item: { readonly type: string; readonly name: string }, step?: HeldStep): HeldAdvisories {
  return { type: item.type, name: item.name, events: [], announced: new Set(), step };
}

function itemKey(item: { readonly type: string; readonly name: string }): string {
  return JSON.stringify([item.type, item.name]);
}

function findingKey(f: MetadataSaveAdvisoryEvent['advisories'][number]): string {
  return JSON.stringify([f.rule, f.message]);
}

/** The hold `ev` belongs to: its item's own, else the one a Studio save in flight keeps for its item. */
function holdOf(ev: MetadataSaveAdvisoryEvent): HeldAdvisories | undefined {
  for (const hold of holds) if (hold.type === ev.type && hold.name === ev.name) return hold;
  let pass: Map<string, HeldAdvisories> | undefined;
  for (const open of passes) pass = open;
  if (!pass) return undefined;
  const key = itemKey(ev);
  const held = pass.get(key);
  // A Studio save holds what a DRAFT write raised; a direct live write is announced as it lands.
  if (held || ev.door !== 'save' || ev.mode !== 'draft') return held;
  const hold = newHold(ev);
  pass.set(key, hold);
  return hold;
}

/**
 * Whether `ev` is held back by a save in flight ({@link withHeldSaveAdvisories},
 * {@link withAdvisoriesHeldPerItem}). A save-door event for a held item is
 * kept, not toasted. A publish-door event for it is toasted as usual, and its
 * findings are noted so that a release does not repeat them; for a step of a
 * longer save ({@link HeldStep}) it is kept too.
 */
function heldBack(ev: MetadataSaveAdvisoryEvent, t: TranslateFn, sink: SaveAdvisorySink): boolean {
  if (ev.member !== undefined) return false;
  const hold = holdOf(ev);
  if (!hold) return false;
  if (ev.door === 'save' || hold.step) {
    hold.events.push({ ev, t, sink });
    return true;
  }
  for (const f of ev.advisories) hold.announced.add(findingKey(f));
  return false;
}

/**
 * Announce what `hold` kept under `door`'s wording, each finding once: less any
 * the publish door already announced, and any the rest of the save resolved.
 */
function release(hold: HeldAdvisories, door: MetadataSaveAdvisoryEvent['door']): void {
  for (const { ev, t, sink } of hold.events) {
    const advisories = ev.advisories.filter((f) => !hold.announced.has(findingKey(f)) && !hold.step?.resolves(f));
    for (const f of advisories) hold.announced.add(findingKey(f));
    if (advisories.length > 0) emitSaveAdvisories({ ...ev, door, advisories }, t, sink);
  }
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
 * `step` says the item is published before the save is over (objectstack#43966):
 * both doors' findings then wait for `run`, by the same two rules, and those the
 * landed save made untrue are dropped.
 *
 * Only the toast changes: the draft door's response and the advisory event
 * still carry the findings.
 */
export async function withHeldSaveAdvisories<T>(
  item: { readonly type: string; readonly name: string },
  run: () => Promise<T>,
  landed: (result: T) => boolean,
  step?: HeldStep,
): Promise<T> {
  const hold = newHold(item, step);
  holds.add(hold);
  let result: T;
  try {
    result = await run();
  } finally {
    holds.delete(hold);
  }
  if (landed(result)) release(hold, 'publish');
  return result;
}

/**
 * Run a Studio save that may write several items, each a draft and then that
 * item's own publish, holding each draft's advisory toast until its publish
 * answers (objectstack#43060). The publish settles its item with
 * {@link settleHeldAdvisories}, by the rules of {@link withHeldSaveAdvisories}.
 *
 * An item nothing settled while `run` ran was drafted and never published, so
 * its draft stands: its findings are announced as they were raised ("Saved —
 * …") when `run` ends, whether it returns or throws.
 */
export async function withAdvisoriesHeldPerItem<T>(run: () => Promise<T>): Promise<T> {
  const pass = new Map<string, HeldAdvisories>();
  passes.add(pass);
  try {
    return await run();
  } finally {
    passes.delete(pass);
    for (const hold of pass.values()) release(hold, 'save');
  }
}

/**
 * The publish of `item` answered: `landed` announces what the Studio save in
 * flight holds for it under the publish wording, else that is dropped. Says
 * nothing outside {@link withAdvisoriesHeldPerItem}.
 */
export function settleHeldAdvisories(item: { readonly type: string; readonly name: string }, landed: boolean): void {
  const key = itemKey(item);
  for (const pass of passes) {
    const hold = pass.get(key);
    if (!hold) continue;
    pass.delete(key);
    if (landed) release(hold, 'publish');
  }
}
