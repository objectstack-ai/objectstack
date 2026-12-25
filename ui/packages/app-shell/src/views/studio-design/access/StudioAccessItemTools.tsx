// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a permission set's page and a position's page in Studio's Access group
 * share beside their own tabs (objectstack#45242): the item tools every Studio
 * item page offers, so an item opened here lacks none of them.
 *
 *  - References, History (with the audit log) and Source (with the layered
 *    comparison) after the page's own tabs, at the same `?tab=` values as on
 *    any item page (`ItemToolTabs`). Source edits the page's one buffer, so
 *    what it changes is saved as a draft like every other edit; History is
 *    offered only to a caller the trail doors admit.
 *  - ‹ › through the group's list, in the list's order, asking before unsaved
 *    edits are left.
 *  - The pending draft's line: that it is pending, who left it when that was
 *    the AI assistant, its review against the published item (the button, or a
 *    `?review=1` link), and its discard.
 *
 * Rolling back in History writes the published item, not the draft: the one
 * action in these tabs that does not wait for a publish, so its question says
 * it takes effect now.
 */

import * as React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, MoreHorizontal, Sparkles } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  cn,
} from '@object-ui/components';
import type { DraftChange, MetadataClient } from '@object-ui/data-objectstack';
import { confirmUnsavedLeave } from '../../../chrome/unsavedEdits.js';
import { useCanReadAuthoringTrail } from '../../../hooks/useCanAuthorMetadata.js';
import {
  ItemToolTabPanel,
  itemToolAddress,
  offeredItemToolTabs,
  readItemToolLocation,
  type ItemToolLocation,
  type ItemToolTabPanelProps,
} from '../../item-tools/ItemToolTabs.js';
import { DraftReviewSheet } from '../../metadata-admin/DraftReviewSheet.js';
import { useDraftReviewArrival } from '../../metadata-admin/useDraftReviewArrival.js';
import { t, tFormat } from '../../metadata-admin/i18n.js';
import { detailSequence } from '../../studio-detail/StudioDetailHeader.js';
import { isAgentDraftSurface } from '../StudioDraftMark.js';
import { STUDIO_HEADER_ICON_BUTTON } from '../studio-tokens.js';
import { STUDIO_ACCESS_TAB_PARAM, type StudioAccessToolAddress } from './studioAccessAddress.js';
import { useStudioAccessCopy } from './studioAccessCopy.js';
import { readSetForDraft, type StudioAccessType } from './studioAccessWrites.js';

type ToolTab = ItemToolTabPanelProps['tab'];
const TOOL_LABEL_KEY: Readonly<Record<ToolTab, string>> = {
  references: 'engine.studio.itemTabs.references',
  history: 'engine.studio.itemTabs.history',
  source: 'engine.studio.itemTabs.source',
};

export interface AccessToolTabs {
  /** The tools this caller is offered, in display order. */
  offered: readonly ToolTab[];
  /** The one the address opens, `null` on one of the page's own tabs. */
  open: (ItemToolLocation & { tab: ToolTab }) | null;
}

/** The item tools of an Access page, and the one its address opens. */
export function useAccessToolTabs(): AccessToolTabs {
  const [searchParams] = useSearchParams();
  const trail = useCanReadAuthoringTrail();
  const offered = offeredItemToolTabs({ trail }).filter((tab): tab is ToolTab => tab in TOOL_LABEL_KEY);
  return {
    offered,
    open: readItemToolLocation(searchParams.get(STUDIO_ACCESS_TAB_PARAM), offered) as AccessToolTabs['open'],
  };
}

/** The class of one tab link in an Access page's tab row. */
export function accessTabClass(active: boolean): string {
  return cn(
    'whitespace-nowrap border-b-2 pb-2',
    active ? 'border-foreground font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
  );
}

/** The item tools' links, after the page's own tabs. */
export function AccessToolTabLinks({
  tools,
  hrefOf,
  testIdPrefix,
}: {
  tools: AccessToolTabs;
  hrefOf: (tab: StudioAccessToolAddress) => string;
  testIdPrefix: string;
}): React.ReactElement {
  const { locale } = useStudioAccessCopy();
  return (
    <>
      <span aria-hidden="true" className="mt-0.5 h-4 w-px shrink-0 bg-border" />
      {tools.offered.map((tab) => {
        const active = tools.open?.tab === tab;
        return (
          <Link
            key={tab}
            to={hrefOf(tab)}
            aria-current={active ? 'page' : undefined}
            data-testid={`${testIdPrefix}-${tab}`}
            className={accessTabClass(active)}
          >
            {t(TOOL_LABEL_KEY[tab], locale)}
          </Link>
        );
      })}
    </>
  );
}

/** The open tool's body. */
export function AccessToolPanel({
  open,
  type,
  name,
  packageId,
  body,
  dirty,
  onChange,
  onRolledBack,
  hrefOf,
}: {
  open: NonNullable<AccessToolTabs['open']>;
  type: StudioAccessType;
  name: string;
  packageId: string;
  /** The page's edit buffer. */
  body: Record<string, unknown>;
  /** The buffer holds an unsaved edit: a rollback drops it, and its question says so. */
  dirty: boolean;
  /** Replaces the buffer; absent for a caller who may not write. */
  onChange?: (next: Record<string, unknown>) => void;
  /** Rollback is offered with it; called once one landed. */
  onRolledBack?: () => void;
  hrefOf: (tab: StudioAccessToolAddress) => string;
}): React.ReactElement {
  const { c, locale } = useStudioAccessCopy();
  const navigate = useNavigate();
  return (
    <ItemToolTabPanel
      tab={open.tab}
      view={open.view}
      onViewChange={(view) =>
        navigate(hrefOf(itemToolAddress({ tab: open.tab, view }) as StudioAccessToolAddress), { replace: true })
      }
      type={type}
      name={name}
      packageId={packageId}
      source={{ value: body, onChange }}
      onRolledBack={onRolledBack}
      rollbackConfirm={(version) => c(dirty ? 'tools.rollbackConfirmDirty' : 'tools.rollbackConfirm', { version })}
      locale={locale}
      className=""
    />
  );
}

