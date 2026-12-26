// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Access & Sharing → Upgrade Notices (objectstack#41804, epic
 * objectstack#41276 phase 2, ADR-0168 D2): after an app upgrade, every
 * customer access adjustment the upgrade touched, one notice each, with what
 * the administrator can do about it. The fail-open classes of every app come
 * first (risks R2, R4); the rest are grouped by app.
 *
 * The page reads the findings door and the reads the permission-set and
 * position pages already make (labels, the set in force); every action goes
 * through the door that owns the row (`upgradeNoticesWrites.ts`). An upgrade
 * never changes an adjustment by itself: nothing here runs without a click.
 * Only a caller who manages metadata sees the notices and their actions
 * (the findings door answers anyone else `403`).
 *
 * Within a group, the notices of one adjustment row stand together, and the
 * row's block carries 「保持我的设置」 (ruling 7910347415): one press, after a
 * confirmation, keeps every adjustment of the row and the row leaves the page.
 *
 * The page also lists the permission sets apps suggest giving to every member
 * that nobody has accepted or declined (objectstack#42698), below the fail-open
 * notices (`SuggestedForEveryone.tsx`). They are read on their own: while one
 * is waiting the page never says there is nothing to do, and a refused read
 * says so beside the findings.
 */

import * as React from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Empty,
  EmptyDescription,
  EmptyTitle,
  Skeleton,
  cn,
} from '@object-ui/components';
import { toast } from 'sonner';
import { BellRing } from 'lucide-react';
import { useMetadataType } from '../../../providers/MetadataProvider.js';
import { useCanAuthorMetadata } from '../../../hooks/useCanAuthorMetadata.js';
import { PageHeader } from '../../../layout/PageHeader.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import type { AdjustmentChange } from '../permission-sets/permissionSetAdjustmentWrites.js';
import { useSetupPermissionSets } from '../permission-sets/useSetupPermissionSets.js';
import { usePositionsCopy } from '../positions/positionsCopy.js';
import { everyoneSuggestions } from '../positions/positionsModel.js';
import { SetupAccessFrame, joinNames } from '../positions/setupAccessWords.js';
import { useSetupPositions } from '../positions/useSetupPositions.js';
import { useAdjustmentAdvisories } from '../useAdjustmentAdvisories.js';
import { SuggestedForEveryone, SuggestionsRefused } from './SuggestedForEveryone.js';
import { useUpgradeNoticesCopy, type UpgradeNoticesC } from './upgradeNoticesCopy.js';
import {
  asksConfirmation,
  findingKey,
  groupNotices,
  isWholeRow,
  keepsRow,
  noticeActionsOf,
  noticeRowsOf,
  rowKey,
  rowNotices,
  setCellOf,
  type AdjustmentRowRef,
  type UpgradeFinding,
  type UpgradeFindingsAnswer,
  type UpgradeNoticeAction,
} from './upgradeNoticesModel.js';
import { noticeSentence, rowSubjectText, setCellText, subjectText, valueText, type NoticeLabels } from './upgradeNoticesText.js';
import { keepRow, runNoticeAction, type NoticeWriteIo } from './upgradeNoticesWrites.js';
import { useUpgradeFindings } from './useUpgradeFindings.js';

const label = (item: { name?: unknown; label?: unknown } | undefined, name: string): string =>
  typeof item?.label === 'string' && item.label ? item.label : name;

export function UpgradeNoticesPage(): React.ReactElement {
  return (
    <SetupAccessFrame>
      <UpgradeNoticesOrRefusal />
    </SetupAccessFrame>
  );
}

function UpgradeNoticesOrRefusal(): React.ReactElement {
  const { c } = useUpgradeNoticesCopy();
  const canWrite = useCanAuthorMetadata();
  if (!canWrite) {
    return (
      <div className="p-4 sm:p-6" data-testid="upgrade-notices-page">
        <Alert data-testid="upgrade-notices-not-allowed">
          <AlertDescription>{c('notAllowed')}</AlertDescription>
        </Alert>
      </div>
    );
  }
  return <UpgradeNotices />;
}

