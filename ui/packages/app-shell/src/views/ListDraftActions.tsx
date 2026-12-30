/**
 * objectstack#35955 — Reset and Update view on a Console list, drawn while
 * the list holds a DRAFT: a change the reader made on the list
 * (`./listDraftStore.ts`) that applies at once and is not saved anywhere. It
 * replaces the 「Personalized · Reset」 marker (objectstack#28950) at the end of
 * the condition row (objectstack#35878); with no draft the slot is empty.
 *
 * - **Reset** puts the list back as its view declares it (the host's
 *   `onDiscard`).
 * - **Update view** opens its choices: 「Save to this view」 (`onSaveToView`,
 *   offered only where the host may write the open view) and 「Save as my
 *   view」 (`onSaveAsMyView`, which asks a name first). The menu names what is
 *   unsaved, so a reader sees what a save keeps. Where the open view cannot
 *   take the change, the button reads 「Save as my view」, the one save its
 *   menu holds, so it never promises an update it does not offer (the narrow
 *   face, short of room, reads 「Save」 there).
 *
 * The two read as the view's own actions, not as a page's Cancel and Save
 * (objectstack#36737, Twenty's 「Reset / Update view」). The reader's own view
 * saves on its own, so they stay drawn, and live, while the app's design mode
 * is on. A shared view's structure is the design mode's (objectstack#39377):
 * outside the mode the host offers no 「Save to this view」 on it, so its menu
 * holds 「Save as my view」 alone; under the mode the host's save stages the
 * list for the bar's 「Save」 (`stagesToView`), and the item says so.
 *
 * Where the design mode refuses the open view (a draft of it is pending in
 * Studio, …), the menu says why in the place of the item it leaves out
 * (`saveToViewRefusal`, objectstack#42846), as the view's settings do.
 *
 * As the list narrows (the phone list draws this same control in its chip
 * row, objectstack#35883), the two faces fold into ONE Update view whose menu
 * also holds Reset: one control, one save path, at every width. Where no save
 * is offered, both faces are Reset alone.
 *
 * Nothing here is configurable: no metadata key or option reaches it.
 */

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  cn,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { ConditionDiscardButton, type ListViewProps } from '@object-ui/plugin-list';
import { ChevronDown, CopyPlus, RotateCcw, Save } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';

/**
 * One part of a list that can differ from its view: `ListView`'s vocabulary,
 * plus the footer's calculations (objectstack#36194), a part only this page's
 * draft knows (the grid hands the pick to the host, which holds it).
 */
export type ListPersonalizationPart =
  | Parameters<NonNullable<ListViewProps['onPersonalizationChange']>>[0][number]
  | 'summaries'
  // objectstack#36370 — a board's settings (its lanes, card fields, …).
  | 'kanban';

/** The order the menu names the unsaved parts in: the toolbar's, then the Display panel's. */
const LIST_DRAFT_PART_ORDER: readonly ListPersonalizationPart[] = [
  'filters',
  'sort',
  'grouping',
  'columns',
  'hiddenFields',
  'summaries',
  'kanban',
  'layout',
  'rowColor',
  'inlineEdit',
];

