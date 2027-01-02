/**
 * objectstack#36372 — designing a dashboard on its own page, for the people
 * who may design its package; since objectstack#39371, inside the shell's
 * design mode (epic objectstack#39368).
 *
 * While the mode is on, a dashboard on screen is the item selected, and its
 * page draws it editable over the dashboard as it is stored (never the
 * served, translated copy): the cards draw dashed and can be dragged,
 * corner-resized and clicked; the panel at the right is Studio's own
 * dashboard panels, as they stand (`DashboardWidgetInspector` for a selected
 * card, `DashboardDefaultInspector` for the page and its filters). Outside the
 * mode, the page header's Edit enters the mode with this dashboard selected.
 *
 * The edit has no Save or Discard of its own: the mode's bar is the one
 * Save/Cancel on screen. The document as edited is staged under the
 * dashboard's key ({@link dashboardChangeKey}), not held by the page, so it
 * survives a move to another page and back; the bar's 「Save」 commits it
 * ({@link commitStagedDashboard}: written where Studio's would, and published
 * in the same act, so it applies to everyone at once without the app's package
 * being published), and its 「Cancel」 drops it, which leaves the page
 * read-only. The menu's entries that open the dashboard reference that key,
 * so a save publishes the dashboard before the menu that points at it.
 *
 * Where a save lands is {@link resolveDashboardEditTarget}'s answer: the
 * owning package when it is writable, else the app's customization package
 * `<base>.custom` (ADR-0146), so an installed app is edited too. Opening
 * writes nothing: the pair is read from the package list, and asked of the
 * ensure door (which creates it on first use) only at the commit. A
 * dashboard that cannot be saved is refused when it is selected, and drawn
 * read-only with the reason (`useDesignModeRefusal`): where Studio's
 * Customize is refused up front (the ensure door walled for this caller, or
 * the base listing no version to declare the override at), and over a draft
 * already pending there (a Studio edit not yet published): that draft is its
 * saver's, and is never published on their behalf. The commit judges again.
 * Its publish is pinned to the published row read when the dashboard was
 * opened (objectstack#39372): when another admin published it since, the
 * commit is refused, nothing is written over theirs, and the edit stays
 * staged.
 * objectstack#41934 — an unfinished dashboard (a card with no dataset yet, a
 * filter added and left empty) is held at the commit, as Studio held it
 * (`dashboardHeldEdit`, objectstack#27459 / objectstack#29006): nothing is
 * sent, the save's result list says what it still needs, and the edit stays
 * staged with every other change in it.
 * The dashboard's own gate is read for the package it is served from, which
 * a menu entry may name apart from the app's (objectstack#39459): a gate
 * that answers no refuses it at selection too, with the reason.
 *
 * objectstack#43802 — on an installed app's dashboard, a name, description or
 * card title typed outside the source language is saved as that language's
 * translation, and the text the other languages read stays as it was
 * (`itemTextTranslation.ts`); the panel says in which language it shows.
 *
 * objectstack#39630 — a card's dataset picker offers New dataset here too
 * (ruling record 7408596103, A): the dataset is saved and published at once
 * into the dashboard's own package ({@link datasetPublishFor}), then picked
 * for the card, so the dashboard the bar's Save publishes reads a published
 * dataset. A dashboard with no package of its own to write, or an installed
 * app's (saved as an override in its customization pair), offers none.
 *
 * Out of scope here: undo, a business user's own copy, a new dashboard, chart
 * drawing and drill-down.
 */