/** ‹ › through the group's list, and the item's place in it. */
export function AccessItemPager({
  names,
  current,
  hrefOf,
}: {
  /** The list's names, in its order. */
  names: readonly string[];
  current: string;
  hrefOf: (name: string) => string;
}): React.ReactElement | null {
  const { locale } = useStudioAccessCopy();
  const navigate = useNavigate();
  const at = detailSequence(names, current);
  if (at.index === null || at.total < 2) return null;
  const step = (to: string | null, labelKey: string, testId: string, icon: React.ReactNode) => (
    <button
      type="button"
      data-testid={testId}
      aria-label={t(labelKey, locale)}
      title={t(labelKey, locale)}
      disabled={to === null}
      onClick={() => to !== null && confirmUnsavedLeave(() => navigate(hrefOf(to)))}
      className={cn(STUDIO_HEADER_ICON_BUTTON, 'disabled:pointer-events-none disabled:opacity-40')}
    >
      {icon}
    </button>
  );
  return (
    <div
      role="group"
      className="flex shrink-0 items-center gap-0.5"
      data-testid="studio-access-pager"
      aria-label={tFormat('engine.studio.detailHeader.position', locale, { index: at.index, total: at.total })}
    >
      {step(
        at.previous,
        'engine.studio.detailHeader.previous',
        'studio-access-previous',
        <ChevronLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />,
      )}
      <span aria-hidden="true" className="whitespace-nowrap px-1 text-xs tabular-nums text-muted-foreground">
        {at.index} / {at.total}
      </span>
      {step(
        at.next,
        'engine.studio.detailHeader.next',
        'studio-access-next',
        <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />,
      )}
    </div>
  );
}

/** The header's ⋯ menu. */
export function AccessItemMenu({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale } = useStudioAccessCopy();
  const more = t('engine.studio.detailHeader.more', locale);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={more} title={more} className={STUDIO_HEADER_ICON_BUTTON} data-testid="studio-access-more">
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** What a draft review compares; read afresh each time it is asked for. */
type Review = { published: Record<string, unknown> | null; draft: Record<string, unknown> };

/**
 * The draft review of an Access page, opened by the draft line's button or by
 * a `?review=1` link. It reads the draft and the published item itself, so an
 * edit the page holds is neither shown in it nor lost to it.
 */
export function useAccessDraftReview(
  client: Pick<MetadataClient, 'layered' | 'getDraft'>,
  { type, name, packageId }: { type: StudioAccessType; name: string; packageId: string },
): { ask: () => void; sheet: React.ReactElement | null } {
  const { locale } = useStudioAccessCopy();
  const [review, setReview] = React.useState<Review | null>(null);
  // Unread counts as loading: the arrival settles on a finished read, never on none.
  const [reading, setReading] = React.useState(true);
  const [open, setOpen] = React.useState(false);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const read = async (): Promise<boolean> => {
    setReading(true);
    const answer = await readSetForDraft(client, name, packageId, type).catch(() => null);
    if (!mounted.current) return false;
    const next = answer?.kind === 'read' && answer.fromDraft ? { published: answer.published ?? null, draft: answer.body } : null;
    setReview(next);
    setReading(false);
    return next !== null;
  };
  useDraftReviewArrival({
    enabled: true,
    loading: reading,
    hasDraft: review !== null,
    reload: () => void read(),
    open: () => setOpen(true),
  });
  return {
    ask: () => void read().then((found) => found && setOpen(true)),
    sheet: review && (
      <DraftReviewSheet
        open={open}
        onOpenChange={setOpen}
        type={type}
        name={name}
        published={review.published}
        draft={review.draft}
        locale={locale}
      />
    ),
  };
}

/** Whether the AI assistant (the copilot, or a tool over MCP) wrote any of the pending draft. */
export function isAiDraft(changes: readonly DraftChange[] | null | undefined): boolean {
  return (changes ?? []).some((change) => isAgentDraftSurface(change.by));
}

/** The pending draft's line: what it is, its review, and its discard for a caller who may write. */
export function AccessDraftLine({
  text,
  ai,
  onReview,
  onDiscard,
  testId,
  discardTestId,
}: {
  /** The sentence for a draft a person left. */
  text: string;
  ai: boolean;
  onReview: () => void;
  onDiscard?: () => void;
  testId: string;
  discardTestId: string;
}): React.ReactElement {
  const { c, locale } = useStudioAccessCopy();
  return (
    <div
      className="flex flex-wrap items-center gap-2 rounded-md bg-warning-subtle px-3 py-2 text-sm text-warning-subtle-foreground"
      data-testid={testId}
      data-ai={ai || undefined}
    >
      <span className="min-w-0 flex-1 basis-60">
        {ai && <Sparkles className="me-1.5 inline h-3.5 w-3.5" aria-hidden="true" />}
        {ai ? c('draft.aiLine') : text}
      </span>
      <Button size="sm" variant="outline" onClick={onReview} data-testid="studio-access-review-draft">
        {t('designer.draftReview.title', locale)}
      </Button>
      {onDiscard && (
        <Button size="sm" variant="outline" onClick={onDiscard} data-testid={discardTestId}>
          {ai ? t('engine.studio.aiDraft.discard', locale) : c('draft.discard')}
        </Button>
      )}
    </div>
  );
}