export function ListDraftActions({
  parts,
  onDiscard,
  onSaveToView,
  stagesToView = false,
  saveToViewRefusal,
  onSaveAsMyView,
  className,
}: {
  /** The list's unsaved parts; nothing is drawn while there is none. */
  parts: ReadonlyArray<ListPersonalizationPart>;
  onDiscard: () => void;
  /** Save the list into the open view; absent where the reader may not write it. */
  onSaveToView?: () => void;
  /**
   * objectstack#39377 — `onSaveToView` stages the list into a shared view for
   * the design mode's 「Save」 instead of writing it: the item names that.
   */
  stagesToView?: boolean;
  /** Why the open view takes no change under the design mode, said where 「Save to this view」 would be; `null` says nothing. */
  saveToViewRefusal?: string | null;
  /** Save the list as one of the reader's own views; absent where they may not create one. */
  onSaveAsMyView?: () => void;
  className?: string;
}) {
  const { t } = useObjectTranslation();
  const refusalId = useId();
  if (parts.length === 0) return null;
  const ordered = LIST_DRAFT_PART_ORDER.filter((part) => parts.includes(part));
  // Each label a literal key, so the i18n call-site and dead-key gates read it.
  const partLabels: Record<ListPersonalizationPart, string> = {
    filters: t('console.objectView.personalizedParts.filters'),
    search: t('console.objectView.personalizedParts.search'),
    sort: t('console.objectView.personalizedParts.sort'),
    grouping: t('console.objectView.personalizedParts.grouping'),
    columns: t('console.objectView.personalizedParts.columns'),
    hiddenFields: t('console.objectView.personalizedParts.hiddenFields'),
    summaries: t('console.objectView.personalizedParts.summaries'),
    kanban: t('console.objectView.personalizedParts.kanban'),
    density: t('console.objectView.personalizedParts.density'),
    layout: t('console.objectView.personalizedParts.layout'),
    rowColor: t('console.objectView.personalizedParts.rowColor'),
    inlineEdit: t('console.objectView.personalizedParts.inlineEdit'),
  };
  const discardLabel = t('console.objectView.draft.discard');
  const discardTitle = t('console.objectView.draft.discardTitle');
  // The button names what its menu does: 「Update view」 where the open view
  // can take the change, else the one save there is, 「Save as my view」 (a
  // view a read-only package ships, or a reader who may not write it). The
  // narrow face (the phone's chip row) says 「Save」 there instead: the longer
  // name would squeeze the view switcher beside it down to its count, and its
  // menu, which also holds Reset, names the save.
  const saveLabel = onSaveToView ? t('console.objectView.draft.save') : t('console.objectView.draft.saveAsMyView');
  const compactSaveLabel = onSaveToView ? t('console.objectView.draft.save') : t('common.save');
  const offersSave = !!onSaveToView || !!onSaveAsMyView;

  // Text in a menu is passed over by its arrow keys, so the menu is described by it.
  const refusal = onSaveToView ? null : saveToViewRefusal || null;
  const describedBy = refusal ? { 'aria-describedby': refusalId } : {};

  const saveItems = (
    <>
      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground" data-testid="list-draft-parts">
        {t('console.objectView.draft.heading')}
        {': '}
        {ordered.map((part) => partLabels[part]).join(t('console.objectView.draft.partSeparator'))}
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      {onSaveToView ? (
        <DropdownMenuItem onSelect={() => onSaveToView()} data-testid="list-draft-save-to-view">
          <Save className="me-2 h-4 w-4" aria-hidden="true" />
          {stagesToView ? t('console.objectView.draft.stageToView') : t('console.objectView.draft.saveToView')}
        </DropdownMenuItem>
      ) : refusal ? (
        <p id={refusalId} className="px-2 py-1.5 text-xs text-muted-foreground" data-testid="list-draft-save-refusal">
          {refusal}
        </p>
      ) : null}
      {onSaveAsMyView ? (
        <DropdownMenuItem onSelect={() => onSaveAsMyView()} data-testid="list-draft-save-as">
          <CopyPlus className="me-2 h-4 w-4" aria-hidden="true" />
          {t('console.objectView.draft.saveAsMyView')}
        </DropdownMenuItem>
      ) : null}
    </>
  );

  return (
    <span className={cn('flex shrink-0 items-center gap-1', className)} data-testid="list-draft">
      {/* The wide face: Reset beside Update view ▾. */}
      <ConditionDiscardButton
        label={discardLabel}
        title={discardTitle}
        data-testid="list-draft-discard"
        className="hidden @[40rem]/list:inline-flex"
        onDiscard={onDiscard}
      />
      {offersSave ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="default"
              size="sm"
              data-testid="list-draft-save"
              className="hidden h-6 shrink-0 gap-1 px-2 text-sm @[40rem]/list:inline-flex"
            >
              {saveLabel}
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64" data-testid="list-draft-save-menu" {...describedBy}>
            {saveItems}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {/* The narrow face: one Update view, whose menu also holds Reset. With
          no save offered, it would hold nothing to save: Reset alone. */}
      {offersSave ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="default"
              size="sm"
              data-testid="list-draft-compact"
              className="inline-flex h-6 shrink-0 gap-1 px-2 text-sm @[40rem]/list:hidden"
            >
              {compactSaveLabel}
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64" data-testid="list-draft-compact-menu" {...describedBy}>
            {saveItems}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onDiscard()} data-testid="list-draft-compact-discard">
              <RotateCcw className="me-2 h-4 w-4" aria-hidden="true" />
              {discardLabel}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <ConditionDiscardButton
          label={discardLabel}
          title={discardTitle}
          data-testid="list-draft-compact-discard"
          className="inline-flex @[40rem]/list:hidden"
          onDiscard={onDiscard}
        />
      )}
    </span>
  );
}