import * as React from 'react';
import { Badge, Button, cn } from '@object-ui/components';
import { Pencil } from 'lucide-react';
import { completeWidgetLayout, defaultWidgetPlacement, type DashboardWidgetSchema } from '@object-ui/types';
import { useObjectTranslation, useSafeTranslate } from '@object-ui/i18n';
import {
  dashboardSaveBody,
  ensureDashboardSaveTarget,
  resolveDashboardEditTarget,
  saveDashboardInPlace,
  unwrapDraftBody,
  type DashboardEditTarget,
  type DashboardSaveTargetDoors,
} from './runtime-metadata-persistence.js';
import { inPlacePinFor, publishedPinAt } from './inPlacePublishPin.js';
import { type DraftPin, loadDraftPinSchemas } from './metadata-admin/draftVersionGuard.js';
import { useStudioEntryGateRead } from '../hooks/useStudioDesignGate.js';
import {
  designModeChangedElsewhere,
  designModeItemKey,
  type DesignModeHeld,
  useDesignMode,
  useDesignModeChange,
  useDesignModeRefusal,
  useDesignModeSelected,
} from '../layout/designMode.js';
import { DashboardWidgetInspector } from './metadata-admin/inspectors/DashboardWidgetInspector.js';
import { DashboardDefaultInspector } from './metadata-admin/inspectors/DashboardDefaultInspector.js';
import { AddWidgetPicker } from './metadata-admin/previews/AddWidgetPicker.js';
import { WIDGET_TYPE_META, newWidgetTitle } from './metadata-admin/previews/widget-types.js';
import { appendArray, uniqueId } from './metadata-admin/inspectors/_shared.js';
import { getDashboardForm } from './metadata-admin/dashboard-schema.js';
import { tFormat, useMetadataLocale, type SupportedLocale } from './metadata-admin/i18n.js';
import { sayWhatCameIn } from './metadata-admin/LiveClashDialog.js';
import type { AskClash } from './metadata-admin/liveMerge.js';
import { dashboardHeldEdit } from './studio-design/metadataError.js';
import type { MetadataSelection } from './metadata-admin/preview-registry.js';
import { ServedWidgetTextContext, servedWidgetTextOf } from './studio-design/servedDashboardText.js';
import { DatasetPublishAuthoringContext, type DatasetPublishAuthoring } from './studio-design/datasetCreate.js';
import { studioPackagePath } from './studio-design/studioAddress.js';
import { emitMetadataRefresh } from '../assistant/assistantBus.js';
import { holdsTexts, readHeldTexts, splitStagedHeld, textsAsSaved, useHeldTextNote, useHeldTexts, writeHeldTexts, type HeldTexts } from './ownItemTexts.js';
import { planItemTexts, stagedTextLanguage, storesTextsOnly, useItemTextNote, writeItemTexts } from './itemTextTranslation.js';

/** Where the editor would save, as read at open (nothing is written to open). */
export type WritableDashboardEditTarget = Exclude<DashboardEditTarget, { kind: 'refused' }>;

/** Why the edit state is not entered. */
export type DashboardEditRefusal = 'no-package' | 'walled' | 'no-version' | 'pending-draft' | 'load-failed';

/** What opening a dashboard for editing found. */
export type DashboardEditOpening =
  | {
      kind: 'ready';
      target: WritableDashboardEditTarget;
      doc: Record<string, unknown>;
      /** The dashboard as its package ships it (the layered read's `code`), `null` when none ships. */
      shipped: Record<string, unknown> | null;
      /**
       * objectstack#39372 — the published row at the address the commit
       * publishes to, as read here: the pin its publish is sent with.
       */
      publishPin: DraftPin | null;
    }
  | { kind: 'refused'; reason: DashboardEditRefusal; detail?: string };

