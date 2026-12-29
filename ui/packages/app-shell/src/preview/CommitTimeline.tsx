/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ADR-0067 — the package "Build history" timeline. Lists every commit an AI
 * build (or edit) landed, newest-first, with "Revert" per apply commit: undo
 * that change set (artifacts it created are soft-removed; ones it edited are
 * restored) as a NEW append-only revert commit. This is the history-not-confirm
 * surface — the user reviews and reverts instead of approving each publish.
 *
 * Sibling of DraftChangesPanel (which lists PENDING drafts before a publish);
 * this lists what already LANDED, and can undo it.
 *
 * [ADR-0067 D3] A commit whose items were changed since it was made is not
 * reverted on the first click: the server writes nothing and names those
 * items, and {@link ChangedSinceDialog} asks the person whether to keep the
 * later edits or revert everything. A revert that ran but could not revert
 * every item says so, and the list is read again either way.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { GitBranch, Undo2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatDateTimeStamp } from '@object-ui/core';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@object-ui/components';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import {
  fetchCommits,
  isCommitRevertConfirmation,
  isCommitStoreUnreachable,
  revertCommit,
  type CommitChangedItem,
  type CommitEntry,
  type RevertChoice,
} from './commitHistory.js';
import { subscribeMetadataRefresh } from '../assistant/assistantBus.js';
import { useHistoryActorNames } from '../views/item-tools/historyActors.js';

export interface CommitTimelineProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  packageId: string;
  /** Called after a successful revert so the host can refresh the app view. */
  onReverted?: () => void;
}

