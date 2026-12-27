// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions: the confirm a write asks (remove a set, delete a
 * position) and the save dialog of an app position's adjustment
 * (objectstack#41800). The write runs while the dialog stays open; a refusal
 * is shown in it, in the server's words, and nothing closes until the write
 * either lands or the person cancels.
 *
 * The save dialog says what the change adds and removes, and — ADR-0168 M3,
 * S37 = A, the delegate gate stays fail-closed — which delegated
 * administrators lose reach over the position, with the two ways back. It
 * carries two typed slots that a later read fills: the people who hold each
 * delegate set (`DelegateReachLossShown.holders`) and the per-person impact of
 * the change. Until they are served, the dialog shows the summary only. It
 * takes no note: the change-note channel is not there yet.
 *
 * (objectstack#41802) The per-person impact is the shared
 * {@link AccessImpactPanel}: a host that knows the proposed change hands it in
 * as `impactChange` (the access-impact door's request shape), and the dialog
 * lists who the change really reaches under its summary. The read never
 * blocks the write: a failed or slow read says the list could not be
 * computed, and the summary and the buttons stay as they are.
 *
 * (objectstack#43096) The dialog is at most 90vh tall. The title and the
 * buttons always stay on screen, and everything between them is one scrolling
 * region, so no amount of content can push Save out of reach.
 */

import * as React from 'react';
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@object-ui/components';
import { AlertTriangle } from 'lucide-react';
import { sentenceGap, usePositionsCopy } from './positionsCopy.js';
import { joinNames } from './setupAccessWords.js';
import { AccessImpactPanel, type AccessImpactChange, type AccessImpactNoticeCode, type ImpactLabels } from '../accessOverview/AccessImpactPanel.js';
import type { SetupPositionsData } from './useSetupPositions.js';
import { useMetadataType } from '../../../providers/MetadataProvider.js';

const servedLabel = (item: { label?: unknown } | undefined, name: string): string =>
  typeof item?.label === 'string' && item.label ? item.label : name;

/**
 * The words the positions pages name objects, fields, sets and positions by in
 * the impact list (objectstack#41802): served labels, else the name.
 */
export function usePositionImpactLabels(data: Pick<SetupPositionsData, 'positions' | 'setsByName'>): Partial<ImpactLabels> {
  const { items } = useMetadataType('object');
  return React.useMemo(() => {
    const objects = (Array.isArray(items) ? items : []) as Array<{ name?: unknown; label?: unknown; fields?: unknown }>;
    const objectOf = (name: string) => objects.find((o) => o?.name === name);
    return {
      object: (name) => servedLabel(objectOf(name), name),
      // `object.field` → the field's label.
      field: (key) => {
        const [object, field] = [key.slice(0, key.indexOf('.')), key.slice(key.indexOf('.') + 1)];
        const raw = objectOf(object)?.fields as unknown;
        const def = Array.isArray(raw)
          ? raw.find((f: { name?: unknown }) => f?.name === field)
          : raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[field] : undefined;
        return servedLabel(def as { label?: unknown } | undefined, field);
      },
      set: (name) => servedLabel(data.setsByName.get(name), name),
      position: (name) => servedLabel(data.positions.find((p) => p.name === name), name),
    };
  }, [items, data.positions, data.setsByName]);
}

/** One delegate set a change takes out of reach, as the dialog names it. */
export interface DelegateReachLossShown {
  /** The delegate set's label. */
  delegate: string;
  /** The labels of the sets its allowlist does not name. */
  offList: string[];
  /** The people who hold the delegate set — a slot no read fills yet; absent: not shown. */
  holders?: readonly string[];
}

/**
 * One person a change affects, in words a host already holds. The door-fed
 * list is `impactChange` (objectstack#41802); this list stays for a host that
 * words its own.
 */
export interface PersonImpact {
  person: string;
  /** What the person gains or loses, in words. */
  detail: string;
}

export interface ConfirmWriteDialogProps {
  title: string;
  body: string;
  confirm: string;
  /** Runs the write; answers the refusal sentence to show, or `null` when it landed. */
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
  testId?: string;
  /** `default` for a save that adds; `destructive` (the default) for a removal or a delete. */
  tone?: 'default' | 'destructive';
  /** What the change adds and removes, by label. */
  changes?: { added: readonly string[]; removed: readonly string[] };
  /** The delegated administrators the change takes out of reach (ADR-0168 M3). */
  delegateLosses?: readonly DelegateReachLossShown[];
  /** Per-person lines a host words itself. */
  impact?: readonly PersonImpact[];
  /** [objectstack#41802] The proposed change, as the access-impact door takes it: the dialog lists who it really reaches. */
  impactChange?: AccessImpactChange;
  /** The words the impact list says names in. */
  impactLabels?: Partial<ImpactLabels>;
  /** Notice codes this dialog already says in its own words. */
  impactOmitNotices?: readonly AccessImpactNoticeCode[];
  /** Anything else the confirm asks (a choice), drawn above the buttons. */
  children?: React.ReactNode;
}

/** The delegate warning, shared by the save dialog and the single-permission dialog. */
export function DelegateReachWarning({ losses }: { losses: readonly DelegateReachLossShown[] }): React.ReactElement | null {
  const { locale, c } = usePositionsCopy();
  if (losses.length === 0) return null;
  return (
    <Alert className="border-warning/30 bg-warning-subtle text-warning-subtle-foreground" data-testid="position-delegate-warning">
      <AlertTriangle className="h-4 w-4" />
      <AlertDescription className="space-y-1 text-sm">
        {losses.map((loss) => (
          <p key={loss.delegate} data-testid="position-delegate-loss" data-delegate={loss.delegate}>
            {c('delegate.lose', {
              delegate: loss.delegate,
              sets: loss.offList.map((set) => c('adjust.quoted', { set })).join(c('ops.sep')),
            })}
            {loss.holders && loss.holders.length > 0 ? `${sentenceGap(locale)}${c('delegate.holders', { people: joinNames(loss.holders, c('ops.sep')) })}` : null}
          </p>
        ))}
        <p className="text-xs">{c('delegate.waysBack')}</p>
      </AlertDescription>
    </Alert>
  );
}

/** A `ref` that brings a refusal into view as it appears: it is the last thing in a dialog's scrolling region. */
export const showRefusal = (node: HTMLElement | null) => node?.scrollIntoView?.({ block: 'nearest' });

export function ConfirmWriteDialog({
  title,
  body,
  confirm,
  onConfirm,
  onClose,
  testId,
  tone = 'destructive',
  changes,
  delegateLosses,
  impact,
  impactChange,
  impactLabels,
  impactOmitNotices,
  children,
}: ConfirmWriteDialogProps) {
  const { c } = usePositionsCopy();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const quoted = (labels: readonly string[]) => labels.map((set) => c('adjust.quoted', { set })).join(c('ops.sep'));
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      {/* The bound of the action and flow dialogs: a flex column at most 90vh
          tall, in which only the region below gives up height and scrolls. */}
      <AlertDialogContent className="flex max-h-[90vh] flex-col" data-testid={testId ?? 'position-confirm'}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
        </AlertDialogHeader>
        {/* The ONE scrolling region, focusable so the keyboard can scroll it.
            The description is in it: a delete names every position it touches.
            `-mx-6 px-6` runs it to the dialog's edges; the vertical margins keep
            the description 8px under the title and a focus ring unclipped. */}
        <div
          className="-mx-6 -mb-1 -mt-3 grid min-h-0 flex-1 gap-4 overflow-y-auto px-6 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&>*]:min-w-0"
          role="region"
          aria-label={title}
          tabIndex={0}
          data-testid="position-confirm-body"
        >
          <AlertDialogDescription className="text-center sm:text-start">{body}</AlertDialogDescription>
          {changes && (changes.added.length > 0 || changes.removed.length > 0) && (
            <ul className="space-y-0.5 rounded-md border bg-muted/40 px-3 py-2 text-sm" data-testid="position-save-changes">
              {changes.added.length > 0 && <li data-testid="position-save-added">{c('save.add', { sets: quoted(changes.added) })}</li>}
              {changes.removed.length > 0 && (
                <li data-testid="position-save-removed">{c('save.remove', { sets: quoted(changes.removed) })}</li>
              )}
            </ul>
          )}
          {delegateLosses && <DelegateReachWarning losses={delegateLosses} />}
          {impact && impact.length > 0 && (
            <section className="space-y-0.5 text-sm" data-testid="position-save-impact">
              <h3 className="text-xs font-medium text-muted-foreground">{c('impact.title')}</h3>
              <ul>
                {impact.map((row) => (
                  <li key={row.person}>
                    {row.person}
                    <span className="text-muted-foreground"> · {row.detail}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {impactChange && <AccessImpactPanel change={impactChange} labels={impactLabels} omitNotices={impactOmitNotices} />}
          {children}
          {error && (
            <p ref={showRefusal} className="text-sm text-destructive" role="alert" data-testid="position-confirm-error">
              {error}
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{c('form.cancel')}</AlertDialogCancel>
          <Button
            variant={tone === 'destructive' ? 'destructive' : 'default'}
            disabled={busy}
            data-testid="position-confirm-ok"
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                const refusal = await onConfirm();
                if (refusal === null) onClose();
                else setError(refusal);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? c('write.working') : confirm}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