/** The metadata client calls {@link openDashboardForEdit} makes. */
export interface DashboardEditReader {
  getDraft(type: string, name: string, options?: { packageId?: string }): Promise<unknown>;
  layered(
    type: string,
    name: string,
    options?: { packageId?: string },
  ): Promise<{ code: unknown; effective: unknown }>;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function authoredDoc(layers: { code: unknown; effective: unknown } | null): Record<string, unknown> | null {
  return layers ? recordOf(layers.effective ?? layers.code) : null;
}

/** What {@link openDashboardForEdit} is told besides the item. */
export interface DashboardEditOpenOptions {
  doors?: Pick<DashboardSaveTargetDoors, 'listPackages'>;
  /**
   * The ensure door refuses this caller on this deployment
   * (`useCustomizeDoorWalled`): an installed app's dashboard is then not
   * opened, as Studio's Customize is disabled for it.
   */
  walled?: boolean;
}

/**
 * Open `name` for editing: where a save would land, and the document as
 * authored there (its layered read's `effective`, the buffer Studio edits; a
 * customization package that does not list the pair or hold the item yet
 * starts from its base's). Reads only: the customization pair is never
 * created here. Refused when there is no package to save into, where Studio's
 * Customize would be (the ensure door walled for this caller; no listed base
 * version to declare the override at), when a draft is already pending
 * there, or when the item cannot be read.
 */
export async function openDashboardForEdit(
  name: string,
  ownerPackageId: string | null | undefined,
  client: DashboardEditReader,
  options: DashboardEditOpenOptions = {},
): Promise<DashboardEditOpening> {
  const target = await resolveDashboardEditTarget(ownerPackageId, options.doors);
  if (target.kind === 'refused') return { kind: 'refused', reason: 'no-package', detail: target.reason };
  if (target.kind === 'customization' && options.walled) return { kind: 'refused', reason: 'walled' };
  // A pair not listed yet holds nothing: no draft to find, the base's document opens.
  const at =
    target.kind === 'unbound'
      ? {}
      : target.kind === 'package'
        ? { packageId: target.packageId }
        : target.pair
          ? { packageId: target.pair }
          : null;
  try {
    if (at && unwrapDraftBody(await client.getDraft('dashboard', name, at))) {
      return { kind: 'refused', reason: 'pending-draft' };
    }
    let layers = at ? await client.layered('dashboard', name, at) : null;
    // objectstack#39372 — the read at the address the commit publishes to is
    // the published row the edit is composed over; a pair not listed yet holds none.
    const publishPin = at ? publishedPinAt(await loadDraftPinSchemas(), layers) : ({ ifNoneMatch: '*' } as const);
    let doc = authoredDoc(layers);
    if (!doc && target.kind === 'customization') {
      layers = await client.layered('dashboard', name, { packageId: target.base });
      doc = authoredDoc(layers);
    }
    if (!doc) return { kind: 'refused', reason: 'load-failed' };
    // What the package ships, for the panels to restore an undone change from.
    const shipped = recordOf(layers?.code);
    // Studio's `noVersion`: no override declared yet, and no version to declare it at.
    if (target.kind === 'customization' && (await dashboardSaveBody(doc, target)) === null) {
      return { kind: 'refused', reason: 'no-version', detail: target.base };
    }
    return { kind: 'ready', target, doc, shipped, publishPin };
  } catch (err) {
    return { kind: 'refused', reason: 'load-failed', detail: err instanceof Error ? err.message : String(err) };
  }
}

type Widget = DashboardWidgetSchema & { id?: string };

function widgetsOf(doc: Record<string, unknown>): Widget[] {
  return Array.isArray(doc.widgets) ? (doc.widgets as Widget[]) : [];
}

/**
 * `doc` with a new card of `type` appended, the way Studio's Add widget makes
 * one (a unique `widget_N` id, the type's defaults, a title in `locale`:
 * {@link newWidgetTitle}), and the id it got.
 */
export function withAddedWidget(
  doc: Record<string, unknown>,
  type: string,
  locale?: SupportedLocale,
): { doc: Record<string, unknown>; id: string; label: string } {
  const widgets = widgetsOf(doc);
  const id = uniqueId('widget', widgets.map((w) => w?.id).filter(Boolean) as string[]);
  const meta = WIDGET_TYPE_META[type];
  const label = newWidgetTitle(type, locale);
  const widget = { id, type, title: label, ...(meta?.defaults ?? {}) } as unknown as Widget;
  return { doc: { ...doc, widgets: appendArray(widgets, widget) }, id, label };
}

/**
 * `doc` with card `widgetId` spanning `span` grid tracks: its `layout` keeps
 * every coordinate the span does not name (`completeWidgetLayout`).
 */
export function withResizedWidget(
  doc: Record<string, unknown>,
  widgetId: string,
  span: { w: number; h: number },
): Record<string, unknown> {
  const widgets = widgetsOf(doc);
  const index = widgets.findIndex((w) => w?.id === widgetId);
  if (index < 0) return doc;
  const widget = widgets[index] as Widget & { layout?: Record<string, number> };
  const layout = completeWidgetLayout(widget.layout, span, defaultWidgetPlacement(index));
  const next = widgets.slice();
  next[index] = { ...widget, layout } as Widget;
  return { ...doc, widgets: next };
}

/**
 * objectstack#39630 — where a card's New dataset writes in the design mode:
 * the dashboard's own package, when the bar's Save writes the dashboard there
 * (a writable package; a dashboard an app's customization pair owns is one),
 * so the dataset and the dashboard that reads it land together and the card
 * reads it as its own package's (ADR-0150 D3).
 *
 * `null`, so no entry is offered, where there is no such package: a dashboard
 * bound to none, nothing open, and an installed (read-only) app's dashboard,
 * whose Save writes an override into the app's customization pair. That
 * override is still served, and its cards read, as the installed app's
 * package, whose dependency closure does not reach the pair: a dataset made
 * there would be refused to the card (409) in the editor and after the Save.
 */
export function datasetPublishFor(target: WritableDashboardEditTarget | null | undefined): DatasetPublishAuthoring | null {
  if (!target || target.kind !== 'package') return null;
  const packageId = target.packageId;
  return { packageId, pickPackage: async () => packageId };
}

/** The label of the panel section that edits the page filters (`globalFilters`). */
export function filtersSectionLabel(locale: SupportedLocale): string | null {
  const form = getDashboardForm(locale);
  const section = form?.sections?.find((s) =>
    (s.fields ?? []).some((f) => (typeof f === 'string' ? f : f.field) === 'globalFilters'),
  );
  return typeof section?.label === 'string' ? section.label : null;
}

/** The page header's Edit button: it enters the design mode with this dashboard selected. */
export function DashboardEditButton({ onClick }: { onClick: () => void }) {
  const tt = useSafeTranslate();
  return (
    <Button
      variant="outline"
      size="sm"
      // The mode is never on a phone: offered from `md` up, where it is.
      className="hidden md:inline-flex"
      onClick={onClick}
      aria-label={tt('dashboard.inPageEdit.editLabel', 'Edit this dashboard')}
      data-testid="dashboard-edit"
    >
      <Pencil className="me-2 h-4 w-4" />
      {tt('dashboard.inPageEdit.edit', 'Edit')}
    </Button>
  );
}

/** The page header's badge while editing. */
export function DashboardEditingBadge() {
  const tt = useSafeTranslate();
  return (
    <Badge variant="secondary" data-testid="dashboard-editing-badge">
      {tt('dashboard.inPageEdit.editing', 'Editing')}
    </Badge>
  );
}

/**
 * The page header's actions while designing: Add card, and nothing that saves
 * or discards. The mode's bar is the one Save/Cancel (objectstack#39371).
 */
export function DashboardEditActions({ onAddCard }: { onAddCard: (type: string) => void }) {
  const tt = useSafeTranslate();
  return (
    <div className="flex items-center gap-2" data-testid="dashboard-edit-actions">
      <AddWidgetPicker onAdd={onAddCard} label={tt('dashboard.inPageEdit.addCard', 'Add card')} />
    </div>
  );
}

/**
 * The right panel while editing: Studio's card panel for the selected card,
 * its dashboard panel (label, cards, filters, layout) otherwise. `revealFilters`
 * opens and scrolls to the filters section, the "Add filter" path.
 *
 * objectstack#36373: the panels read a card title in the session's language
 * through {@link ServedWidgetTextContext}, as in Studio: `served` is the page's
 * served dashboard, `published` the stored document the edit opened, paired
 * widget by widget ({@link servedWidgetTextOf}). Without the pair the title box
 * shows the stored source and an edit there replaces it.
 *
 * objectstack#39630: `datasetPublish` ({@link DashboardInPageEdit.datasetPublish})
 * is handed to the card panel's New dataset; absent, the panel offers none.
 *
 * objectstack#43802: with `namesTranslated` ({@link DashboardInPageEdit.namesTranslated})
 * the Save writes a name typed here as a translation, and a line above the
 * panel says in which language it shows ({@link useItemTextNote}).
 */
export function DashboardEditPanel({
  name,
  draft,
  selection,
  onPatch,
  onSelectionChange,
  revealFilters,
  onFiltersRevealed,
  served,
  published,
  shipped = null,
  datasetPublish = null,
  namesTranslated = false,
  heldTexts = null,
}: {
  name: string;
  draft: Record<string, unknown>;
  /** Where a card's New dataset publishes, `null` for no entry. */
  datasetPublish?: DatasetPublishAuthoring | null;
  /** The Save writes a name typed outside the source language as its translation. */
  namesTranslated?: boolean;
  /** The translations of its names its writable package stores ({@link DashboardInPageEdit.heldTexts}). */
  heldTexts?: HeldTexts | null;
  /** The dashboard as the page serves it, in the session's language. */
  served?: Record<string, unknown> | null;
  /** The stored document the edit state opened, before any change. */
  published?: Record<string, unknown> | null;
  /** The dashboard as its package ships it: an undone opt-out restores its filter binding. */
  shipped?: Record<string, unknown> | null;
  selection: MetadataSelection | null;
  onPatch: (patch: Record<string, unknown>) => void;
  onSelectionChange: (next: MetadataSelection | null) => void;
  revealFilters: boolean;
  onFiltersRevealed: () => void;
}) {
  const locale = useMetadataLocale();
  const tt = useSafeTranslate();
  const ref = React.useRef<HTMLElement | null>(null);
  const servedWidgets = React.useMemo(
    () => servedWidgetTextOf(published, served, { routed: namesTranslated }),
    [published, served, namesTranslated],
  );
  // A card the opened document does not hold is stored as typed, for every language.
  const addedCard =
    selection?.kind === 'widget' &&
    !(Array.isArray(published?.widgets) && published.widgets.some((w: { id?: unknown } | null) => w?.id === selection.id));
  const itemNote = useItemTextNote({ active: namesTranslated && !heldTexts && !addedCard, published, served, locale });
  const named = (path: readonly string[]) => (selection?.kind === 'widget' ? path[1] === selection.id : path.length === 1);
  const heldNote = useHeldTextNote(!!published && holdsTexts(published, heldTexts, named), heldTexts, locale);
  const languageNote = itemNote ?? heldNote;

  React.useEffect(() => {
    if (!revealFilters || selection) return;
    const label = filtersSectionLabel(locale);
    const trigger = label
      ? Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button[data-state]') ?? []).find(
          (b) => b.querySelector('span > span')?.textContent === label,
        )
      : undefined;
    if (trigger) {
      if (trigger.getAttribute('data-state') === 'closed') trigger.click();
      trigger.scrollIntoView?.({ block: 'start' });
    }
    onFiltersRevealed();
  }, [revealFilters, selection, locale, onFiltersRevealed]);

