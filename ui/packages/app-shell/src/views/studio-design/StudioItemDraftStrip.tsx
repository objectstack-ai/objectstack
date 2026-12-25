// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43644 — an item's unpublished draft, published or discarded on
 * the item's own page: the notice that the change is not live yet, with
 * Discard (asked first, in the app's dialog) and Publish beside it.
 *
 * Invariants ({@link useStudioItemDraft}):
 *  - Publish and Discard address the draft the autosave wrote: the same
 *    package and, for a bundle, the same member. A member left out would
 *    publish another locale's draft, or discard nothing and answer 200.
 *  - Publish sends what is on screen: it waits for a running save, saves the
 *    last edit, and stops when that save is refused (the save's own error is
 *    shown). It is pinned to the published version the buffer was loaded over
 *    and to the draft this buffer wrote (`DraftSaveGuard.publish`).
 *  - The autosave is held while either runs (`acting`), so no draft is
 *    written behind them.
 *  - A name typed in another language is a draft of its own, the item's
 *    translation ({@link ItemDrafts.beside}, objectstack#43802):
 *    it goes live, or is dropped, with the item. An edit of names alone leaves
 *    no draft of the item, and then the translation's is the only one.
 *  - What a Publish or a Discard takes is settled once, for the item its
 *    button was pressed on ({@link ItemDrafts}), and then all of it goes: a
 *    page moved to another item meanwhile leaves no half of it behind.
 *  - An action that lands after the page moved to another item changes nothing
 *    on that item.
 */

import * as React from 'react';
import { Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  cn,
} from '@object-ui/components';
import { formatMetadataError, type MetadataClient } from '@object-ui/data-objectstack';
import { emitMetadataRefresh } from '../../assistant/assistantBus.js';
import { t, tFormat, type SupportedLocale } from '../metadata-admin/i18n.js';
import { isPublishConflictKeptEditing, type DraftSaveGuard } from '../metadata-admin/DraftConflictDialog.js';
import { publishFailureOf, publishRefusal, type StudioRefusal } from './metadataError.js';
import { StudioRefusalStrip } from './StudioRefusalStrip.js';

/** The strip's look alone: the notice and, where the reader may act, its two buttons. */
export function UnpublishedChangesStrip({
  locale,
  onDiscard,
  onPublish,
  publishing = false,
  disabled = false,
  publishDisabled = false,
  testId,
  className,
}: {
  locale: SupportedLocale;
  /** Absent with `onPublish`: the reader may not act, and the notice says only what is so. */
  onDiscard?: () => void;
  onPublish?: () => void;
  publishing?: boolean;
  disabled?: boolean;
  /** The page holds an edit that cannot be sent yet. */
  publishDisabled?: boolean;
  testId: string;
  className?: string;
}): React.ReactElement {
  const acts = !!onDiscard && !!onPublish;
  return (
    <div
      data-testid={testId}
      role="status"
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 rounded border border-success-subtle-foreground/20 bg-success-subtle p-3 text-xs text-success-subtle-foreground',
        className,
      )}
    >
      <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 basis-48">
        {t(acts ? 'engine.edit.unpublishedChanges' : 'engine.edit.unpublishedChangesReadOnly', locale)}
      </span>
      {acts && (
        <div className="ms-auto flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7"
            onClick={onDiscard}
            disabled={disabled}
            data-testid={`${testId}-discard`}
          >
            {t('engine.edit.discardDraft', locale)}
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7"
            onClick={onPublish}
            disabled={disabled || publishDisabled}
            data-testid={`${testId}-publish`}
          >
            {publishing && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            {t('engine.edit.publish', locale)}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * What one save of the buffer ended in: `clean`, the draft holds the buffer;
 * `moved`, it landed and an edit was made meanwhile; `stopped`, nothing to
 * publish was written (refused, or the buffer is being re-read).
 */
export type ItemSaveOutcome = 'clean' | 'moved' | 'stopped';

/**
 * The pending drafts of the item one load opened. A save that was started on
 * it writes here, also after the page moved on, so a Discard that waited for
 * that save knows what it wrote.
 */
export interface ItemDrafts {
  /** The package that holds them. */
  packageId: string | null;
  /** Whether the item itself has one. */
  item: boolean;
  /** The one that belongs to the item's (its translation), or `null`. */
  beside: { readonly type: string; readonly name: string } | null;
}

export interface StudioItemDraftOptions {
  client: Pick<MetadataClient, 'publish' | 'reset' | 'getDraft'>;
  guard: DraftSaveGuard;
  /** The open item, as the editor's autosave spells it. */
  target: string;
  type: string;
  name: string;
  /** The bundle member the draft belongs to; absent for the canonical one. */
  member?: string;
  /** The item's display name. */
  label: string;
  locale: SupportedLocale;
  /** No published version is behind the draft: a discard deletes the item. */
  neverPublished: boolean;
  /** The open item's drafts: one object per load of the page. */
  drafts: () => ItemDrafts;
  /** The body on screen, to place a refusal's issue on its field. */
  bodyOf: () => Record<string, unknown>;
  /** Save the buffer as it is now; `clean` when it holds no unsaved edit. */
  saveNow: () => Promise<ItemSaveOutcome>;
  /** The draft is live. */
  onPublished: () => void;
  /** The draft is gone. */
  onDiscarded: () => void;
}

export interface StudioItemDraft {
  /** A publish or a discard is running: the autosave is held. */
  acting: boolean;
  /** Hand every save the editor sends here, so Publish waits for it. */
  track: (save: Promise<ItemSaveOutcome>) => Promise<ItemSaveOutcome>;
  /** The strip, the last refusal and the discard's confirm; `null` when there is nothing to show. */
  strip: (shown: { hasDraft: boolean; canAct: boolean; publishDisabled: boolean }) => React.ReactElement | null;
}

export function useStudioItemDraft(options: StudioItemDraftOptions): StudioItemDraft {
  const { target, locale, label, neverPublished } = options;
  const latest = React.useRef(options);
  React.useLayoutEffect(() => {
    latest.current = options;
  });
  const running = React.useRef<Promise<ItemSaveOutcome> | null>(null);
  const track = React.useCallback((save: Promise<ItemSaveOutcome>): Promise<ItemSaveOutcome> => {
    running.current = save;
    void save.finally(() => {
      if (running.current === save) running.current = null;
    });
    return save;
  }, []);

  // Each is the open item's own: a switch to another item shows neither.
  const [action, setAction] = React.useState<{ target: string; kind: 'publish' | 'discard' } | null>(null);
  const [refused, setRefused] = React.useState<{ target: string; refusal: StudioRefusal } | null>(null);
  const [asking, setAsking] = React.useState<string | null>(null);
  const acting = action?.target === target;

  const publish = async (): Promise<void> => {
    const at = latest.current;
    const { client, guard, type, name, member } = at;
    const current = () => latest.current.target === at.target;
    setAction({ target: at.target, kind: 'publish' });
    setRefused(null);
    try {
      const landed = running.current ? await running.current : 'moved';
      if (landed === 'stopped' || !current()) return;
      if (landed === 'moved' && (await track(latest.current.saveNow())) === 'stopped') return;
      // Nothing is sent yet: the drafts of an item left before this stay pending on it.
      if (!current()) return;
      const drafts = latest.current.drafts();
      const packageId = drafts.packageId ?? undefined;
      const beside = drafts.beside && { ...drafts.beside, draftVersion: guard.heldDraftVersion(drafts.beside.type, drafts.beside.name, packageId) };
      const own = drafts.item && { type, name, member, draftVersion: guard.heldDraftVersion(type, name, packageId) };
      const publishOne = async (item: { type: string; name: string; member?: string; draftVersion?: string }): Promise<boolean> => {
        const outcome = await guard.publish(
          client,
          item.type,
          item.name,
          {
            ...(packageId ? { packageId } : {}),
            ...(item.member ? { member: item.member } : {}),
            draftVersion: item.draftVersion,
          },
          // The draft stays through a reload: the next Publish is asked again.
          async () => 'kept' as const,
        );
        emitMetadataRefresh();
        // The publish took the draft row: the next edit writes the first one.
        if (outcome !== 'reloaded' && current()) guard.recordRead(item.type, item.name, packageId, { ifNoneMatch: '*' });
        return outcome !== 'reloaded';
      };
      if (beside) {
        if (!(await publishOne(beside))) return;
        drafts.beside = null;
      }
      if (own) {
        if (!(await publishOne(own))) return;
        drafts.item = false;
      }
      toast.success(tFormat('engine.studio.save.done', at.locale, { items: at.label }));
      if (current()) latest.current.onPublished();
    } catch (error) {
      setRefused({
        target: at.target,
        refusal: isPublishConflictKeptEditing(error)
          ? { message: error instanceof Error ? error.message : String(error) }
          : publishRefusal(publishFailureOf(type, name, error), type, latest.current.bodyOf(), at.locale, at.drafts().packageId),
      });
    } finally {
      setAction(null);
    }
  };

  const discard = async (): Promise<void> => {
    const at = latest.current;
    const { client, type, name, member } = at;
    const opened = at.drafts();
    setAction({ target: at.target, kind: 'discard' });
    setRefused(null);
    try {
      // A save on the wire would write the draft back after the delete.
      await running.current;
      // Another item's page has drafts of its own: these are the ones asked about.
      const drafts = latest.current.target === at.target ? latest.current.drafts() : opened;
      const packageId = drafts.packageId ?? undefined;
      const { beside, item } = drafts;
      if (beside) {
        await client.reset(beside.type, beside.name, { state: 'draft', ...(packageId ? { packageId } : {}) });
        drafts.beside = null;
      }
      if (item) {
        await client.reset(type, name, {
          state: 'draft',
          ...(packageId ? { packageId } : {}),
          ...(member ? { member } : {}),
        });
        drafts.item = false;
      }
      emitMetadataRefresh();
      toast.success(tFormat('engine.edit.draftDiscarded', at.locale, { item: at.label }));
      if (latest.current.target === at.target) latest.current.onDiscarded();
    } catch (error) {
      setRefused({ target: at.target, refusal: { message: formatMetadataError(error) } });
    } finally {
      setAction(null);
    }
  };

  const strip: StudioItemDraft['strip'] = ({ hasDraft, canAct, publishDisabled }) => {
    const refusal = refused?.target === target ? refused.refusal : null;
    if (!hasDraft && !refusal) return null;
    return (
      <div className="space-y-2 border-b px-4 py-2">
        {refusal && <StudioRefusalStrip refusal={refusal} locale={locale} className="px-3 py-2 text-xs" />}
        {hasDraft && (
          <UnpublishedChangesStrip
            testId="studio-item-draft"
            locale={locale}
            onDiscard={canAct ? () => setAsking(target) : undefined}
            onPublish={canAct ? () => void publish() : undefined}
            publishing={acting && action?.kind === 'publish'}
            disabled={acting}
            publishDisabled={publishDisabled}
          />
        )}
        <AlertDialog
          open={asking === target && hasDraft}
          onOpenChange={(open) => {
            if (!open) setAsking(null);
          }}
        >
          <AlertDialogContent data-testid="studio-item-draft-confirm">
            <AlertDialogHeader>
              <AlertDialogTitle>{tFormat('engine.edit.discardDraftConfirm', locale, { item: label })}</AlertDialogTitle>
              <AlertDialogDescription>
                {t(neverPublished ? 'engine.studio.aiDraft.discardTitleUnpublished' : 'engine.edit.discardDraftConfirmBody', locale)}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel data-testid="studio-item-draft-confirm-cancel">{t('engine.cancel', locale)}</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                data-testid="studio-item-draft-confirm-discard"
                onClick={() => {
                  setAsking(null);
                  void discard();
                }}
              >
                {t('engine.edit.discardDraft', locale)}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    );
  };

  return { acting, track, strip };
}
