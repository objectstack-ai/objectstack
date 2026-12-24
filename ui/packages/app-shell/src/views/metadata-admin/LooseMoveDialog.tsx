// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 — the move's confirm step: what moving a selection of
 * loose items into one package would do, read from the move door's dry run,
 * then the move itself (`looseMove.ts`).
 *
 *  - Opened with the target the person picked and the selection, it asks the
 *    door at once for a dry run and draws its answer: each item and what its
 *    addresses become, or each refused item with the door's own sentence.
 *  - A set refused because a moved item names a loose item left behind
 *    (`REFERENCE_LEFT_BEHIND`, ADR-0150 D3 (a)) offers to add those items and
 *    check again: the selection may then hold items of other types.
 *  - Move makes the real call. A save-door judge runs only there, so it can
 *    refuse what the dry run passed; that refusal is drawn the same way, with
 *    nothing moved (the door is whole or nothing).
 *  - The text says what undoing the move means: reverting its package commit
 *    takes the items out of the package, it does not make them loose again.
 */

import * as React from 'react';
import { AlertTriangle, ArrowRight, Loader2 } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@object-ui/components';
import type { MoveIntoPackageResponse } from '@objectstack/spec/api';
import { t, tFormat, translateMetadataType } from './i18n.js';
import { moveLooseItems, referencesLeftBehind, withLooseItems, type LooseItem } from './looseMove.js';

type Step =
  | { kind: 'checking' }
  | { kind: 'checked'; answer: MoveIntoPackageResponse; fromMove: boolean }
  | { kind: 'moving'; answer: MoveIntoPackageResponse }
  | { kind: 'failed'; error: string };

function itemText(item: { type: string; name: string; member?: string }, locale: string): string {
  const kind = translateMetadataType(item.type, locale);
  return item.member ? `${kind} ${item.name} (${item.member})` : `${kind} ${item.name}`;
}

export interface LooseMoveDialogProps {
  /** The package picked; `null` keeps the dialog closed. */
  target: { id: string; label: string } | null;
  /** The selection the person made. */
  items: readonly LooseItem[];
  locale: string;
  onClose: () => void;
  /** The move was made: the door's answer. */
  onMoved: (answer: MoveIntoPackageResponse) => void;
  /** The door; a test hands its own. */
  move?: typeof moveLooseItems;
}