  return (
    <aside
      ref={ref}
      aria-label={tt('dashboard.inPageEdit.panelTitle', 'Properties')}
      className="w-full shrink-0 overflow-auto border-t bg-background p-3 sm:w-80 sm:border-s sm:border-t-0"
      data-testid="dashboard-edit-panel"
    >
      {languageNote && (
        <p
          role="note"
          // The dashboard's own panel is inset, a card's is not.
          className={cn('mb-2 text-2xs leading-snug text-muted-foreground', selection?.kind !== 'widget' && 'px-4')}
          data-testid="dashboard-edit-language-note"
        >
          {languageNote}
        </p>
      )}
      <ServedWidgetTextContext.Provider value={servedWidgets}>
      <DatasetPublishAuthoringContext.Provider value={datasetPublish}>
      {selection?.kind === 'widget' ? (
        <DashboardWidgetInspector
          type="dashboard"
          name={name}
          draft={draft}
          shipped={shipped}
          selection={selection}
          onPatch={onPatch}
          onClearSelection={() => onSelectionChange(null)}
          onSelectionChange={onSelectionChange}
          readOnly={false}
          locale={locale}
        />
      ) : (
        <DashboardDefaultInspector
          type="dashboard"
          name={name}
          draft={draft}
          onPatch={onPatch}
          onSelectionChange={onSelectionChange}
          readOnly={false}
          locale={locale}
        />
      )}
      </DatasetPublishAuthoringContext.Provider>
      </ServedWidgetTextContext.Provider>
    </aside>
  );
}