/** A notice action's confirmation: the finding, the action, and what to show. */
interface NoticeConfirmation {
  finding: UpgradeFinding;
  action: UpgradeNoticeAction;
  title: string;
  body: string;
  /** The cells the set door says widen, listed under the sentence. */
  widened?: readonly string[];
}

/** A pending confirmation: what the dialog says, and what confirming runs. */
interface Pending {
  title: string;
  body: string;
  widened?: readonly string[];
  run: () => void;
}

/** The busy key of a row being kept. */
const keepKey = (row: AdjustmentRowRef): string => `keep|${rowKey(row)}`;

function UpgradeNotices(): React.ReactElement {
  const { c } = useUpgradeNoticesCopy();
  const { c: say } = usePositionsCopy();
  const { read, refresh } = useUpgradeFindings(true);
  const setsData = useSetupPermissionSets();
  const positionsData = useSetupPositions({ canWrite: true });
  const { items: objectItems } = useMetadataType('object');
  const client = useMetadataClient();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<Pending | null>(null);
  const announceAdvisories = useAdjustmentAdvisories();

  const answer: UpgradeFindingsAnswer | null = read.state === 'ready' ? read.answer : null;

  const objects = Array.isArray(objectItems) ? (objectItems as ServedObject[]) : [];
  const labels: NoticeLabels = {
    object: (name) => label(objects.find((o) => o.name === name), name),
    set: (name) => label(setsData.sets.find((s) => s.name === name), name),
    position: (name) => label(positionsData.positions.find((p) => p.name === name), name),
    version: (pkg) => answer?.apps.find((a) => a.package === pkg)?.version,
  };
  const appName = (pkg: string): string => {
    const name = setsData.packages?.get(pkg)?.name;
    return typeof name === 'string' && name ? name : pkg;
  };

  const io: NoticeWriteIo = {
    announceAdvisories,
    sets: setsData.sets,
    pairOf: (pkg) => answer?.apps.find((a) => a.package === pkg)?.customizationPackage ?? `${pkg}.custom`,
    readPositionRow: async (position, pair) =>
      (await client.get<Record<string, unknown>>('position_extension', position, { packageId: pair })) ?? null,
    fallback: (status) => c('refusedFallback', { status }),
  };

  const run = async (f: UpgradeFinding, action: UpgradeNoticeAction, confirmed: boolean): Promise<void> => {
    setBusy(findingKey(f));
    try {
      const outcome = await runNoticeAction(f, action, io, confirmed);
      if (outcome.kind === 'confirm') {
        // The set door asks about cells the page did not ask about: ask now, for the same action.
        askNotice(doorConfirmationOf(f, action, outcome.widened, c, labels, {
          objects,
          sets: setsData.loading || setsData.error ? null : setsData.sets,
        }));
        return;
      }
      if (outcome.kind === 'refused') {
        toast.error(c('refused', { reason: outcome.message || c('readBeforeFailed') }));
        return;
      }
      toast.success(c(`done.${action}` as 'done.adopt', { name: f.renamedTo ? labels.position(f.renamedTo) : '' }));
      await Promise.all([refresh(), setsData.refresh(), positionsData.refresh()]);
    } finally {
      setBusy(null);
    }
  };

  const askNotice = (confirmation: NoticeConfirmation): void => {
    setPending({
      title: confirmation.title,
      body: confirmation.body,
      widened: confirmation.widened,
      run: () => void run(confirmation.finding, confirmation.action, true),
    });
  };

  const onAction = (f: UpgradeFinding, action: UpgradeNoticeAction) => {
    if (asksConfirmation(f, action)) askNotice(confirmationOf(f, action, c, labels));
    else void run(f, action, false);
  };

  const keep = async (row: AdjustmentRowRef): Promise<void> => {
    setBusy(keepKey(row));
    try {
      const outcome = await keepRow(row, io);
      if (outcome.kind !== 'done') {
        toast.error(c('refused', { reason: (outcome.kind === 'refused' && outcome.message) || c('readBeforeFailed') }));
        return;
      }
      toast.success(c('done.keep', { subject: rowSubjectText(row, c, labels) }));
      await Promise.all([refresh(), setsData.refresh(), positionsData.refresh()]);
    } finally {
      setBusy(null);
    }
  };

  // 「保持我的设置」 always asks first: it keeps every adjustment of the row.
  const onKeep = (row: AdjustmentRowRef, found: UpgradeFindingsAnswer) => {
    const subject = rowSubjectText(row, c, labels);
    setPending({
      title: c('confirm.keepTitle', { subject }),
      body: c('confirm.keepBody', {
        subject,
        count: rowNotices(found, row).length,
        version: found.apps.find((a) => a.package === row.package)?.version ?? '',
      }),
      run: () => void keep(row),
    });
  };

  const suggestions = positionsData.suggestions;
  const waiting = suggestions.state === 'read' ? everyoneSuggestions(suggestions.rows).pending : [];
  const suggested = (
    <SuggestedForEveryone
      key="suggestions"
      waiting={waiting}
      appName={appName}
      setLabel={labels.set}
      positionLabel={labels.position}
    />
  );

  let body: React.ReactNode;
  if (read.state === 'loading' || read.state === 'off') {
    body = <Skeleton className="h-40 w-full" data-testid="upgrade-notices-loading" aria-label={say('list.loading')} />;
  } else if (read.state === 'forbidden') {
    body = (
      <Alert data-testid="upgrade-notices-not-allowed">
        <AlertDescription>{c('notAllowed')}</AlertDescription>
      </Alert>
    );
  } else if (read.state === 'failed') {
    body = (
      <div className="space-y-6">
        <div className="space-y-2" data-testid="upgrade-notices-failed">
          <p className="text-sm text-destructive">{c('failed', { reason: read.message })}</p>
          <Button size="sm" variant="outline" onClick={() => void refresh()}>
            {c('retry')}
          </Button>
        </div>
        {suggested}
      </div>
    );
  } else {
    const groups = groupNotices(read.answer);
    body = (
      <div className="space-y-6">
        {groups.length > 0 || waiting.length > 0 ? null : suggestions.state === 'idle' ? (
          <Skeleton className="h-40 w-full" data-testid="upgrade-notices-loading" aria-label={say('list.loading')} />
        ) : (
          <Empty data-testid="upgrade-notices-empty">
            <EmptyTitle>{c('emptyTitle')}</EmptyTitle>
            <EmptyDescription>{c('empty')}</EmptyDescription>
          </Empty>
        )}
        {[
          ...groups.filter((g) => g.kind === 'attention'),
          'suggestions' as const,
          ...groups.filter((g) => g.kind === 'app'),
        ].map((group) => {
          if (group === 'suggestions') return suggested;
          const attention = group.kind === 'attention';
          const app = group.package ? read.answer.apps.find((a) => a.package === group.package) : undefined;
          return (
            <section
              key={attention ? 'attention' : group.package}
              className="space-y-2"
              data-testid={attention ? 'upgrade-notices-attention' : 'upgrade-notices-app'}
              data-package={group.package}
            >
              <div>
                <h2 className={cn('text-sm font-semibold', attention && 'text-destructive')}>
                  {attention
                    ? c('group.attention')
                    : [appName(group.package!), app?.version].filter(Boolean).join(' ')}
                </h2>
                {attention ? <p className="text-xs text-muted-foreground">{c('group.attentionHint')}</p> : null}
              </div>
              {noticeRowsOf(group.findings).map((block) => {
                const keeping = busy === keepKey(block.row);
                return (
                  <div
                    key={rowKey(block.row)}
                    className="rounded-md border"
                    data-testid="upgrade-notice-row"
                    data-type={block.row.type}
                    data-name={block.row.name}
                    aria-busy={keeping || undefined}
                  >
                    <div className="flex flex-col gap-2 border-b bg-muted/40 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                      <p className="min-w-0 truncate text-xs font-medium text-muted-foreground">
                        {rowSubjectText(block.row, c, labels)}
                      </p>
                      {keepsRow(read.answer, block.row) ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="shrink-0 self-start sm:self-auto"
                          disabled={busy !== null}
                          onClick={() => onKeep(block.row, read.answer)}
                          data-testid="upgrade-notices-keep"
                        >
                          {c('row.keep')}
                        </Button>
                      ) : null}
                    </div>
                    <ul className="divide-y">
                      {block.findings.map((f) => (
                        <NoticeRow
                          key={findingKey(f)}
                          finding={f}
                          sentence={noticeSentence(f, c, labels)}
                          appLabel={attention ? appName(f.package) : undefined}
                          c={c}
                          busy={busy === findingKey(f) || keeping}
                          disabled={busy !== null}
                          onAction={(action) => onAction(f, action)}
                        />
                      ))}
                    </ul>
                  </div>
                );
              })}
            </section>
          );
        })}
        {read.answer.planOnlyVendorAddedSets.length > 0 ? (
          <p className="text-xs text-muted-foreground" data-testid="upgrade-notices-plan-only">
            {c('planOnly', { apps: joinNames(read.answer.planOnlyVendorAddedSets.map(appName), say('list.sep')) })}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-auto" data-testid="upgrade-notices-page">
      <PageHeader title={c('title')} subtitle={c('subtitle')} icon={<BellRing className="h-4 w-4" />} />
      <div className="space-y-4 p-4 sm:p-6">
        {suggestions.state === 'refused' && read.state !== 'forbidden' ? (
          <SuggestionsRefused sentence={suggestions.sentence} onRetry={() => void positionsData.refresh()} />
        ) : null}
        {body}
      </div>
      <Dialog open={pending !== null} onOpenChange={(open) => (!open ? setPending(null) : undefined)}>
        <DialogContent data-testid="upgrade-notices-confirm">
          <DialogHeader className="px-6 sm:ps-0">
            <DialogTitle>{pending?.title}</DialogTitle>
            <DialogDescription>{pending?.body}</DialogDescription>
          </DialogHeader>
          {pending?.widened?.length ? (
            <ul
              className="max-h-[40vh] space-y-0.5 overflow-y-auto rounded-md border bg-muted/40 px-3 py-2 text-sm font-semibold"
              data-testid="upgrade-notices-confirm-widened"
            >
              {pending.widened.map((cell) => <li key={cell}>{cell}</li>)}
            </ul>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>
              {c('confirm.cancel')}
            </Button>
            <Button
              onClick={() => {
                const p = pending;
                setPending(null);
                p?.run();
              }}
              data-testid="upgrade-notices-confirm-ok"
            >
              {c('confirm.ok')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The confirmation an action asks for. */
export function confirmationOf(
  f: UpgradeFinding,
  action: UpgradeNoticeAction,
  c: UpgradeNoticesC,
  labels: NoticeLabels,
): NoticeConfirmation {
  if (action === 'moveToNewName' && f.renamedTo) {
    const name = labels.position(f.renamedTo);
    return {
      finding: f,
      action,
      title: c('confirm.moveTitle', { name }),
      body: c('confirm.moveBody', { old: labels.position(f.name), name }),
    };
  }
  return {
    finding: f,
    action,
    title: c('confirm.adoptTitle'),
    body: c('confirm.adoptBody', {
      subject: subjectText(f, c, labels),
      app: valueText(f.appValue, c),
      mine: valueText(f.value, c),
    }),
  };
}

/** The title of what an action asks, when the set door is the one that asks. */
const DOOR_TITLE = {
  adopt: 'confirm.adoptTitle',
  cleanup: 'confirm.cleanupTitle',
  deleteAdjustment: 'confirm.deleteTitle',
} as const;

/** An object as the metadata list serves it, to a caller who manages metadata with every field. */
interface ServedObject {
  name?: unknown;
  label?: unknown;
  fields?: unknown;
  /** Fields of a disabled package: still defined, left out of `fields`. */
  _withheldFields?: unknown;
}

/** What is served now, for the page to tell an adjustment on something gone from one still in force. */
export interface ServedTargets {
  /** Empty while not loaded. */
  objects: readonly ServedObject[];
  /** `null` while not loaded. */
  sets: ReadonlyArray<{ name: string }> | null;
}

const hasOwn = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);

/** Whether the served object no longer has the field. An object that is not served, or served without its fields, shows nothing. */
function fieldIsGone(key: string, objects: readonly ServedObject[]): boolean {
  const dot = key.indexOf('.');
  const field = key.slice(dot + 1);
  const object = objects.find((o) => o?.name === key.slice(0, dot));
  const fields = object?.fields;
  if (!object || !fields || typeof fields !== 'object') return false;
  const has = Array.isArray(fields) ? fields.some((f) => f?.name === field) : hasOwn(fields, field);
  const withheld = object._withheldFields;
  return !has && !(withheld && typeof withheld === 'object' && hasOwn(withheld, field));
}

/**
 * Whether what the adjustment was about is gone, so that taking it out gives
 * nobody anything. Read from what is served now: the notice's class compares
 * with the app as shipped, which does not say what is in use.
 */
function targetIsGone(f: UpgradeFinding, widened: readonly AdjustmentChange[], served: ServedTargets): boolean {
  if (f.class !== 'orphan_tightening_lost' && f.class !== 'orphan_harmless') return false;
  if (isWholeRow(f)) return served.sets !== null && !served.sets.some((s) => s.name === f.name);
  const cell = setCellOf(f.cell);
  return cell?.kind === 'field'
    && fieldIsGone(cell.target, served.objects)
    && widened.every((w) => w.kind === 'field' && fieldIsGone(w.target, served.objects));
}

/**
 * The confirmation the set door asks for (objectstack#44584). Where the target
 * is gone ({@link targetIsGone}) the dialog says what is removed, though the
 * door asks about the cell it held. A clean-up of a value the app now has too
 * changes nothing this set gives, only what a holder's other set may. Every
 * answer but the first lists the cells the door names.
 */
export function doorConfirmationOf(
  f: UpgradeFinding,
  action: UpgradeNoticeAction,
  widened: readonly AdjustmentChange[],
  c: UpgradeNoticesC,
  labels: NoticeLabels,
  served: ServedTargets,
): NoticeConfirmation {
  const subject = subjectText(f, c, labels);
  // The set door never answers 「迁到新名字」, a position's action.
  const title = c(DOOR_TITLE[action === 'moveToNewName' ? 'adopt' : action]);
  if (targetIsGone(f, widened, served)) {
    return { finding: f, action, title, body: c('confirm.cleanupBody', { subject }) };
  }
  return {
    finding: f,
    action,
    title,
    body: c(f.class === 'equal_to_app' ? 'confirm.cleanupLiftsBody' : 'confirm.widensBody', { subject }),
    widened: widened.map((change) => setCellText(change, c, labels)),
  };
}

/** One notice: its sentence and its buttons. */
export function NoticeRow(props: {
  finding: UpgradeFinding;
  sentence: string;
  /** The app's name, on a notice listed outside its app's group. */
  appLabel?: string;
  c: UpgradeNoticesC;
  busy: boolean;
  disabled: boolean;
  onAction: (action: UpgradeNoticeAction) => void;
}): React.ReactElement {
  const { finding: f, c } = props;
  const actions = noticeActionsOf(f);
  return (
    <li
      className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start sm:justify-between"
      data-testid="upgrade-notice"
      data-class={f.class}
      data-type={f.type}
      data-name={f.name}
      aria-busy={props.busy || undefined}
    >
      <div className="min-w-0 flex-1 space-y-1">
        {props.appLabel ? <Badge variant="outline" className="text-2xs">{props.appLabel}</Badge> : null}
        <p className="text-sm">{props.sentence}</p>
      </div>
      {actions.length > 0 ? (
        <div className="flex shrink-0 flex-wrap gap-2">
          {actions.map((action, i) => (
            <Button
              key={action}
              size="sm"
              variant={i === 0 ? 'default' : 'outline'}
              disabled={props.disabled}
              onClick={() => props.onAction(action)}
              data-testid={`upgrade-notice-${action}`}
            >
              {c(`action.${action}` as 'action.adopt')}
            </Button>
          ))}
        </div>
      ) : null}
    </li>
  );
}
