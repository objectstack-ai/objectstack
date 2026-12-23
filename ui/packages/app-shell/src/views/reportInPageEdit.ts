// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39374 — a report is designed on its own page inside the shell's
 * design mode (epic objectstack#39368), the model the dashboard set
 * (`DashboardInPageEditor.tsx`, objectstack#39371).
 *
 * While the mode is on, the report on screen is the item selected, and its
 * page draws its editor over the report as its author wrote it (the layered
 * read's authored document, never the served, translated copy,
 * objectstack#35008): the report builder for a report it can hold, the report
 * inspector panel beside the report for a joined or pre-dataset one
 * (`opensInBuilder`). Outside the mode, the page header's Edit enters the
 * mode with this report selected.
 *
 * Neither editor has a Save, Discard or Close of its own: the mode's bar is
 * the one Save/Cancel on screen. The report as edited is staged under the
 * report's key ({@link reportChangeKey}), not held by the page, so it survives
 * a move to another page and back; the bar's 「Save」 commits it
 * ({@link commitStagedReport}: written where Studio's would, and published in
 * the same act, so every member sees it on their next read), and its
 * 「Cancel」 drops it, which leaves the page read-only. The menu's entries that
 * open the report reference that key, so a save publishes the report before
 * the menu that points at it.
 *
 * Where a save lands is `resolveInPlaceEditTarget`'s answer
 * (objectstack#36716): the package the report is served from when it is
 * writable, else the app's customization package `<base>.custom` (ADR-0146),
 * asked of the ensure door at the commit only. A report that cannot be saved
 * is refused when it is selected, and drawn read-only with the reason
 * (`useDesignModeRefusal`): where Studio's Customize is refused up front (the
 * ensure door walled for this caller, no listed base version to declare the
 * override at, no package to save into), over a draft already pending where
 * the save would land, and when the authored document cannot be read. The
 * commit judges again, and its publish is pinned to the published row read
 * when the report was opened (objectstack#39372): when another admin
 * published it since, the commit is refused and the edit stays staged.
 * objectstack#41934 — an unfinished report (an Order item added and left
 * empty, a chart with no axes yet, a joined report with no block) is held at
 * the commit, as Studio held it (`reportHeldEdit`, objectstack#27785): nothing
 * is sent, the save's result list says what it still needs, and the edit
 * stays staged.
 *
 * objectstack#43802 — on an installed app's report, a name or description, of
 * the report or of a joined report's block,
 * typed outside the source language is saved as that language's translation,
 * and the text the other languages read stays as it was
 * (`itemTextTranslation.ts`); the editor says in which language it shows.
 *
 * Who may design a report is the dashboard's gate (epic decision 1): a
 * workspace admin holding metadata authoring, on a package Studio lists
 * (`useStudioEntryGate`).
 *
 * @module
 */

import * as React from 'react';
import { useObjectTranslation } from '@object-ui/i18n';
import { authoredBuffer, extractDraftBody, formatMetadataError, type AuthoredLayers } from '@object-ui/data-objectstack';
import {
  ensureInPlaceSaveTarget,
  inPlaceSaveBody,
  resolveInPlaceEditTarget,
  saveInPlace,
  type InPlaceEditTarget,
  type InPlaceSaveTargetDoors,
} from './runtime-metadata-persistence.js';
import { inPlacePinFor, inPlacePublishAddress, publishedPinAt } from './inPlacePublishPin.js';
import { type DraftPin, loadDraftPinSchemas } from './metadata-admin/draftVersionGuard.js';
import { useStudioEntryGate } from '../hooks/useStudioDesignGate.js';
import {
  designModeChangedElsewhere,
  designModeItemKey,
  type DesignModeHeld,
  useDesignMode,
  useDesignModeChange,
  useDesignModeRefusal,
  useDesignModeSelected,
} from '../layout/designMode.js';
import { studioPackagePath } from './studio-design/studioAddress.js';
import { t as tStudio, tFormat, useMetadataLocale, type SupportedLocale } from './metadata-admin/i18n.js';
import { servedReportTextOf, type ServedReportText } from './studio-design/servedReportText.js';
import { reportHeldEdit } from './studio-design/metadataError.js';
import { emitMetadataRefresh } from '../assistant/assistantBus.js';
import { planItemTexts, stagedTextLanguage, storesTextsOnly, useItemTextNote, writeItemTexts } from './itemTextTranslation.js';

/** Where a report's commit would write, as read at the selection (nothing is written to read it). */
export type WritableReportEditTarget = Exclude<InPlaceEditTarget, { kind: 'refused' }>;

/** Why a report cannot be designed here. */
export type ReportEditRefusal =
  | { kind: 'refused'; reason: 'no-package'; detail?: string }
  | { kind: 'refused'; reason: 'walled' }
  /** `packageId`: where the draft is pending, `null` for a report that names no package. */
  | { kind: 'refused'; reason: 'pending-draft'; packageId: string | null }
  | { kind: 'refused'; reason: 'unserved' }
  | { kind: 'refused'; reason: 'no-version'; base: string }
  | { kind: 'refused'; reason: 'load-failed'; detail?: string };

/** What opening a report for design found. */
export type ReportEditOpening =
  | {
      kind: 'ready';
      target: WritableReportEditTarget;
      /** The report as its author wrote it: the buffer the editor opens on. */
      body: Record<string, unknown>;
      /** The layered read's published document, paired with the served copy for its served text. */
      published: Record<string, unknown> | null;
      /**
       * objectstack#39372 — the published row at the address the commit
       * publishes to, as read here: the pin its publish is sent with.
       */
      publishPin: DraftPin | null;
    }
  | ReportEditRefusal;

/** The metadata client calls {@link openReportForEdit} makes. */
export interface ReportEditReader {
  getDraft(type: string, name: string, options?: { packageId?: string }): Promise<unknown>;
  layered(type: string, name: string, options?: { packageId?: string }): Promise<unknown>;
}

/** What {@link openReportForEdit} is told besides the report. */
export interface ReportEditOpenOptions {
  doors?: Pick<InPlaceSaveTargetDoors, 'listPackages'>;
  /** The ensure door refuses this caller on this deployment (`useCustomizeDoorWalled`). */
  walled?: boolean;
}

/**
 * Open the report `name`, served from `packageId`, for design: where a save
 * would land, and the report as authored there (`authoredBuffer`, the reading
 * the Studio editors share). Reads only: the customization pair is never
 * created here. Refused where Studio's Customize would be, over a draft
 * already pending where the save would land (the served package, or a
 * customization pair the list names), when the authored document is a draft
 * this caller cannot read, and when there is nothing authored to read:
 * ⛔ never the served copy, the translated document the save must not store.
 */
export async function openReportForEdit(
  name: string,
  packageId: string | null,
  client: ReportEditReader,
  options: ReportEditOpenOptions = {},
): Promise<ReportEditOpening> {
  const target = await resolveInPlaceEditTarget(packageId, options.doors);
  if (target.kind === 'refused') return { kind: 'refused', reason: 'no-package', detail: target.reason };
  if (target.kind === 'customization' && options.walled) return { kind: 'refused', reason: 'walled' };
  const at = packageId ? { packageId } : {};
  // A customization pair the list already names is probed for a pending
  // draft of this report: the commit writes there.
  const pairAt =
    target.kind === 'customization' && target.pair && target.pair !== packageId ? { packageId: target.pair } : null;
  try {
    const [layers, servedDraft, pairDraft, pairLayers] = await Promise.all([
      client.layered('report', name, at),
      client.getDraft('report', name, at),
      pairAt ? client.getDraft('report', name, pairAt) : Promise.resolve(null),
      // objectstack#39372 — the published row where the commit publishes, when that is the pair.
      pairAt ? client.layered('report', name, pairAt) : Promise.resolve(null),
    ]);
    const pending = extractDraftBody(servedDraft);
    // A commit into the package the report is served from (or, naming none,
    // where it lives) is refused over a draft pending there: refused here.
    if (pending && target.kind !== 'customization') return { kind: 'refused', reason: 'pending-draft', packageId };
    if (pairAt && extractDraftBody(pairDraft)) return { kind: 'refused', reason: 'pending-draft', packageId: pairAt.packageId };
    const authored = authoredBuffer('report', layers as AuthoredLayers, pending);
    if (authored.kind === 'unserved') return { kind: 'refused', reason: 'unserved' };
    if (Object.keys(authored.body).length === 0) return { kind: 'refused', reason: 'load-failed' };
    const body = authored.body as Record<string, unknown>;
    if (target.kind === 'customization' && (await inPlaceSaveBody(body, target)) === null) {
      return { kind: 'refused', reason: 'no-version', base: target.base };
    }
    const lay = layers as { effective?: unknown; code?: unknown } | null;
    const published = (lay?.effective ?? lay?.code ?? null) as Record<string, unknown> | null;
    // objectstack#39372 — the published row the commit's publish is pinned
    // to, read at the address it publishes to: the served package (or none),
    // the pair the list names, nothing yet where no pair is listed.
    const publishAt = inPlacePublishAddress(target);
    const publishPin = !publishAt ? ({ ifNoneMatch: '*' } as const) : publishedPinAt(await loadDraftPinSchemas(), pairAt ? pairLayers : layers);
    return { kind: 'ready', target, body, published, publishPin };
  } catch (err) {
    return { kind: 'refused', reason: 'load-failed', detail: formatMetadataError(err) };
  }
}

/** Why a report cannot be designed here, in the viewer's language. */
export function reportRefusalText(
  refused: ReportEditRefusal,
  ctx: { name: string; locale: SupportedLocale | string; pendingDraft: string },
): string {
  switch (refused.reason) {
    case 'no-package':
      return tStudio('engine.studio.customize.noPackage', ctx.locale);
    case 'walled':
      return tStudio('engine.studio.customize.walled', ctx.locale);
    case 'pending-draft':
      return refused.packageId
        ? tFormat('engine.studio.customize.pendingDraft', ctx.locale, { package: refused.packageId })
        : ctx.pendingDraft;
    case 'unserved':
      return tStudio('engine.studio.refusal.draftUnreadable', ctx.locale);
    case 'no-version':
      return tFormat('engine.studio.customize.noVersion', ctx.locale, { package: refused.base });
    default:
      return tFormat('engine.edit.loadFailed', ctx.locale, {
        type: 'report',
        name: ctx.name,
        message: refused.detail ?? tStudio('engine.form.notFound', ctx.locale),
      });
  }
}

/** What the design mode stages for a report: the report as edited, and what it was opened from. */
export interface StagedReport {
  /** Where the commit writes, as read at the selection. */
  readonly target: WritableReportEditTarget;
  /** The report as edited. */
  readonly draft: Record<string, unknown>;
  /** The report as authored when it was opened, before any change. */
  readonly authored: Record<string, unknown>;
  /** The layered read's published document as opened. */
  readonly published: Record<string, unknown> | null;
  /**
   * objectstack#39372 — the published row the report was opened over, as the
   * pin the commit's publish is sent with; absent or `null`, unpinned.
   */
  readonly publishPin?: DraftPin | null;
  /**
   * objectstack#43802 — the session language its names were typed in; absent,
   * the commit stores every name as typed.
   */
  readonly language?: string;
}

/**
 * The key the design mode stages a report's change under: the mode's item
 * key, the one a menu entry that opens the report references
 * (`menuReferences`), so a save commits the report before that menu.
 */
export function reportChangeKey(name: string): string {
  return designModeItemKey('report', name);
}

/** The client a report's commit writes through. */
export type ReportEditClient = ReportEditReader & {
  save: (...args: any[]) => Promise<unknown>;
  publish: (...args: any[]) => Promise<unknown>;
  reset: (...args: any[]) => Promise<unknown>;
};

/** What the commit says when it cannot write, in the viewer's language. */
export interface ReportCommitTexts {
  readonly pendingDraft: string;
  /** No version of `base` is listed to declare the override at. */
  readonly noVersion: (base: string) => string;
  /** objectstack#39372 — somebody else published the report since it was opened. */
  readonly changedElsewhere: string;
}

/**
 * The write the bar's 「Save」 makes for a staged report: the customization
 * pair asked for (and made) when the target is one, then the body written
 * there and published in the same act. A customization's body declares the
 * override of its base; any other writes the report as edited. Answers
 * {@link DesignModeHeld} and writes nothing, the pair not asked for either,
 * while the report as edited is unfinished (`reportHeldEdit`, objectstack#41934):
 * the line names what it still needs, in `ctx.locale`. Throws the
 * reason it did not land, which the mode's result list shows: the door's own
 * message, a draft that came to be pending since the selection, a body with
 * no version to declare the override at, a publish somebody else landed since
 * the report was opened (the publish is pinned to the row read then,
 * objectstack#39372: nothing is written over theirs).
 */
export async function commitStagedReport(
  name: string,
  staged: StagedReport,
  ctx: {
    client: ReportEditClient;
    dataSource?: object | null;
    doors?: InPlaceSaveTargetDoors;
    texts: ReportCommitTexts;
    /** The designer's language, for the held line (`useMetadataLocale`). */
    locale?: SupportedLocale;
  },
): Promise<DesignModeHeld | void> {
  const locale = ctx.locale ?? 'en-US';
  // objectstack#43802 — an installed app's report keeps the names it was
  // opened with, and those typed in another language are written beside it.
  const plan =
    staged.target.kind === 'customization' && staged.language
      ? await planItemTexts({ opened: staged.authored, edited: staged.draft, language: staged.language })
      : { body: staged.draft, translation: null };
  const held = reportHeldEdit(plan.body, locale);
  if (held) return { held: tFormat('engine.studio.held.lineExplicit', locale, { clause: held.clause }) };
  const body = staged.target.kind === 'customization' ? await inPlaceSaveBody(plan.body, staged.target) : plan.body;
  if (!body) throw new Error(ctx.texts.noVersion(staged.target.kind === 'customization' ? staged.target.base : ''));
  let outcome: Awaited<ReturnType<typeof saveInPlace>>;
  try {
    const target = await ensureInPlaceSaveTarget(staged.target, ctx.doors);
    if (plan.translation && target.kind === 'customization') {
      await writeItemTexts({ type: 'report', name, ...plan.translation }, target.packageId, ctx.texts, { client: ctx.client });
      emitMetadataRefresh();
      if (storesTextsOnly(plan, staged.authored, target.base)) return;
    }
    outcome = await saveInPlace('report', name, body, target, {
      metadataClient: ctx.client as any,
      dataSource: (ctx.dataSource ?? null) as any,
      publishPin: inPlacePinFor(staged.target, target, staged.publishPin),
    });
  } catch (err) {
    // objectui#11583: a refused save is said with the door's message.
    throw Object.assign(new Error(formatMetadataError(err)), { cause: err });
  }
  if (outcome === 'pending-draft') throw new Error(ctx.texts.pendingDraft);
  if (outcome === 'published-moved') throw new Error(ctx.texts.changedElsewhere);
}

/** One report page under the design mode. */
export interface ReportInPageEdit {
  /** The gate lets this principal design the report's package, the mode on or off (objectstack#42831: who the customization mark is for). */
  authoring: boolean;
  /** Outside the mode, the header's Edit is offered: the gate lets this principal in, and the mode can be on here. */
  offered: boolean;
  /** Under the mode, the report is drawn in its editor: selected, checked, and not refused. */
  editing: boolean;
  /** Under the mode, why the report cannot be changed here, or `null`; drawn read-only with it. */
  refusal: string | null;
  /** The report as edited (staged, else as opened); `null` unless {@link ReportInPageEdit.editing}. */
  draft: Record<string, unknown> | null;
  /** The report as authored when it was opened; `null` unless editing. */
  authored: Record<string, unknown> | null;
  /** The served text of the report's name and description, paired with what it was opened from; `null` unless editing. */
  servedText: ServedReportText | null;
  /** objectstack#43802 — the line saying in which language a name typed here shows; `null` where it changes the name itself. */
  languageNote: string | null;
  /** objectstack#43802 — a name typed here outside the source language is saved as its translation. */
  namesTranslated: boolean;
  /** A change to this report is staged. */
  dirty: boolean;
  /** Enter the mode with this report selected; `false` when the mode refuses (it says why). */
  open: () => boolean;
  /**
   * objectstack#42831 — the stored report was replaced outside this edit (the
   * shipped one restored): the staged change, made over the replaced
   * document, is dropped, and the report is opened again.
   */
  reopen: () => void;
  /** The report as edited, from the one it is now: several in one event build on each other. */
  update: (fn: (draft: Record<string, unknown>) => Record<string, unknown>) => void;
  /** An inspector patch, merged into the report as edited. */
  patch: (patch: Record<string, unknown>) => void;
}

/**
 * The design of one report page under the shell's design mode
 * (objectstack#39374): the gate, the selection-time check, and the report as
 * edited (staged with the mode under {@link reportChangeKey}). `label` is what
 * the save's result list calls the report; `ownerPackageId` is the package the
 * gate reads (the report's, else the app's), `servedPackageId` the package the
 * report is served from, where it is read and saved; `onSaved` runs after a
 * commit that landed (the page's metadata refresh).
 */
export function useReportInPageEdit({
  name,
  label,
  ownerPackageId,
  servedPackageId,
  served,
  client,
  dataSource,
  doors,
  walled = false,
  onSaved,
}: {
  name: string;
  label: string;
  ownerPackageId: string | null;
  servedPackageId: string | null;
  served: Record<string, unknown> | null | undefined;
  client: ReportEditClient | null | undefined;
  dataSource?: object | null;
  doors?: InPlaceSaveTargetDoors;
  walled?: boolean;
  onSaved?: () => Promise<unknown> | void;
}): ReportInPageEdit {
  const { t, language } = useObjectTranslation();
  const locale = useMetadataLocale();
  const mode = useDesignMode();
  const gated = useStudioEntryGate(ownerPackageId ? studioPackagePath(ownerPackageId) : null) !== null;
  const selected = useDesignModeSelected('report', name || null);
  const change = useDesignModeChange<StagedReport>(reportChangeKey(name));

  const pendingDraft = t('report.inPageEdit.pendingDraft', {
    defaultValue: 'This report has unpublished changes in App Studio. Publish or discard them there, then edit it here.',
  });

  // A commit re-reads the report: if the mode stays on (another item failed),
  // the page draws what was published, not what it opened.
  const [generation, setGeneration] = React.useState(0);
  const item = gated && client && name ? `${name}#${generation}` : null;
  const [opened, setOpened] = React.useState<{ item: string; ready: Extract<ReportEditOpening, { kind: 'ready' }> } | null>(null);
  const refusal = useDesignModeRefusal(item, async () => {
    if (!client) return null;
    const answer = await openReportForEdit(name, servedPackageId, client, { doors, walled });
    if (answer.kind === 'refused') return reportRefusalText(answer, { name, locale, pendingDraft });
    if (item) setOpened({ item, ready: answer });
    return null;
  });

  const fromOpened: StagedReport | null =
    opened && opened.item === item
      ? {
          target: opened.ready.target,
          draft: opened.ready.body,
          authored: opened.ready.body,
          published: opened.ready.published,
          publishPin: opened.ready.publishPin,
        }
      : null;
  const current = change.value ?? fromOpened;
  const editing = selected && item !== null && !refusal.checking && refusal.reason === null && current !== null;

  const namesTranslated = editing && current?.target.kind === 'customization';
  const servedText = React.useMemo(
    () =>
      editing && current
        ? servedReportTextOf(current.published, served as Record<string, unknown> | null, { routed: namesTranslated })
        : null,
    [editing, current?.published, served, namesTranslated],
  );
  const languageNote = useItemTextNote({ active: namesTranslated, published: current?.published, served, locale });

  const texts = React.useMemo<ReportCommitTexts>(
    () => ({
      pendingDraft,
      noVersion: (base) => tFormat('engine.studio.customize.noVersion', locale, { package: base }),
      changedElsewhere: designModeChangedElsewhere(t),
    }),
    [pendingDraft, locale, t],
  );
  const onSavedRef = React.useRef(onSaved);
  React.useLayoutEffect(() => {
    onSavedRef.current = onSaved;
  });
  const commit = React.useCallback(
    async (staged: StagedReport): Promise<DesignModeHeld | void> => {
      if (!client) throw new Error(texts.pendingDraft);
      const held = await commitStagedReport(name, staged, { client, dataSource, doors, texts, locale });
      // Held: nothing was written, so there is nothing new to read.
      if (held) return held;
      await Promise.resolve(onSavedRef.current?.()).catch(() => {});
      setGeneration((g) => g + 1);
    },
    [name, client, dataSource, doors, texts, locale],
  );
  const resultLabel = t('designMode.results.report', { name: label, defaultValue: 'Report: {{name}}' });

  // Several edits in one event build on each other: the latest is read here,
  // and set again from the staging area on every render.
  const latest = React.useRef<StagedReport | null>(current);
  React.useLayoutEffect(() => {
    latest.current = editing ? current : null;
  });
  const stage = change.stage;
  const update = React.useCallback(
    (fn: (draft: Record<string, unknown>) => Record<string, unknown>) => {
      const base = latest.current;
      if (!base) return;
      const typedIn = stagedTextLanguage({ opened: base.authored, edited: base.draft, language: base.language }, language);
      const next = { ...base, draft: fn(base.draft), language: typedIn };
      latest.current = next;
      stage(next, commit, { label: resultLabel });
    },
    [stage, commit, resultLabel, language],
  );

  const enterOpening = mode?.enterOpening;
  const open = React.useCallback(
    () => (enterOpening && name ? enterOpening({ select: { type: 'report', name } }) : false),
    [enterOpening, name],
  );

  const unstage = change.unstage;
  const reopen = React.useCallback(() => {
    unstage();
    setGeneration((g) => g + 1);
  }, [unstage]);

  return {
    authoring: gated && !!client,
    offered: gated && !!client && !!mode && mode.available && !mode.active,
    editing,
    refusal: selected && item !== null ? refusal.reason : null,
    draft: editing ? current!.draft : null,
    authored: editing ? current!.authored : null,
    servedText,
    languageNote,
    namesTranslated,
    dirty: change.value !== undefined,
    open,
    reopen,
    update,
    patch: React.useCallback((p: Record<string, unknown>) => update((doc) => ({ ...doc, ...p })), [update]),
  };
}