/** The client {@link useDashboardInPageEdit} reads and writes through. */
export type DashboardEditClient = DashboardEditReader & {
  /** Lists a writable package's translation items, which may hold the names edited here (objectstack#47973). */
  list: (type: string, options?: { packageId?: string }) => Promise<unknown[]>;
  save: (...args: any[]) => Promise<unknown>;
  publish: (...args: any[]) => Promise<unknown>;
  reset: (...args: any[]) => Promise<unknown>;
};

/** What the design mode stages for a dashboard: the document as edited, and what it was opened from. */
export interface StagedDashboard {
  /** Where the commit writes, as read at the selection (nothing was written to read it). */
  readonly target: WritableDashboardEditTarget;
  /** The document as edited. */
  readonly draft: Record<string, unknown>;
  /** The stored document as it was opened, before any change. */
  readonly published: Record<string, unknown>;
  /** The dashboard as its package ships it, `null` when none ships. */
  readonly shipped: Record<string, unknown> | null;
  /**
   * objectstack#39372 — the published row the document was opened over, as
   * the pin the commit's publish is sent with; absent or `null`, unpinned.
   */
  readonly publishPin?: DraftPin | null;
  /**
   * objectstack#43802 — the session language its names were typed in; absent,
   * the commit stores every name as typed.
   */
  readonly language?: string;
}

/**
 * The key the design mode stages a dashboard's change under: the mode's item
 * key, the one a menu entry that opens the dashboard references
 * (`menuReferences`), so a save commits the dashboard before that menu.
 */
export function dashboardChangeKey(name: string): string {
  return designModeItemKey('dashboard', name);
}

/** What the commit says when it cannot write, in the viewer's language. */
export interface DashboardCommitTexts {
  readonly pendingDraft: string;
  readonly saveFailed: string;
  /** objectstack#39372 — somebody else published the dashboard since it was opened. */
  readonly changedElsewhere: string;
}

/**
 * The write the bar's 「Save」 makes for a staged dashboard: the customization
 * pair asked for (and made) when the target is one, then the body written
 * there and published in the same act. Answers {@link DesignModeHeld} and
 * writes nothing, the pair not asked for either, while the dashboard as
 * edited is unfinished (`dashboardHeldEdit`: a card the spec refuses only for
 * a binding it leaves out, an item of a list such as Global Filters refused
 * only for inputs it leaves unset, objectstack#41934): the line names what it
 * still needs, in `ctx.locale`. Throws the reason it did not land,
 * which the mode's result list shows: a draft that came to be pending since
 * the selection, a body with no version to declare the override at, a
 * publish somebody else landed since the dashboard was opened (the publish
 * is pinned to the row read then, objectstack#39372: nothing is written over
 * theirs) that changed what the edit changed too, when `ctx.askClash` leaves it
 * undecided: anything else of it is saved with the edit (ADR-0171 D5).
 */