/** The control the new toolbar gives focus to: its Filter, else its first button that is drawn. */
function focusToolbarOf(place: Element | null) {
  const row = place?.closest('[data-slot="list-condition-row"], [role="toolbar"]');
  const list = row?.parentElement;
  const candidates = [
    ...(row?.querySelectorAll<HTMLElement>('[data-filter-add-stop]') ?? []),
    ...(row?.querySelectorAll<HTMLElement>('button') ?? []),
    // Neither sort nor filter offered: the row above, where the view's name is.
    ...(list?.querySelectorAll<HTMLElement>('button') ?? []),
  ];
  for (const control of candidates) {
    control.focus();
    // One that is not drawn at this width refuses focus.
    if (document.activeElement === control) return;
  }
}

/** Nothing on the page has keyboard focus, so the next Tab would start at the top. A disabled control holds it in name only. */
const focusIsNowhere = () => {
  const active = document.activeElement;
  return !active || active === document.body || active.matches(':disabled');
};

/** What the new toolbar is awaited for. */
interface ToolbarWait {
  /** The view that was open, where another one is about to open: its own toolbar is not the one awaited. */
  leaving?: string;
  /** The dialog the act was confirmed in. It holds focus until it is off the page. */
  dialog?: Element | null;
}

function ToolbarFocusReturn({ dialog, onDone }: Pick<ToolbarWait, 'dialog'> & { onDone: () => void }) {
  const place = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const settle = () => {
      if (dialog?.isConnected) return;
      if (focusIsNowhere()) focusToolbarOf(place.current);
      onDone();
    };
    settle();
    if (!dialog?.isConnected) return undefined;
    const observer = new MutationObserver(settle);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [dialog, onDone]);
  return <span ref={place} hidden />;
}

/**
 * objectstack#44064 — keeps keyboard focus with the list when it is reset.
 * A reset builds the whole list anew, the pressed control with it, and the
 * browser then puts focus on the page. `handleResetView` resets, and
 * `toolbarFocus`, drawn where {@link ListDraftActions} stood, moves focus to
 * the new toolbar once that is on the page.
 *
 * Only focus the reset took is given back: with none before it, or with focus
 * somewhere else by then (a dialog, an input), nothing moves. The wait ends at
 * the reader's next key or press, so a toolbar drawn much later takes nothing.
 *
 * objectstack#44351 — `keepToolbarFocus` runs an act confirmed in a dialog
 * that has no control to give focus back to: a view saved, created, renamed or
 * deleted. Focus moves once the dialog is off the page AND the toolbar is on
 * it, whichever comes last. With `opensView` the toolbar is that of the view
 * that opens (`openViewId` moves on). An act that fails (it throws, or answers
 * `false`) moves nothing.
 */
export function useToolbarFocusAfterReset(resetList: () => void, openViewId?: string): {
  handleResetView: () => void;
  keepToolbarFocus: <T>(act: () => Promise<T>, options?: { opensView?: boolean }) => Promise<T>;
  toolbarFocus: ReactNode;
} {
  const [waiting, setWaiting] = useState<ToolbarWait | null>(null);
  const done = useCallback(() => setWaiting(null), []);
  useEffect(() => {
    if (!waiting) return undefined;
    const end = (event: Event) => {
      // A key or press inside the act's own dialog is no move away from it.
      if (!waiting.dialog?.contains(event.target as Node)) done();
    };
    window.addEventListener('keydown', end, true);
    window.addEventListener('pointerdown', end, true);
    return () => {
      window.removeEventListener('keydown', end, true);
      window.removeEventListener('pointerdown', end, true);
    };
  }, [waiting, done]);
  const handleResetView = useCallback(() => {
    setWaiting(focusIsNowhere() ? null : {});
    resetList();
  }, [resetList]);
  const keepToolbarFocus = async <T,>(act: () => Promise<T>, { opensView = false }: { opensView?: boolean } = {}): Promise<T> => {
    setWaiting({
      dialog: document.activeElement?.closest('[role="dialog"], [role="alertdialog"]'),
      ...(opensView ? { leaving: openViewId } : {}),
    });
    try {
      const result = await act();
      if (result === false) done();
      return result;
    } catch (err) {
      done();
      throw err;
    }
  };
  const drawn = waiting && (waiting.leaving === undefined || (openViewId !== undefined && openViewId !== waiting.leaving));
  return {
    handleResetView,
    keepToolbarFocus,
    toolbarFocus: drawn ? <ToolbarFocusReturn dialog={waiting.dialog} onDone={done} /> : null,
  };
}