function relativeTime(iso?: string): string {
  if (!iso) return '';
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const secs = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.round(hrs / 24)}d`;
}

/** A revert the server refused until the person chooses: the commit, its items changed since, and the token to answer with. */
interface PendingRevert {
  commit: CommitEntry;
  findings: CommitChangedItem[];
  findingSet: string;
}

/**
 * The one question a revert can ask: these items were changed after the commit
 * (by whom and when) or the server cannot tell whether they were; keep them as
 * they are, or revert everything. When every item of the commit is listed,
 * keeping them would revert nothing: only "revert everything" and cancel show.
 */
function ChangedSinceDialog({
  pending,
  busy,
  onChoose,
  onCancel,
}: {
  pending: PendingRevert | null;
  busy: boolean;
  onChoose: (laterEdits: RevertChoice['laterEdits']) => void;
  onCancel: () => void;
}) {
  const { t } = useObjectTranslation();
  const locale = useDisplayLocale();
  const names = useHistoryActorNames((pending?.findings ?? []).flatMap((f) => (f.by ? [f.by] : [])));
  const changeLabel: Record<CommitChangedItem['change'], string> = {
    edited: t('preview.history.changedSince.edited', { defaultValue: 'Edited' }),
    deleted: t('preview.history.changedSince.deleted', { defaultValue: 'Deleted' }),
    recreated: t('preview.history.changedSince.recreated', { defaultValue: 'Deleted and created again' }),
    unknown: t('preview.history.changedSince.unknown', { defaultValue: 'Cannot tell whether it was changed' }),
  };
  const keepsSomething = pending !== null && pending.findings.length < pending.commit.itemCount;
  return (
    <Dialog open={pending !== null} onOpenChange={(next) => { if (!next && !busy) onCancel(); }}>
      {pending ? (
        <DialogContent data-testid="commit-changed-since">
          <DialogHeader>
            <DialogTitle>{t('preview.history.changedSince.title', { defaultValue: 'Later changes could be lost' })}</DialogTitle>
            <DialogDescription>
              {t('preview.history.changedSince.description', {
                defaultValue:
                  'These items were changed after this step, or it cannot be told whether they were. Reverting them puts back what was there before the step and takes any later change away.',
              })}
            </DialogDescription>
          </DialogHeader>
          <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto">
            {pending.findings.map((f) => {
              const actor = f.by ? names.get(f.by) : undefined;
              const who = actor?.kind === 'resolved' ? actor.name : f.by;
              return (
                <li
                  key={JSON.stringify([f.type, f.name, f.member])}
                  className="rounded-md border px-2.5 py-2 text-sm"
                  data-testid="commit-changed-item"
                >
                  <p className="truncate font-mono text-xs">
                    {f.type}/{f.name}
                    {f.member ? ` · ${f.member}` : ''}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Badge tone="neutral" className="whitespace-normal">{changeLabel[f.change]}</Badge>
                    {who ? <span>{who}</span> : null}
                    {f.at ? <span>{formatDateTimeStamp(f.at, { locale })}</span> : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="ghost" disabled={busy} onClick={onCancel} data-testid="commit-changed-cancel">
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => onChoose('replace')} data-testid="commit-changed-replace">
              {t('preview.history.changedSince.replace', { defaultValue: 'Revert everything' })}
            </Button>
            {keepsSomething ? (
              <Button disabled={busy} onClick={() => onChoose('keep')} data-testid="commit-changed-keep">
                {t('preview.history.changedSince.keep', { defaultValue: 'Keep the later edits' })}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

export function CommitTimeline({ open, onOpenChange, packageId, onReverted }: CommitTimelineProps) {
  const { t } = useObjectTranslation();
  const [commits, setCommits] = useState<CommitEntry[] | null>(null);
  /**
   * objectui#3529 — the failure is kept whole, not flattened to its `.message`.
   * An unreachable commit store and a 404 used to read as the same bare status
   * code, and this panel is the surface an operator uses DURING an outage;
   * `unreachable` is what lets the copy below say "the read did not happen,
   * retry" instead of showing them a number.
   */
  const [error, setError] = useState<{ message: string; unreachable: boolean } | null>(null);
  const [reverting, setReverting] = useState<string | null>(null);
  const [asking, setAsking] = useState<PendingRevert | null>(null);

  // The one read this panel waits for, up to a minute while the system starts.
  // A later read, another package and closing the panel end it.
  const readRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    readRef.current?.abort();
    const { signal } = (readRef.current = new AbortController());
    setCommits(null);
    setError(null);
    try {
      const listed = await fetchCommits(packageId, signal);
      if (!signal.aborted) setCommits(listed);
    } catch (e) {
      if (signal.aborted) return;
      // Still fail-loud: `commits` stays null, so the empty-history copy below
      // is unreachable on an error path (ADR-0110 D3 / objectstack#5980).
      setError({ message: (e as Error).message, unreachable: isCommitStoreUnreachable(e) });
    }
  }, [packageId]);

  useEffect(() => {
    if (!open) return;
    void load();
    return () => readRef.current?.abort();
  }, [open, load]);

  // A failed read is read again on the pulse the connection notice's Retry sends.
  const failed = error !== null;
  useEffect(
    () => (open && failed ? subscribeMetadataRefresh(() => void load()) : undefined),
    [open, failed, load],
  );

  const onRevert = async (commit: CommitEntry, choice?: RevertChoice) => {
    setReverting(commit.id);
    try {
      const outcome = await revertCommit(packageId, commit.id, choice);
      setAsking(null);
      if (!outcome.success) {
        // The revert ran and left some items as they were: say how many of
        // each, and the server's sentence for the first one it names.
        const [first] = outcome.failed;
        toast.error(
          t('preview.history.revertPartial', {
            reverted: outcome.revertedCount,
            failed: outcome.failed.length,
            defaultValue: 'The revert is incomplete. Reverted: {{reverted}}. Not reverted: {{failed}}.',
          }) + (first ? ` ${first.type}/${first.name}: ${first.error}` : ''),
        );
      } else if (outcome.keptCount > 0) {
        toast.success(
          outcome.revertedCount > 0
            ? t('preview.history.revertedKept', { defaultValue: 'Reverted — the later edits were kept.' })
            : t('preview.history.keptAll', { defaultValue: 'Nothing was reverted — the later edits were kept.' }),
        );
      } else {
        toast.success(t('preview.history.reverted', { defaultValue: 'Reverted — the change has been undone.' }));
      }
      if (outcome.revertedCount > 0) onReverted?.();
      // Read again whatever the outcome: a partial revert changed the list too.
      await load();
    } catch (e) {
      if (isCommitRevertConfirmation(e)) {
        // Nothing was written. Ask; a choice made for an older state comes
        // back here with the items as they stand now.
        setAsking({ commit, findings: e.findings, findingSet: e.findingSet });
        return;
      }
      setAsking(null);
      toast.error(
        // A WRITE that could not reach the store is not simply "try again": the
        // revert may or may not have landed (a proxy can shed a 503 after
        // forwarding), and re-issuing it appends a SECOND revert commit to an
        // append-only log. So this half's retryable copy tells the operator to
        // re-read the timeline first — same unreachable fact, honest disposition.
        isCommitStoreUnreachable(e)
          ? t('preview.history.revertUnavailable', {
              defaultValue:
                'Commit store temporarily unreachable — the revert may not have been applied. Reopen this history to check before retrying.',
            })
          : `${t('preview.history.revertFailed', { defaultValue: 'Revert failed' })}: ${(e as Error).message}`,
      );
    } finally {
      setReverting(null);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[420px] sm:max-w-[420px]" data-testid="commit-timeline-panel">
        <SheetHeader>
          <SheetTitle>{t('preview.history.title', { defaultValue: 'Build history' })}</SheetTitle>
          <SheetDescription>
            {t('preview.history.description', {
              defaultValue:
                'Every change to this app, newest first. Revert any step to undo it — no publish confirmation needed.',
            })}
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4 flex flex-col gap-2 overflow-y-auto px-4 pb-6">
          {error ? (
            <p className="text-sm text-destructive" data-testid="commit-history-error">
              {error.unreachable
                ? t('preview.history.loadFailedUnavailable', {
                    defaultValue:
                      'Commit store temporarily unreachable — this read did not happen, so no history is shown. Retry in a moment.',
                  })
                : `${t('preview.history.loadFailed', { defaultValue: 'Could not load history:' })} ${error.message}`}
            </p>
          ) : commits === null ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('preview.history.loading', { defaultValue: 'Loading history…' })}
            </div>
          ) : commits.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t('preview.history.empty', { defaultValue: 'No history yet for this app.' })}
            </p>
          ) : (
            commits.map((c) => (
              <div
                key={c.id}
                className="flex items-start gap-2.5 rounded-md border px-2.5 py-2 text-sm"
                data-testid="commit-row"
              >
                <GitBranch
                  className={`mt-0.5 h-4 w-4 shrink-0 ${c.operation === 'revert' ? 'text-muted-foreground' : 'text-primary'}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {c.message ??
                      (c.operation === 'revert'
                        ? t('preview.history.revertLabel', { defaultValue: 'Reverted a change' })
                        : t('preview.history.applyLabel', { defaultValue: 'Build change' }))}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    {c.operation === 'revert' ? (
                      <Badge variant="outline" className="border-muted-foreground/30">
                        {t('preview.history.revert', { defaultValue: 'revert' })}
                      </Badge>
                    ) : null}
                    {/*
                      objectui#9266 — ONE interpolated key, not a number glued to a
                      bare unit word. The old spelling composed the phrase here
                      (`{c.itemCount} {t('preview.history.items')}`), so the packs
                      could only supply a noun that had to agree with a number they
                      never saw: six of the ten rendered `1 Elemente` / `1 éléments`
                      / `1 elementos` / `1 itens` / `1 элементов` / `1 عناصر`.
                      Passing `count` lets each pack own BOTH the word order and the
                      agreement — the same repair, and the same reasoning, as
                      `fields.textarea.charactersRemaining`: a formulation whose
                      grammar does not bend on the number is correct at every count
                      without ten plural entries per pack. ⛔ A real `_one`/`_other`
                      family is NOT the fix here: `all-locales-key-parity.test.ts`
                      requires identical key sets across the ten packs, so `ru` can
                      have no `_few` and `ar` no `_two`/`_many`, and those categories
                      fall through to the base key — measured, `ru` would still read
                      `2 элементов` at the counts a build history most often shows.
                    */}
                    <span>
                      {t('preview.history.items', {
                        count: c.itemCount,
                        defaultValue: '{{count}} item(s)',
                      })}
                    </span>
                    {c.actor ? <span>· {c.actor}</span> : null}
                    {c.createdAt ? <span>· {relativeTime(c.createdAt)}</span> : null}
                  </p>
                  {c.memberItems ? (
                    // objectstack#23073 — the bundle member of each touched
                    // item that has one, so two languages of one template read
                    // as two items. A name-only item adds nothing here.
                    <ul className="mt-1 flex flex-col gap-0.5" data-testid="commit-member-items">
                      {c.memberItems.map((it) => (
                        <li
                          key={JSON.stringify([it.type, it.name, it.member])}
                          className="truncate font-mono text-xs text-muted-foreground"
                        >
                          {it.type}/{it.name} · {it.member}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                {c.operation === 'apply' ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="shrink-0"
                    disabled={reverting !== null}
                    onClick={() => onRevert(c)}
                    data-testid="commit-revert"
                  >
                    {reverting === c.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <>
                        <Undo2 className="me-1 h-3.5 w-3.5" />
                        {t('preview.history.revertAction', { defaultValue: 'Revert' })}
                      </>
                    )}
                  </Button>
                ) : null}
              </div>
            ))
          )}
        </div>
      </SheetContent>
      <ChangedSinceDialog
        pending={asking}
        busy={reverting !== null}
        onChoose={(laterEdits) => asking && void onRevert(asking.commit, { laterEdits, findingSet: asking.findingSet })}
        onCancel={() => setAsking(null)}
      />
    </Sheet>
  );
}