export async function commitStagedDashboard(
  name: string,
  staged: StagedDashboard,
  ctx: {
    client: DashboardEditClient;
    dataSource?: object | null;
    doors?: DashboardSaveTargetDoors;
    texts: DashboardCommitTexts;
    /** The designer's language, for the held line (`useMetadataLocale`). */
    locale?: SupportedLocale;
    askClash?: AskClash;
  },
): Promise<DesignModeHeld | void> {
  const locale = ctx.locale ?? 'en-US';
  // objectstack#43802 — an installed app's dashboard keeps the names it was
  // opened with, and those typed in another language are written beside it.
  const plan =
    staged.target.kind === 'customization' && staged.language
      ? await planItemTexts({ opened: staged.published, edited: staged.draft, language: staged.language })
      : { body: staged.draft, translation: null };
  // objectstack#47973 — a package that can be written may store a translation
  // of them too, as an app installed as a copy does: it is changed with them.
  const writeTo = staged.target;
  const stored =
    writeTo.kind === 'package' && staged.language
      ? await readHeldTexts(ctx.client, { type: 'dashboard', name, packageId: writeTo.packageId, language: staged.language, doc: staged.published })
      : null;
  const own = splitStagedHeld({ opened: staged.published, edited: plan.body, language: staged.language ?? '' }, stored);
  const held = dashboardHeldEdit(own.doc, locale);
  if (held) return { held: tFormat('engine.studio.held.lineExplicit', locale, { clause: held.clause }) };
  const body = await dashboardSaveBody(own.doc, staged.target);
  if (!body) throw new Error(ctx.texts.saveFailed);
  const target = await ensureDashboardSaveTarget(staged.target, ctx.doors);
  if (plan.translation && target.kind === 'customization') {
    await writeItemTexts({ type: 'dashboard', name, ...plan.translation }, target.packageId, ctx.texts, { client: ctx.client });
    emitMetadataRefresh();
    if (storesTextsOnly(plan, staged.published, target.base)) return;
  }
  const writeTexts =
    stored && own.pending.size > 0
      ? async (saved: Record<string, unknown>) => {
          await writeHeldTexts(ctx.client, stored.packageId, stored, textsAsSaved(saved, own.pending, stored), ctx.texts);
          emitMetadataRefresh();
        }
      : undefined;
  if (writeTexts && JSON.stringify(own.doc) === JSON.stringify(staged.published)) return writeTexts(own.doc);
  const outcome = await saveDashboardInPlace(name, body, target, {
    metadataClient: ctx.client,
    dataSource: (ctx.dataSource ?? null) as any,
    publishPin: inPlacePinFor(staged.target, target, staged.publishPin),
    madeOn: staged.published,
    askClash: ctx.askClash,
    cameIn: (edit, saved, refused) => sayWhatCameIn('dashboard', edit, saved, locale, refused),
    beforeWrite: writeTexts,
  });
  if (outcome === 'pending-draft') throw new Error(ctx.texts.pendingDraft);
  if (outcome === 'published-moved') throw new Error(ctx.texts.changedElsewhere);
}

/** Why a dashboard cannot be designed here, in the viewer's language. */
export function dashboardRefusalText(
  refused: Extract<DashboardEditOpening, { kind: 'refused' }>,
  tt: (key: string, fallback: string) => string,
): string {
  switch (refused.reason) {
    case 'pending-draft':
      return tt('dashboard.inPageEdit.pendingDraft', 'This dashboard has unpublished changes in App Studio. Publish or discard them there, then edit it here.');
    case 'walled':
      return tt('dashboard.inPageEdit.walled', "On this deployment, only the platform operator can customize an installed app's dashboard.");
    case 'no-version':
      return tt('dashboard.inPageEdit.noVersion', 'The package list does not say which version of this app is installed, so its dashboard cannot be customized here.');
    case 'no-package':
      return tt('dashboard.inPageEdit.noPackage', 'This dashboard cannot be saved here: its app has no package this account can customize.');
    default:
      return tt('dashboard.inPageEdit.loadFailed', 'The dashboard could not be opened for editing');
  }
}

/**
 * What a refusal adds under its line, when it has something to say: the
 * reason the package could not be resolved, or the error the read failed
 * with. `no-version` carries a package id, not a message: nothing is drawn.
 */
export function dashboardRefusalDetail(
  refused: Extract<DashboardEditOpening, { kind: 'refused' }>,
): string | null {
  if (refused.reason !== 'no-package' && refused.reason !== 'load-failed') return null;
  return refused.detail?.trim() || null;
}

