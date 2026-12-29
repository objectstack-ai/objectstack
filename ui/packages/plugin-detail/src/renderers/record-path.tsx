/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `record:path` — Salesforce Lightning Path-style stepper. Reads the value
 * of `schema.statusField` from the bound record and highlights the matching
 * stage in `schema.stages[]`. Stages preceding the current one render as
 * completed (with a check); the current renders as active; subsequent
 * stages render as upcoming.
 *
 * When `stages` is absent, the stages come from `statusField`'s picklist on
 * the record's object (objectui#11106) — see the `rawStages` read below. A
 * stage whose option's `visibleWhen` rules this record out is not drawn at all
 * (objectstack#26581) — see `stagesThisRecordWalks`.
 *
 * ── This surface is a READOUT, and it must look like one (objectui#5768) ──
 *
 * It used to draw each stage as a filled, shadowed, equal-width pill — the
 * exact shape of a segmented button group — while carrying no handler, no
 * cursor and no tab stop. Measured in a browser on a shipped build: the
 * segments were `role="listitem"` with `cursor: auto` and `tabindex` null,
 * and a full pointer sequence (pointerdown → mousedown → pointerup →
 * mouseup → click) left the record's status untouched. Users spent clicks
 * on it before concluding it was decoration.
 *
 * Unless the node carries `allowStageChange: true`, nothing on the path
 * writes, so the pixels must not promise a press. Click-to-advance is that
 * opt-in (objectstack#28061, `./recordPathStageChange`): only then, and only
 * for a reader who may edit `statusField` on this record, does each stage
 * other than the current one — and that the field's state machine can reach —
 * carry a real `<button>` that asks to move the record there. The synthesized
 * default record page writes the opt-in on its path (objectstack#30075); an
 * authored page keeps what it declared. Everyone else — and every node that
 * does not opt in — gets the readout below, unchanged.
 *
 * So the presentation below is a PROGRESS RAIL: a thin decorative indicator
 * per stage with the label as plain text beneath it, which is the same
 * vocabulary app-shell's approval step readout already uses
 * (`RecordApprovalsPanel` — marker, rail, bare label, weight for "current",
 * never a filled surface). Deliberately absent: per-stage filled pills,
 * `shadow`, `ring`, bordered chips, and equal-width tap targets.
 *
 * The DOM attributes below carry state that used to live only in colour, so
 * the classification stays assertable without reading CSS (the test DOM
 * resolves no Tailwind):
 *   • `data-stage-state`     — `completed` | `current` | `upcoming`
 *   • `data-stage-terminal`  — `won` | `lost`, when a stage is classified
 *   • `data-stage-rail`      — marks the decorative indicator as an element
 *                              SEPARATE from the label. A rail has one; a
 *                              pill, which is its own label's surface, cannot.
 *
 * Those are TEST instruments, not accessibility: a `data-*` attribute is not in
 * the accessibility tree. The same state reaches a screen reader through each
 * stage's composed `aria-label` (objectui#5916) — see `stageAriaLabel` below.
 */

import React from 'react';
import { ChevronDown } from 'lucide-react';
import { useRecordContext, useSafeFieldLabel } from '@object-ui/react';
import { useObjectTranslation, pickLocalized } from '@object-ui/i18n';
import type { RecordPathComponentProps } from '@object-ui/types';
import { cn } from '@object-ui/components';
import { evalFieldPredicate, type FieldRulePredicate } from '@object-ui/core';
import { useDetailTranslation } from '../useDetailTranslation';
import { declaredStageKinds, deriveStages, stageTerminalOfKind } from '../synth/buildDefaultPageSchema';
import { useRecordAriaProps } from './recordComponentAria';
import { RecordFieldAccessForRecord } from '../recordFieldAccess';
import { StagePressButton, useStageChange } from './recordPathStageChange';

const splitDesigner = (props: Record<string, any>) => {
  const { 'data-obj-id': id, 'data-obj-type': type, style, ...rest } = props || {};
  return { designer: { 'data-obj-id': id, 'data-obj-type': type, style }, rest };
};

/**
 * Dev mode, in this repository's established spelling for it — the build's
 * `NODE_ENV`, read per call — the guard `record-related-list.tsx`,
 * `plugin-gantt` and `plugin-map` put on their authoring diagnostics. The
 * spelling-guess warning below is feedback for whoever wrote the picklist; a
 * production bundle does not pay for it.
 */
const isDevBuild = (): boolean =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.NODE_ENV !== 'production';

/**
 * The (object, field, guessed stages) triples already warned about, so a path
 * re-rendering with the same picklist warns once, while a new guess on the
 * same field (an option added) is reported afresh.
 */
const warnedSpellingGuesses = new Set<string>();

/**
 * The label of a terminal stage on the desktop row: centred, and WRAPPING
 * rather than truncated or held on one line, so the stage that ends the path
 * is never the one whose name is cut (#25895).
 */
const TERMINAL_LABEL_CLASS = 'text-center [overflow-wrap:anywhere]';

// ── Every stage gets an EQUAL share of the desktop rail (#25895) ──────────
//
// The alt group used to be `shrink-0` around content-width, `whitespace-nowrap`
// stages, so on a short path its terminal stages were only as wide as their
// words: HotCRM's event drew `✗ 已取消  客户未到` in one narrow cell at the
// right edge while two forward stages took the rest. Now both groups start
// from zero and grow by the number of stages they hold, and each stage fills
// its share, so a terminal stage is exactly as wide as any other. Its label
// wraps instead of being cut, so it stays legible on a narrow rail too.
const shareOf = (stageCount: number): React.CSSProperties => ({ flexGrow: stageCount, flexShrink: 1, flexBasis: '0%' });

// ── Below `sm` the path is COMPACT (objectstack#34595) ───────────────────
//
// A phone row has no room for every stage's name: seven equal shares of a
// 375px row cut each label to its first letters. So below `sm` the path draws
// one rail segment per stage and no stage names, then ONE summary line: the
// step the record stands on ("Step N of M", the form's existing `stepOf`
// copy, counted over the forward stages) and the current stage's FULL name,
// which wraps rather than being cut. The line is a disclosure button: pressed,
// it lists every stage by its full name, and on a path that admits stage
// changes each reachable stage there is the same press, behind the same gates,
// as on the desktop rail. Nothing about the mode is authored: the viewport
// and the path's own width pick it (below). Geometry pinned in Chromium by
// `e2e/record-path-phone-row.spec.ts`, which reads these constants.
//
// ── Which row draws: the viewport AND the path's width (objectstack#34696) ─
//
// The root is a Tailwind `@container`, the pattern `HeaderHighlight` and
// `DetailSection` use for the same decision, and each row stacks a viewport
// variant on a container one: the desktop row is `hidden sm:@sm:flex`, the
// compact path `sm:@sm:hidden`. So the desktop row draws only when the
// viewport is at least `sm` AND the path itself is at least `@sm` (24rem)
// wide. Below `sm` nothing changes: the compact path, as above. At or above
// `sm`, a full-width record page gives the path more than 24rem, so the wide
// page keeps its desktop row; a narrow record drawer gives it less, so seven
// stages are not cut to a letter each there. Pure CSS, so it is right on the
// first paint with no measurement. Geometry pinned in Chromium by
// `e2e/record-path-narrow-drawer-34696.spec.ts`, which reads both classes.
const PHONE_RAIL_ROW_CLASS = 'flex w-full items-start gap-1';
const PHONE_RAIL_SEGMENT_CLASS = 'flex-1 min-w-0';
const PHONE_SUMMARY_CLASS =
  'mt-1.5 flex min-h-11 w-full min-w-0 items-center gap-1.5 rounded-sm text-start text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const PHONE_SUMMARY_STAGE_CLASS = 'min-w-0 font-semibold [overflow-wrap:anywhere]';
const PHONE_LIST_LABEL_CLASS = 'text-start [overflow-wrap:anywhere]';

type StageState = 'completed' | 'current' | 'upcoming';

export type PathStage = { value: unknown; label: string; terminal?: 'won' | 'lost' };

/**
 * `stages[].label` is an `I18nLabel` in the spec row
 * (`ComponentPropsMap['record:path']`): a plain string or an inline per-locale
 * map, and the row accepts the map (objectui#10993). This block read the member
 * raw, as the stage's visible text node and as the `stage` value of its
 * composed accessible name, so a map threw "Objects are not valid as a React
 * child" and the node rendered `Component "record:path" failed to render`.
 *
 * Resolved HERE, before anything reads a stage, for the reason `object-form`'s
 * labels are resolved above its `formType` fork: every later read wants the
 * text. That is three reads, not two: the picklist translation below keeps the
 * authored label as its fallback, and `classify()` probes `value + label` for
 * its won/lost tokens, so a map left raw there would probe `[object Object]`
 * and a lost stage authored as a map would stop reading as lost.
 *
 * `pickLocalized` against `useObjectTranslation().language`, the UI language:
 * the source this package's other visible `record:*` labels resolve against
 * (`record:related_list.title`, `record:alert.title`), and the language the
 * composed accessible name's state words come from, so one name never mixes
 * two languages. Only the map arm is touched: a string, or any other value, is
 * handed on as authored, and the input is returned untouched when no stage
 * carries a map.
 */
function localizeStageLabels(stages: unknown, language: string): PathStage[] {
  if (!Array.isArray(stages)) return [];
  let out: PathStage[] | null = null;
  for (let idx = 0; idx < stages.length; idx++) {
    const stage = stages[idx];
    const label: unknown = stage?.label;
    if (label === null || typeof label !== 'object') continue;
    out ??= [...stages];
    out[idx] = { ...stage, label: pickLocalized(label, language) };
  }
  return out ?? (stages as PathStage[]);
}

/**
 * The roots that name the ACTING USER, the list the server's option gate reads
 * a predicate's roots against (`USER_SCOPE_ROOTS`, objectql
 * `validation/rule-validator.ts`).
 */
const ACTING_USER_ROOT = /(^|[^.\w$])(current_user|user|ctx|os)(?![\w$])/;

/**
 * Does this predicate read the acting user? Read off the source with its
 * string literals blanked, so a quoted `'user'` never counts. Its only error
 * is an over-match, and an over-match keeps a stage, never hides one.
 */
function readsActingUser(pred: FieldRulePredicate): boolean {
  const source = typeof pred === 'string' ? pred : typeof pred?.source === 'string' ? pred.source : '';
  return ACTING_USER_ROOT.test(source.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''"));
}

/**
 * The stages THIS record can walk (objectstack#26581): every stage, less those
 * whose status-field option declares a `visibleWhen` that is FALSE for the
 * record.
 *
 * The path used to show every option, so a stage the record's own columns rule
 * out read as passed once the record was beyond it: hotclm's order contracts
 * skip legal review by type, and their path ticked 「审查中 ✓」 anyway. The
 * option already says which records it applies to: `visibleWhen` is "offered
 * only when TRUE (else omitted)" (`SelectOptionSchema`, spec `data/field.zod.ts`),
 * and the server refuses a write of a value whose predicate is false, so the
 * record could not have stood on such a stage. Ruling: objectstack#26581
 * comment 6442747364, letter A with its guardrail.
 *
 *   • Stages match options by VALUE, as `declaredStageKinds` reads `kind`, so
 *     authored `stages[]` are filtered too.
 *   • A predicate that reads the acting user hides nothing: it answers "who may
 *     pick this value", not "does this record walk this stage".
 *   • A predicate that cannot be evaluated keeps its stage: the render side
 *     stays fail-open (ADR-0137 D3), as an option list does.
 *   • The stage the record stands on is always kept: it is where the record is.
 *
 * No read is added: the record and its object definition are the ones the
 * record context already holds.
 *
 * ⚠️ Package-internal: exported for `RecordStageMenu` (objectstack#35891),
 * which offers the same stages; NOT re-exported from the package entry.
 */
export function stagesThisRecordWalks(
  stages: PathStage[],
  options: unknown,
  record: Record<string, unknown> | undefined,
  current: unknown,
): PathStage[] {
  if (!record || !Array.isArray(options)) return stages;
  const gates = new Map<unknown, FieldRulePredicate>();
  for (const o of options) {
    if (o?.visibleWhen != null && !readsActingUser(o.visibleWhen)) gates.set(o.value, o.visibleWhen);
  }
  if (gates.size === 0) return stages;
  const kept = stages.filter((s) => {
    const gate = gates.get(s.value);
    if (gate === undefined || s.value === current) return true;
    return evalFieldPredicate(gate, record, true, undefined, undefined, {
      context: `record:path stage '${String(s.value)}' (option visibleWhen)`,
    });
  });
  return kept.length === stages.length ? stages : kept;
}

export interface RecordPathRendererProps {
  schema?: RecordPathComponentProps & Record<string, any>;
  className?: string;
  [k: string]: any;
}

/**
 * The block. With `allowStageChange`, the stage press asks the status field's
 * edit right of THIS stored row, so the path sits inside the same row-scoped
 * field-access scope `record:details` and `record:highlights` mount; without
 * it the scope is not asked and renders its children as they are.
 */
export const RecordPathRenderer: React.FC<RecordPathRendererProps> = (props) => {
  const ctx = useRecordContext();
  return (
    <RecordFieldAccessForRecord
      objectName={ctx?.objectName}
      recordId={ctx?.recordId}
      dataSource={ctx?.dataSource}
      enabled={props.schema?.allowStageChange === true}
    >
      <RecordPathBody {...props} />
    </RecordFieldAccessForRecord>
  );
};

const RecordPathBody: React.FC<RecordPathRendererProps> = ({
  schema = {} as any,
  className,
  ...props
}) => {
  const ctx = useRecordContext();
  const { translateOptions } = useSafeFieldLabel();
  const { t } = useDetailTranslation();
  const { designer } = splitDesigner(props);
  /**
   * The two rails' ARIA, through the family's ONE read point (objectui#9556).
   *
   * This site used to read `(schema.aria as any)?.label` and nothing else — the
   * ONE spelling the shared ARIA shape refuses, while `RecordPathProps.aria`
   * itself parses green. So a spec-valid `aria: { ariaLabel: 'Deal stages' }`
   * was accepted at publish and discarded here, and the spelling that did win
   * is one no author can write without the contract rejecting the document:
   * the same dead-read-point pair objectui#4663 repaired on
   * `record:quick_actions`, still open on this block. The cast is what hid it —
   * `schema.aria` is declared, `.label` is not, and `as any` silenced the
   * member check that would have said so.
   *
   * `defaultRole: 'list'` is the role both rails already carry, so the stages'
   * `listitem` children keep their owner; an author's `aria.role` overrides it,
   * which is the precedence `ListView` ships. `defaultLabel` is the localized
   * pack entry this block has fallen back to since objectui#5956.
   */
  const railAria = useRecordAriaProps(schema.aria, {
    defaultRole: 'list',
    defaultLabel: t('detail.pathLabel'),
    // Named so a served `aria.label` is REPORTED (objectui#9945): this block
    // read that spelling and nothing else before objectui#9556, so a stored
    // document may still carry it. It is no longer read; the rails announce
    // `defaultLabel` above instead, and the report says why.
    block: 'record:path',
  });

  // The UI language `stages[].label` resolves against — see
  // `localizeStageLabels` (objectui#10993).
  const { language } = useObjectTranslation();
  const statusField: string | undefined = schema.statusField;
  // Click-to-advance (objectstack#28061) — `pressable` is false unless the
  // author opted in AND this reader may edit `statusField` on this record.
  const stageChange = useStageChange(schema.allowStageChange === true, statusField);
  // The compact phone path's disclosure (objectstack#34595): whether its full
  // stage list is open. Ephemeral by ADR-0054 C3 — nobody expects it back.
  // No generated id ties the summary to the list: the list follows the
  // button directly, `aria-expanded` says it is open, and a render must stay
  // byte-identical for the same record (`record-block-record-reach.test.tsx`).
  const [phoneListOpen, setPhoneListOpen] = React.useState(false);
  const phoneHeldId = `${React.useId()}-held`;
  /**
   * WHERE the stages come from: the author, else the status field's picklist
   * (objectui#11106).
   *
   * `stages` is optional in the spec row (`ComponentPropsMap['record:path']`),
   * described as "Explicit stage definitions (if not using field metadata)",
   * and this package's registration repeats the promise. Only the synthesized
   * default page kept it: `buildDefaultHighlights` derives the stages and
   * writes them into the node it emits, so an AUTHORED node that set only
   * `statusField` rendered the "no stages configured" placeholder while its
   * object declared the picklist.
   *
   * The derivation is `deriveStages`, the ONE rule the default page uses, read
   * from the synth module the way `record:details` reads
   * `deriveFieldGroupDetailSections`. ⛔ Never a second copy here: two rules
   * that agree today are one edit from a default page and an authored page
   * showing different stages for the same field. Its object definition is the
   * record context's `objectSchema`, the metadata the host already bound and
   * that `record:details` and `record:highlights` read; no fetch is added.
   *
   * "Absent" is `undefined` — the spec row's `.optional()`. Authored stages
   * win, an empty list included: that author declared zero stages, and the
   * placeholder below says exactly that. Derived stages then take the same
   * road authored ones do: `localizeStageLabels`, then the picklist
   * translation below, then `classify()`.
   *
   * `RecordPathComponentProps` types `stages` as required, narrower than the
   * spec row; the read goes through `unknown` so this branch is not typed
   * unreachable.
   */
  const authoredStages: unknown = schema.stages;
  const derivesStages = authoredStages === undefined;
  const objectSchema = ctx?.objectSchema;
  const rawStages: PathStage[] = React.useMemo(
    () =>
      localizeStageLabels(
        derivesStages ? deriveStages(objectSchema, statusField ?? null) : authoredStages,
        language,
      ),
    [derivesStages, authoredStages, objectSchema, statusField, language],
  );
  // Localize picklist labels when an i18n provider is mounted and the
  // record context knows which object owns the field. Falls back to the
  // schema's own labels (already English in synth, possibly authored in
  // any language for full Lightning pages) when no translation is found.
  const localizedStages: PathStage[] = React.useMemo(() => {
    if (rawStages.length === 0 || !statusField || !ctx?.objectName) return rawStages;
    const translated = translateOptions(ctx.objectName, statusField, rawStages as any);
    if (Array.isArray(translated) && translated.length === rawStages.length) {
      return rawStages.map((s, i) => ({ ...s, label: (translated as any)[i]?.label ?? s.label }));
    }
    return rawStages;
  }, [rawStages, statusField, ctx?.objectName, translateOptions]);
  const current = statusField && ctx?.data ? (ctx.data as any)[statusField] : undefined;
  // Less the stages this record's own columns rule out (objectstack#26581) —
  // see `stagesThisRecordWalks`. Both rows below read this one list.
  const statusOptions = statusField ? (objectSchema as any)?.fields?.[statusField]?.options : undefined;
  const stages: PathStage[] = React.useMemo(
    () => stagesThisRecordWalks(localizedStages, statusOptions, ctx?.data as Record<string, unknown> | undefined, current),
    [localizedStages, statusOptions, ctx?.data, current],
  );

  // The lifecycle `kind` the status field's options declare (objectui#12907),
  // read off the same `objectSchema` the derivation above reads.
  const declaredKinds = React.useMemo(
    () => declaredStageKinds(objectSchema, statusField ?? null),
    [objectSchema, statusField],
  );

  // Classify each stage, in three steps:
  //   1. an explicit `terminal` on the stage;
  //   2. the `kind` its option declares on the status field (objectui#12907)
  //      — `open` included, which is how a declared open stage spelled like a
  //      terminal stays a middle step: the spec's strict `stages[]` row can
  //      carry `won` / `lost`, so step 1 cannot say "open";
  //   3. only when the status field declares NO kind on any of its options, a
  //      spelling heuristic, so CRM examples / Salesforce-style picklists
  //      ("closed_won", "closed_lost", "失败", "流失") get the right treatment
  //      without a migration — with a dev-build warning naming the field, so
  //      the author learns the layout is a guess (objectstack#26612).
  //
  // Once the field declares a kind, an option that declares none reads as
  // `open` — the spec's own rule for an absent kind ("Absent reads as 'open'",
  // `SelectOption.kind`) — and is never guessed from its spelling: a declared
  // vocabulary with a guess filling its gaps would be two contracts at once.
  const LOST_TOKENS = /(^|[_-\s])(closed_)?(lost|failed?|cancell?ed|失败|流失|丢单|败)([_-\s]|$)/i;
  const WON_TOKENS = /(^|[_-\s])(closed_)?(won|success|成交|赢|完成)([_-\s]|$)/i;
  const guessTerminal = (s: { value: any; label?: string }): 'won' | 'lost' | undefined => {
    const probe = `${String(s.value ?? '')} ${String(s.label ?? '')}`;
    if (LOST_TOKENS.test(probe)) return 'lost';
    if (WON_TOKENS.test(probe)) return 'won';
    return undefined;
  };
  const classify = (s: { value: any; label?: string; terminal?: 'won' | 'lost' }): 'won' | 'lost' | undefined => {
    if (s.terminal) return s.terminal;
    if (declaredKinds) return stageTerminalOfKind(declaredKinds.get(s.value));
    return guessTerminal(s);
  };

  // The stages the spelling heuristic classified — what the dev-build warning
  // below names. Always empty once the field declares a kind.
  const guessedStages: string[] = declaredKinds
    ? []
    : stages.filter((s) => !s.terminal && guessTerminal(s) !== undefined).map((s) => String(s.value));
  const guessWarningKey = guessedStages.length > 0
    ? JSON.stringify([ctx?.objectName ?? null, statusField ?? null, guessedStages])
    : null;
  React.useEffect(() => {
    if (guessWarningKey === null || !isDevBuild() || warnedSpellingGuesses.has(guessWarningKey)) return;
    warnedSpellingGuesses.add(guessWarningKey);
    const [objectName, field, guessed] = JSON.parse(guessWarningKey) as [string | null, string | null, string[]];
    const subject = field
      ? `field "${field}"${objectName ? ` of object "${objectName}"` : ''} declares no option \`kind\``
      : 'the authored stages name no field that declares an option `kind`';
    console.warn(
      `record:path — ${subject}, so stage(s) ${guessed.map((v) => `"${v}"`).join(', ')} ` +
        `were classified won/lost from their spelling. Declare \`kind: 'open' | 'won' | 'lost'\` ` +
        'on every option of the field to lay the path out by lifecycle instead of by name.',
    );
  }, [guessWarningKey]);

  // WHERE each stage sits. A field that declares kinds is laid out BY kind:
  // its open options as the steps, in their authored order, then its won
  // option(s) as the forward terminus, then its lost option(s) in the
  // separated group — so a lost option authored mid-list never reads as step
  // N, and a won option authored after a lost one never lands in the lost
  // group (objectstack#26612). The sort is stable, so each class keeps its
  // authored order. Without declared kinds the layout stays POSITIONAL, as
  // the spelling fallback has always drawn it.
  const KIND_RANK = { open: 0, won: 1, lost: 2 } as const;
  const classified = stages.map((stage) => ({ stage, kind: classify(stage) }));
  const placed = declaredKinds
    ? [...classified].sort((a, b) => KIND_RANK[a.kind ?? 'open'] - KIND_RANK[b.kind ?? 'open'])
    : classified;
  const pathStages: PathStage[] = placed.map((p) => p.stage);
  const stageKinds = placed.map((p) => p.kind);
  // Find the index of the FIRST lost-class stage so we can render it
  // (and any subsequent lost terminals) as a visually separated alt
  // group. Won-class stages stay inside the forward path — they're the
  // successful terminus.
  const firstLostIdx = stageKinds.findIndex((k) => k === 'lost');
  const forwardStages = firstLostIdx === -1 ? pathStages : pathStages.slice(0, firstLostIdx);
  const lostStages = firstLostIdx === -1 ? [] : pathStages.slice(firstLostIdx);
  // ── ONE classification, computed once, read by BOTH rows (objectui#5998) ──
  //
  // The desktop and the mobile row below render the same `stages[]`, and each
  // used to derive its own `terminal` from it independently — desktop from a
  // `forwardKinds` slice under an `idx === last` restriction, mobile from
  // `stageKinds` under none — so ONE stage of ONE record could paint (and,
  // since objectui#5957, announce) two different ways chosen by nothing but
  // viewport width. They diverged on TWO axes, not only the one the card named:
  //
  //   1. `idx === last`. `WON_TOKENS` matches `完成`, an ordinary mid-path word,
  //      so `草稿 → 完成 → 已归档` classified index 1 as `won`: desktop declined
  //      it (not the last forward stage), mobile marked it the goal.
  //   2. The lost slice. Desktop hardcoded `terminal: 'lost'` onto EVERY stage
  //      of the separated alt group — a group defined POSITIONALLY, as
  //      `stages.slice(firstLostIdx)` — while mobile classified each stage on
  //      its own. So in `草稿 → 失败 → 已归档`, desktop painted `已归档`
  //      destructive and announced it `closed lost`; mobile painted it plain.
  //
  // Both are settled here, in one array both rows index, so a future divergence
  // is IMPOSSIBLE rather than merely absent — two rows that happen to agree
  // would leave the defect one edit away. The rule: `lost` is a property of the
  // STAGE; `won` is the GOAL TERMINUS, so it is the last forward stage or it is
  // nothing. Positional grouping stays a LAYOUT concern and no longer overrides
  // what a stage is.
  //
  // Conservative on both axes: this can only ever STOP marking a stage as a
  // terminus, never start. No stage gains a `terminal` on either row that it
  // did not already carry on that row.
  //
  // The `idx === last` restriction guards the SPELLING guess (`完成` mid-path).
  // A declared `won` is no guess, and the by-kind layout above has already put
  // every won option at the forward tail, so each one is a terminus
  // (objectstack#26612).
  const lastForwardIdx = forwardStages.length - 1;
  const stageTerminals: Array<'won' | 'lost' | undefined> = stageKinds.map((kind, idx) =>
    kind === 'won' ? (declaredKinds || idx === lastForwardIdx ? 'won' : undefined) : kind,
  );

  let currentIdx = pathStages.findIndex((s) => s.value === current);
  if (currentIdx < 0) currentIdx = -1;
  const currentInLost = firstLostIdx !== -1 && currentIdx >= firstLostIdx;

  if (pathStages.length === 0) {
    // Names the field when the derivation had an object definition to read
    // and found no picklist options on `statusField` (objectui#11106): the
    // author learns which field to fix, or that `stages` must be authored.
    // With no definition bound (a designer palette, a host still loading),
    // nothing is known about the field, so the plain wording stays.
    const underivable = derivesStages && !!statusField && objectSchema != null;
    return (
      <div className={className} {...designer}>
        <div className="text-xs text-muted-foreground italic px-3 py-2 border border-dashed rounded">
          {underivable
            ? `record:path — no stages configured, and field "${statusField}" has no picklist options to derive them from`
            : 'record:path — no stages configured'}
        </div>
      </div>
    );
  }

  // The rail: a 6px track segment. Completed reads as travelled (emerald,
  // matching the approvals readout's `done`), current as where the record
  // sits (accent), upcoming as untravelled track. A `lost` terminal tints
  // destructive; an unreached `won` terminus stays a faint emerald so the
  // goal is legible without being a surface you could press.
  const railClass = (state: StageState, terminal?: 'won' | 'lost') =>
    cn(
      'h-1.5 w-full rounded-full',
      terminal === 'lost' && (state === 'current' ? 'bg-destructive' : 'bg-destructive/25'),
      terminal !== 'lost' && state === 'current' && 'bg-primary',
      terminal !== 'lost' && state === 'completed' && 'bg-emerald-500',
      terminal !== 'lost' && state === 'upcoming' && (terminal === 'won' ? 'bg-emerald-500/30' : 'bg-muted'),
    );

  // Emphasis by TYPE WEIGHT, not by a filled box — the one cue a readout can
  // spend without implying it can be pressed.
  const labelClass = (state: StageState, terminal?: 'won' | 'lost') =>
    cn(
      'block min-w-0 text-xs',
      state === 'current' && (terminal === 'lost' ? 'font-medium text-destructive' : 'font-medium text-foreground'),
      state === 'completed' && 'font-normal text-muted-foreground',
      state === 'upcoming' && 'font-normal text-muted-foreground',
    );

  // ── The stage's STATE, in its ACCESSIBLE NAME (objectui#5916) ──────────────
  //
  // Travelled / upcoming / lost used to reach a screen reader through colour and
  // a glyph, and the glyph is `aria-hidden` decoration, so a rejected stage
  // announced exactly like an unreached one — WCAG 2.2 SC 1.4.1. `aria-current`
  // marked the current stage and nothing else.
  //
  // Shape: an `aria-label` on the listitem, NOT visually-hidden text inside it.
  // That is a measurement, not a preference — `listitem` takes its name from the
  // AUTHOR only (it is not a name-from-contents role), so `sr-only` text placed
  // in the item computes to an EMPTY accessible name and would satisfy a DOM
  // assertion while delivering nothing to the accessibility tree. The composed
  // label re-states `stage.label` — the same already-picklist-localized variable
  // the visible text renders — so the name can never drift from what is on
  // screen, and the ✓/✗ stay decorative.
  const stageAriaLabel = (label: string, state: StageState, terminal?: 'won' | 'lost'): string => {
    if (terminal === 'lost') {
      return state === 'current'
        ? t('detail.pathStageLostCurrent', { stage: label })
        : t('detail.pathStageLostUpcoming', { stage: label });
    }
    // ── The GOAL terminus, when it has NOT been reached (objectui#5957) ────
    //
    // `railClass` above paints an unreached `won` terminus `bg-emerald-500/30`
    // where an ordinary unreached stage gets `bg-muted` — its own note calls
    // this "a faint emerald so the goal is legible". That legibility was carried
    // by HUE ALONE: two stages ahead of the record painted differently and
    // announced identically as `{{stage}}, upcoming`. Same WCAG 2.2 SC 1.4.1
    // class objectui#5916 closed, on the one distinction it left behind, and
    // reachable without authors opting in — `classify()` reaches `won` from an
    // explicit `terminal: 'won'` AND from the `WON_TOKENS` heuristic.
    //
    // Scoped to `upcoming` deliberately, and that scope is a MEASUREMENT of the
    // stylesheet above rather than a preference. The defect is information
    // carried by colour alone, so the name may only restate a distinction the
    // colour actually makes:
    //
    //   • upcoming  + won → `bg-emerald-500/30`, against `bg-muted` for a plain
    //                       upcoming stage. A real distinction: it gets a name.
    //   • current   + won → `bg-primary`, identical to every other current
    //                       stage. No visual distinction exists, so announcing
    //                       one would GIVE a screen-reader user information a
    //                       sighted user does not get — the mirror image of the
    //                       defect, and dead copy in ten packs besides.
    //   • completed + won → `bg-emerald-500`, again identical to every other
    //                       completed stage. Same answer.
    //
    // So a REACHED goal terminus keeps announcing as an ordinary current /
    // completed stage. One new key, not a pair.
    //
    // `terminal` here is the SAME value `renderStage` hands `railClass`, so the
    // name tracks the paint on each row by construction, not by a second and
    // drift-prone classification.
    if (terminal === 'won' && state === 'upcoming') return t('detail.pathStageWonUpcoming', { stage: label });
    if (state === 'current') return t('detail.pathStageCurrent', { stage: label });
    if (state === 'completed') return t('detail.pathStageCompleted', { stage: label });
    return t('detail.pathStageUpcoming', { stage: label });
  };

  const renderStage = (o: {
    key: string;
    stage: PathStage;
    state: StageState;
    terminal?: 'won' | 'lost';
    className?: string;
    labelClassName?: string;
    /** The label's full text as a `title`, for a row whose labels can be cut. */
    labelTitle?: string;
    /** A line of the compact phone path's stage list: a short rail beside the name. */
    listLine?: boolean;
  }) => {
    const listLine = o.listLine === true;
    // A stage is a press only behind the opt-in, never the stage the record
    // already stands on (there is nowhere to move to), and never a stage the
    // field's blocking state machine cannot reach from the stored value.
    const press = stageChange.pressable && o.state !== 'current' && stageChange.admits(o.stage.value);
    const face = (
      <>
        <span
          aria-hidden="true"
          data-stage-rail=""
          className={cn(railClass(o.state, o.terminal), listLine && 'w-6 shrink-0')}
        />
        <span
          className={cn(
            labelClass(o.state, o.terminal),
            o.labelClassName,
            press && !stageChange.held && 'group-hover:text-foreground group-hover:underline',
          )}
          title={o.labelTitle}
        >
          {o.terminal === 'lost' && <span aria-hidden="true" className="me-1 opacity-70">✗</span>}
          {o.terminal !== 'lost' && o.state === 'completed' && (
            <span aria-hidden="true" className="me-1 text-emerald-600 dark:text-emerald-400 font-medium">✓</span>
          )}
          {o.stage.label}
        </span>
      </>
    );
    return (
      <div
        key={o.key}
        role="listitem"
        data-stage-state={o.state}
        data-stage-terminal={o.terminal}
        aria-current={o.state === 'current' ? 'step' : undefined}
        aria-label={stageAriaLabel(o.stage.label, o.state, o.terminal)}
        className={cn('flex flex-col gap-1.5', listLine && 'flex-row items-center gap-2', o.className)}
      >
        {press ? (
          <StagePressButton
            change={stageChange}
            heldReasonId={listLine ? phoneHeldId : undefined}
            aria-label={t('detail.pathStageChangeAction', { stage: o.stage.label })}
            onClick={() => stageChange.request(o.stage)}
            className={cn(
              'group flex min-w-0 w-full flex-col gap-1.5 rounded-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-70',
              stageChange.busy && 'disabled:cursor-wait',
              listLine && 'min-h-11 flex-row items-center gap-2 text-start',
            )}
          >
            {face}
          </StagePressButton>
        ) : (
          face
        )}
      </div>
    );
  };

  // The compact phone path's reading (objectstack#34595). A stage's state is
  // the one the phone row has always given it; the step counts the forward
  // stages, and a record standing on a lost stage, or on no stage, shows no
  // step: neither is a step along the path.
  const phoneStateOf = (idx: number): StageState => {
    const isLost = stageTerminals[idx] === 'lost';
    if (idx === currentIdx) return 'current';
    return !isLost && !currentInLost && currentIdx >= 0 && idx < currentIdx ? 'completed' : 'upcoming';
  };
  const currentStage: PathStage | undefined = currentIdx >= 0 ? pathStages[currentIdx] : undefined;
  const currentTerminal = currentIdx >= 0 ? stageTerminals[currentIdx] : undefined;
  const phoneStep: string | null =
    currentIdx >= 0 && !currentInLost
      ? t('form.stepOf', {
          current: currentIdx + 1,
          total: forwardStages.length,
          defaultValue: 'Step {{current}} of {{total}}',
        })
      : null;

  return (
    <div className={cn('@container w-full', className)} {...designer}>
      {/* Desktop, at `sm` and a path of `@sm` or wider: forward rail → optional lost-alt group */}
      <div
        className="hidden sm:@sm:flex w-full items-start gap-2"
        {...railAria}
      >
        <div className="flex min-w-0 items-start gap-1.5" style={shareOf(forwardStages.length)}>
          {forwardStages.map((stage, idx) => {
            const isCompleted = !currentInLost && currentIdx >= 0 && idx < currentIdx;
            const isCurrent = !currentInLost && idx === currentIdx;
            return renderStage({
              key: `${stage.value}-${idx}`,
              stage,
              state: isCurrent ? 'current' : isCompleted ? 'completed' : 'upcoming',
              terminal: stageTerminals[idx],
              className: 'flex-1 min-w-0',
              // The won terminus wraps like the alt group's stages (#25895);
              // an ordinary stage keeps its one truncated line.
              labelClassName: stageTerminals[idx] ? TERMINAL_LABEL_CLASS : 'text-center truncate',
            });
          })}
        </div>
        {lostStages.length > 0 && (
          // Separated alt-terminus group — a gap and a divider, so it does not
          // read as "step N+1" in the forward path. That separation is PURELY
          // VISUAL, and deliberately carries no accessible name (objectui#5956).
          //
          // It used to label this bare `div` "Alternative terminal stages"
          // through ARIA. A `div` has the `generic` role, which browsers do not
          // expose an accessible name on, so that string reached nobody: it was
          // INERT, not merely untranslated, and translating it would have shipped
          // copy to ten packs that no user can hear. The two live options were to
          // give this wrapper a role that takes a name (`group`) or to drop the
          // label. Dropping it wins on three measurements:
          //
          //   1. Nothing is lost. The label was never announced, so no user's
          //      experience changes by removing it — whereas NAMING the group is
          //      new verbosity on every traversal of this row.
          //   2. It would be redundant. Every stage inside already announces
          //      `closed lost` in the session locale (objectui#5916,
          //      `detail.pathStageLost*`), so "these are alternative terminal
          //      stages" is already carried item by item, in the one place
          //      `role="list"` can carry it. The forward/alt distinction is
          //      ALREADY in the accessible name.
          //   3. It would fork the two rows. The mobile row below renders every
          //      stage in ONE flat list with no alt group at all, so a named
          //      group here would make one control expose two different
          //      structures by viewport — against the invariant
          //      `record-path.stageStateAccessibleName.i18n.test.tsx` states
          //      ("both rows carry identical names").
          //
          // So the wrapper stays a presentational box.
          <div
            className="flex min-w-0 items-start gap-1.5 ps-2 border-s border-border/40"
            style={shareOf(lostStages.length)}
          >
            {lostStages.map((stage, lIdx) => {
              const absIdx = firstLostIdx + lIdx;
              return renderStage({
                key: `${stage.value}-lost-${lIdx}`,
                stage,
                state: absIdx === currentIdx ? 'current' : 'upcoming',
                terminal: stageTerminals[absIdx],
                className: 'flex-1 min-w-0',
                labelClassName: TERMINAL_LABEL_CLASS,
              });
            })}
          </div>
        )}
      </div>

      {/* Mobile: compact path, also for any path narrower than `@sm` — rail segments, the summary line, then the stage list (PHONE_* constants above) */}
      <div className="sm:@sm:hidden w-full" data-record-path-compact="">
        {/* The progress bar is decoration: the summary line and the stage
            list below carry every stage's name and state. */}
        <div aria-hidden="true" className={PHONE_RAIL_ROW_CLASS} data-record-path-rails="">
          {pathStages.map((stage, idx) => (
            <span
              key={`${stage.value}-${idx}-r`}
              data-stage-rail=""
              data-stage-state={phoneStateOf(idx)}
              data-stage-terminal={stageTerminals[idx]}
              // The lost group stands apart from the forward stages, as on
              // the desktop rail, so "Step N of M" counts what it reads as.
              className={cn(
                railClass(phoneStateOf(idx), stageTerminals[idx]),
                PHONE_RAIL_SEGMENT_CLASS,
                idx === firstLostIdx && idx > 0 && 'ms-1',
              )}
            />
          ))}
        </div>
        <button
          type="button"
          aria-expanded={phoneListOpen}
          onClick={() => setPhoneListOpen((open) => !open)}
          className={PHONE_SUMMARY_CLASS}
          data-record-path-summary=""
        >
          {phoneStep !== null && <span className="shrink-0">{phoneStep}</span>}
          {phoneStep !== null && currentStage && <span aria-hidden="true">·</span>}
          {currentStage ? (
            <span
              className={cn(
                PHONE_SUMMARY_STAGE_CLASS,
                currentTerminal === 'lost' ? 'text-destructive' : 'text-foreground',
              )}
            >
              {currentTerminal === 'lost' && <span aria-hidden="true" className="me-1 opacity-70">✗</span>}
              {currentStage.label}
            </span>
          ) : (
            <span className="min-w-0">{t('detail.pathLabel')}</span>
          )}
          <ChevronDown
            aria-hidden="true"
            className={cn('ms-auto h-4 w-4 shrink-0 transition-transform', phoneListOpen && 'rotate-180')}
          />
        </button>
        {phoneListOpen && stageChange.pressable && stageChange.held && (
          <p id={phoneHeldId} data-stage-held-reason="" className="mb-2 mt-1 text-xs text-muted-foreground">
            {stageChange.held}
          </p>
        )}
        {/* Collapsed by CSS, not unmounted: closed, the list is out of the
            layout and the accessibility tree alike. */}
        <div
          className={cn('mt-1 flex-col gap-1', phoneListOpen ? 'flex' : 'hidden')}
          data-record-path-stage-list=""
          {...railAria}
        >
          {pathStages.map((stage, idx) =>
            renderStage({
              key: `${stage.value}-${idx}-m`,
              stage,
              state: phoneStateOf(idx),
              terminal: stageTerminals[idx],
              className: 'w-full min-w-0',
              labelClassName: PHONE_LIST_LABEL_CLASS,
              listLine: true,
            }),
          )}
        </div>
      </div>

      {/* A refused move, in place under the rails — the server's own reason
          (`stageRefusalLines`), shown once for both rows. */}
      {stageChange.refusal && (
        <div
          role="alert"
          data-stage-change-refusal=""
          className="mt-2 rounded-md border border-destructive/20 bg-destructive/10 px-2 py-1 text-xs text-destructive"
        >
          <ul className="space-y-0.5">
            {stageChange.refusal.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      {stageChange.pressable && stageChange.dialog}
    </div>
  );
};

export default RecordPathRenderer;