export function LooseMoveDialog({ target, items, locale, onClose, onMoved, move = moveLooseItems }: LooseMoveDialogProps) {
  const [working, setWorking] = React.useState<LooseItem[]>([...items]);
  const [step, setStep] = React.useState<Step>({ kind: 'checking' });
  const runRef = React.useRef(0);

  const check = React.useCallback(
    (selection: LooseItem[]) => {
      if (!target) return;
      const run = ++runRef.current;
      setStep({ kind: 'checking' });
      move(target.id, selection, true).then(
        (answer) => {
          if (runRef.current === run) setStep({ kind: 'checked', answer, fromMove: false });
        },
        (err: unknown) => {
          if (runRef.current === run) setStep({ kind: 'failed', error: err instanceof Error ? err.message : String(err) });
        },
      );
    },
    [target, move],
  );

  // A new target or selection starts over from the person's selection.
  const itemsKey = JSON.stringify(items);
  React.useEffect(() => {
    if (!target) {
      runRef.current++;
      return;
    }
    const selection = [...items];
    setWorking(selection);
    check(selection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.id, itemsKey, check]);

  const close = () => {
    if (step.kind === 'moving') return;
    runRef.current++;
    onClose();
  };

  const runMove = (answer: MoveIntoPackageResponse) => {
    if (!target) return;
    const run = ++runRef.current;
    setStep({ kind: 'moving', answer });
    move(target.id, working, false).then(
      (moved) => {
        if (runRef.current !== run) return;
        if (moved.outcome === 'moved') onMoved(moved);
        else setStep({ kind: 'checked', answer: moved, fromMove: true });
      },
      (err: unknown) => {
        if (runRef.current === run) setStep({ kind: 'failed', error: err instanceof Error ? err.message : String(err) });
      },
    );
  };

  const answer = step.kind === 'checked' || step.kind === 'moving' ? step.answer : null;
  const refused = answer?.outcome === 'refused' ? answer.refused : [];
  const toAdd = answer ? referencesLeftBehind(working, refused) : [];
  const passes = answer?.outcome === 'would_move';

  return (
    <Dialog open={!!target} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-lg" data-testid="loose-move-dialog">
        <DialogHeader>
          <DialogTitle>
            {tFormat('engine.looseMove.confirm.title', locale, { count: working.length, package: target?.label ?? '' })}
          </DialogTitle>
          <DialogDescription>{t('engine.looseMove.confirm.description', locale)}</DialogDescription>
        </DialogHeader>

        {step.kind === 'checking' && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="loose-move-checking">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t('engine.looseMove.confirm.checking', locale)}
          </p>
        )}

        {step.kind === 'failed' && (
          <p className="flex items-start gap-2 text-sm text-destructive" role="alert" data-testid="loose-move-failed">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {tFormat('engine.looseMove.confirm.failed', locale, { error: step.error })}
          </p>
        )}

        {answer && answer.outcome !== 'refused' && (
          <ul className="max-h-64 space-y-1.5 overflow-y-auto rounded-md border p-2 text-sm" data-testid="loose-move-items">
            {answer.moved.map((m) => (
              <li key={`${m.type}:${m.name}:${m.member ?? ''}`} data-testid={`loose-move-item-${m.type}-${m.name}`}>
                <span className="font-medium">{itemText(m, locale)}</span>
                {m.states.length === 1 && m.states[0] === 'draft' && (
                  <span className="ms-1.5 [unicode-bidi:isolate] text-xs text-muted-foreground">{t('engine.looseMove.confirm.draftOnly', locale)}</span>
                )}
                {m.environmentAddress && m.qualifiedAddress && (
                  <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                    {t('engine.looseMove.confirm.address', locale)}
                    <code>{m.environmentAddress}</code>
                    <ArrowRight className="h-3 w-3 rtl:rotate-180" aria-hidden="true" />
                    <code>{m.qualifiedAddress}</code>
                  </span>
                )}
                {m.aiFaceName && (
                  <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                    {t('engine.looseMove.confirm.aiFace', locale)}
                    <code>{m.aiFaceName.before}</code>
                    <ArrowRight className="h-3 w-3 rtl:rotate-180" aria-hidden="true" />
                    <code>{m.aiFaceName.after}</code>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}

        {refused.length > 0 && (
          <div className="space-y-2" data-testid="loose-move-refused">
            <p className="text-sm font-medium text-destructive">
              {step.kind === 'checked' && step.fromMove
                ? t('engine.looseMove.confirm.refusedOnMove', locale)
                : t('engine.looseMove.confirm.refused', locale)}
            </p>
            <ul className="max-h-64 space-y-1.5 overflow-y-auto rounded-md border border-destructive/30 p-2 text-sm">
              {refused.map((r) => (
                <li key={`${r.type}:${r.name}:${r.member ?? ''}`} data-testid={`loose-move-refused-${r.type}-${r.name}`}>
                  <span className="font-medium">{itemText(r, locale)}</span>
                  <span className="ms-1.5 [unicode-bidi:isolate] text-xs text-muted-foreground">{r.code}</span>
                  <span className="block text-xs">{r.error}</span>
                </li>
              ))}
            </ul>
            {toAdd.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const next = withLooseItems(working, toAdd);
                  setWorking(next);
                  check(next);
                }}
                data-testid="loose-move-add-references"
              >
                {tFormat('engine.looseMove.confirm.addReferences', locale, {
                  count: toAdd.length,
                  items: toAdd.map((i) => itemText(i, locale)).join(', '),
                })}
              </Button>
            )}
          </div>
        )}

        {passes && (
          <div className="space-y-1 text-xs text-muted-foreground" data-testid="loose-move-notes">
            <p>{t('engine.looseMove.confirm.dryRunNote', locale)}</p>
            <p>{t('engine.looseMove.confirm.undoNote', locale)}</p>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close} disabled={step.kind === 'moving'} data-testid="loose-move-cancel">
            {t('engine.looseMove.confirm.cancel', locale)}
          </Button>
          {step.kind === 'failed' ? (
            <Button type="button" onClick={() => check(working)} data-testid="loose-move-retry">
              {t('engine.looseMove.confirm.retry', locale)}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!passes || step.kind !== 'checked'}
              onClick={() => answer && runMove(answer)}
              data-testid="loose-move-confirm"
            >
              {step.kind === 'moving'
                ? t('engine.looseMove.confirm.moving', locale)
                : tFormat('engine.looseMove.confirm.move', locale, { count: working.length })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