/** One dashboard page under the design mode. */
export interface DashboardInPageEdit {
  /** The gate lets this principal design the dashboard's package, the mode on or off (objectstack#42831: who the customization mark is for). */
  authoring: boolean;
  /** Outside the mode, the header's Edit is offered: the gate lets this principal in, and the mode can be on here. */
  offered: boolean;
  /** Under the mode, the dashboard is drawn editable: selected, checked, and not refused. */
  editing: boolean;
  /** Under the mode, why the dashboard cannot be changed here, or `null`; drawn read-only with it. */
  refusal: string | null;
  /** More under {@link DashboardInPageEdit.refusal}: what the refusal's check found, or `null`. */
  refusalDetail: string | null;
  /** The document as edited (staged, else as opened), `null` unless {@link DashboardInPageEdit.editing}. */
  draft: Record<string, unknown> | null;
  /** The stored document as opened, before any change; `null` unless editing. */
  published: Record<string, unknown> | null;
  /** The dashboard as its package ships it, `null` when none ships or unless editing. */
  shipped: Record<string, unknown> | null;
  /** A change to this dashboard is staged. */
  dirty: boolean;
  /**
   * objectstack#39630 — where a card's New dataset publishes
   * ({@link datasetPublishFor} of the save target), `null` unless editing or
   * when there is no package to name.
   */
  datasetPublish: DatasetPublishAuthoring | null;
  /** objectstack#43802 — an installed app's dashboard: a name typed outside the source language is saved as a translation. Also one whose own package stores its translation. */
  namesTranslated: boolean;
  /** objectstack#47973 — the translations of its names that the writable package it is saved into stores. */
  heldTexts: HeldTexts | null;
  selection: MetadataSelection | null;
  revealFilters: boolean;
  /** Enter the mode with this dashboard selected; `false` when the mode refuses (it says why). */
  open: () => boolean;
  /**
   * objectstack#42831 — the stored dashboard was replaced outside this edit
   * (the shipped one restored): the staged change, made over the replaced
   * document, is dropped, and the dashboard is opened again.
   */
  reopen: () => void;
  patch: (patch: Record<string, unknown>) => void;
  select: (next: MetadataSelection | null) => void;
  addCard: (type: string) => void;
  resize: (widgetId: string, span: { w: number; h: number }) => void;
  reorder: (widgets: unknown) => void;
  requestFilters: () => void;
  filtersRevealed: () => void;
}

const NO_DOC: Record<string, unknown> = {};

type ReadyOpening = Extract<DashboardEditOpening, { kind: 'ready' }>;

/**
 * The design of one dashboard page under the shell's design mode
 * (objectstack#39371): the selection-time check, the document as edited
 * (staged with the mode under {@link dashboardChangeKey}), and the card
 * selection. `label` is what the save's result list calls the dashboard.
 */
export function useDashboardInPageEdit({
  name,
  label,
  ownerPackageId,
  client,
  dataSource,
  doors,
  walled = false,
}: {
  name: string;
  label: string;
  ownerPackageId: string | null | undefined;
  client: DashboardEditClient;
  dataSource?: object | null;
  doors?: DashboardSaveTargetDoors;
  /** `useCustomizeDoorWalled()` for this session: see {@link DashboardEditOpenOptions.walled}. */
  walled?: boolean;
}): DashboardInPageEdit {
  const tt = useSafeTranslate();
  const { t, language } = useObjectTranslation();
  const mode = useDesignMode();
  // The dashboard's own gate, read for the package it is served from: a menu
  // entry can open another package's dashboard than the app's (objectstack#39459).
  const gate = useStudioEntryGateRead(ownerPackageId ? studioPackagePath(ownerPackageId) : null);
  const gated = gate != null;
  const selected = useDesignModeSelected('dashboard', name || null);
  const change = useDesignModeChange<StagedDashboard>(dashboardChangeKey(name));

  // A commit re-reads the document: if the mode stays on (another item
  // failed), the page draws what was published, not what it opened.
  const [generation, setGeneration] = React.useState(0);
  // A gate that answered no is the item's refusal, said once it is selected; a
  // gate still reading asks nothing yet.
  const item = !name ? null : gated ? `${name}#${generation}` : gate === null ? `${name}#gate` : null;
  const [opened, setOpened] = React.useState<{ item: string; ready: ReadyOpening } | null>(null);
  const [detailOf, setDetailOf] = React.useState<{ item: string; detail: string | null } | null>(null);
  const refusal = useDesignModeRefusal(item, async () => {
    if (!gated) {
      if (item) setDetailOf({ item, detail: null });
      return dashboardRefusalText({ kind: 'refused', reason: 'no-package' }, tt);
    }
    let answer: DashboardEditOpening;
    try {
      answer = await openDashboardForEdit(name, ownerPackageId, client, { doors, walled });
    } catch (err) {
      // A check that throws would leave the page read-only with no reason:
      // say that it could not be checked, and what the error said.
      const message = err instanceof Error ? err.message.trim() : '';
      if (item) setDetailOf({ item, detail: message || null });
      return tt('dashboard.inPageEdit.notChecked', 'Could not check whether this dashboard can be edited.');
    }
    if (answer.kind === 'refused') {
      if (item) setDetailOf({ item, detail: dashboardRefusalDetail(answer) });
      return dashboardRefusalText(answer, tt);
    }
    if (item) setOpened({ item, ready: answer });
    return null;
  });

  const fromOpened: StagedDashboard | null =
    opened && opened.item === item
      ? {
          target: opened.ready.target,
          draft: opened.ready.doc,
          published: opened.ready.doc,
          shipped: opened.ready.shipped,
          publishPin: opened.ready.publishPin,
        }
      : null;
  const current = change.value ?? fromOpened;
  const editing = selected && item !== null && !refusal.checking && refusal.reason === null && current !== null;

  // Card selection is the page's own, for the dashboard on screen only.
  const [selection, setSelection] = React.useState<MetadataSelection | null>(null);
  const [revealFilters, setRevealFilters] = React.useState(false);
  const [selectionOf, setSelectionOf] = React.useState<string | null>(editing ? name : null);
  const selectionFor = editing ? name : null;
  if (selectionOf !== selectionFor) {
    setSelectionOf(selectionFor);
    setSelection(null);
    setRevealFilters(false);
  }

  const texts = React.useMemo<DashboardCommitTexts>(
    () => ({
      pendingDraft: t('dashboard.inPageEdit.pendingDraft', {
        defaultValue: 'This dashboard has unpublished changes in App Studio. Publish or discard them there, then edit it here.',
      }),
      saveFailed: t('dashboard.inPageEdit.saveFailed', { defaultValue: 'The dashboard could not be saved' }),
      changedElsewhere: designModeChangedElsewhere(t),
    }),
    [t],
  );
  const locale = useMetadataLocale();
  const commit = React.useCallback(
    async (staged: StagedDashboard, askClash?: AskClash): Promise<DesignModeHeld | void> => {
      const held = await commitStagedDashboard(name, staged, { client, dataSource, doors, texts, locale, askClash });
      // Held: nothing was written, so there is nothing new to read.
      if (held) return held;
      setGeneration((g) => g + 1);
    },
    [name, client, dataSource, doors, texts, locale],
  );
  const resultLabel = t('designMode.results.dashboard', { name: label, defaultValue: 'Dashboard: {{name}}' });

  // Several edits in one event build on each other: the latest is read here,
  // and set again from the staging area on every render.
  const latest = React.useRef<StagedDashboard | null>(current);
  React.useLayoutEffect(() => {
    latest.current = editing ? current : null;
  });
  const stage = change.stage;
  const stageDraft = React.useCallback(
    (draft: Record<string, unknown>) => {
      const base = latest.current;
      if (!base) return;
      const typedIn = stagedTextLanguage({ opened: base.published, edited: base.draft, language: base.language }, language);
      const next = { ...base, draft, language: typedIn };
      latest.current = next;
      stage(next, commit, { label: resultLabel });
    },
    [stage, commit, resultLabel, language],
  );
  const update = React.useCallback(
    (fn: (doc: Record<string, unknown>) => Record<string, unknown>) => {
      if (latest.current) stageDraft(fn(latest.current.draft));
    },
    [stageDraft],
  );

  const editTarget = editing ? current!.target : null;
  const datasetPublish = React.useMemo(() => datasetPublishFor(editTarget), [editTarget]);

  const heldTexts = useHeldTexts({
    client,
    type: 'dashboard',
    name,
    packageId: editTarget?.kind === 'package' ? editTarget.packageId : null,
    doc: current?.published ?? NO_DOC,
    reads: generation,
  });

  const enterOpening = mode?.enterOpening;
  const open = React.useCallback(
    () => (enterOpening && name ? enterOpening({ select: { type: 'dashboard', name } }) : false),
    [enterOpening, name],
  );

  const unstage = change.unstage;
  const reopen = React.useCallback(() => {
    unstage();
    setGeneration((g) => g + 1);
  }, [unstage]);

  return {
    authoring: gated,
    offered: gated && !!mode && mode.available && !mode.active,
    editing,
    refusal: selected && item !== null ? refusal.reason : null,
    refusalDetail: selected && item !== null && refusal.reason !== null && detailOf?.item === item ? detailOf.detail : null,
    draft: editing ? current!.draft : null,
    published: editing ? current!.published : null,
    shipped: editing ? current!.shipped : null,
    dirty: change.value !== undefined,
    datasetPublish,
    namesTranslated: editTarget?.kind === 'customization' || (editing && holdsTexts(current!.published, heldTexts)),
    heldTexts,
    selection: editing ? selection : null,
    revealFilters,
    open,
    reopen,
    patch: React.useCallback((p: Record<string, unknown>) => update((doc) => ({ ...doc, ...p })), [update]),
    select: setSelection,
    addCard: React.useCallback(
      (type: string) => {
        const base = latest.current;
        if (!base) return;
        const added = withAddedWidget(base.draft, type, locale);
        stageDraft(added.doc);
        setSelection({ kind: 'widget', id: added.id, label: added.label });
      },
      [stageDraft, locale],
    ),
    resize: React.useCallback(
      (widgetId: string, span: { w: number; h: number }) => update((doc) => withResizedWidget(doc, widgetId, span)),
      [update],
    ),
    reorder: React.useCallback((widgets: unknown) => update((doc) => ({ ...doc, widgets })), [update]),
    requestFilters: React.useCallback(() => {
      setSelection(null);
      setRevealFilters(true);
    }, []),
    filtersRevealed: React.useCallback(() => setRevealFilters(false), []),
  };
}
