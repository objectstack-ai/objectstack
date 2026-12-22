/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * The chat title bar's button set, shared by every host that draws a
 * conversation's title row (objectstack#38454): ☆ (objectstack#37863), ＋, the
 * history toggle, the 「···」 menu (AI usage, Share and filling the window,
 * objectstack#35445) and ×. Moved out of `ChatDock.tsx` unchanged, so the
 * drawer's rail, full window and phone sheet draw exactly what they drew, and
 * the app's `ai:chat` page can draw the same row.
 *
 * Expand and close are the drawer's own (the ruling on objectstack#38454: the
 * page has no drawer): a host leaves them out by not passing
 * {@link ChatTitleBarActionsProps.fill} and {@link ChatTitleBarActionsProps.onClose}.
 *
 * A host that is not the drawer names the address its ☆ stores
 * ({@link ChatTitleBarActionsProps.favoriteHref}), so the favourite reopens
 * there (the app's `ai:chat` page, objectstack#38454); the drawer passes none.
 *
 * This module is in the eager console graph through `ChatDock.tsx`, so ⛔ it
 * never imports `ChatDockConversation` or the chat UI behind it (objectui#13410).
 */
import * as React from 'react';
import {
  cn,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@object-ui/components';
import { BarChart3, History, Maximize2, Minimize2, MoreHorizontal, Plus, Share2, Star, X } from 'lucide-react';
import { formatNumber, useObjectTranslation } from '@object-ui/i18n';
import { useAgents } from '@object-ui/plugin-chatbot/core';
import { aiUsageCopyFor, creditTone, formatCredits, formatGrantDate, hasCreditSplit, toneFor } from './aiUsageReading.js';
import { AiUsageBreakdownDialog } from './AiUsageBreakdownDialog.js';
import { useReportAiServed } from '../hooks/aiServedSignal.js';
import { useAiUsage } from '../hooks/useAiUsage.js';
import { cloudConsoleUrl } from '../console/marketplace/marketplaceApi.js';
import { getUpgradeUrl } from '../runtime-config.js';
import { useFavorites } from '../context/FavoritesProvider.js';
import { conversationFavoriteId, conversationFavoriteItem } from './conversationFavorites.js';
import type { ChatDockConversationActions } from './chatDockTarget.js';

/** The rail's compact buttons, or finger-sized ones on the phone sheet. */
export type ChatTitleBarSize = 'rail' | 'sheet';

export interface ChatTitleBarActionsProps {
  apiBase: string;
  /** What the body reported for its thread; absent with a host's own body or before the body loads. */
  actions: ChatDockConversationActions | undefined;
  size: ChatTitleBarSize;
  /** A host that keeps the history behind a button; absent where the history sits beside the chat. */
  history?: { open: boolean; onToggle: () => void };
  /** Closes the history before a new thread replaces the one in view. */
  onStartNew?: () => void;
  /** Opens the body's share dialog (the dialog stays in the body). */
  onShare: () => void;
  /** Drawer only: the menu's item that fills the window or goes back to the rail. Absent → no such item. */
  fill?: { full: boolean; onToggle: () => void };
  /** Drawer only: the row's last control, ×. Absent → no close button. */
  onClose?: () => void;
  /**
   * A host that is not the drawer: the address the ☆ stores for the thread in
   * view, which the sidebar's favourite row reopens. Absent → the drawer's
   * `/ai…` address, opened in the drawer.
   */
  favoriteHref?: (conversationId: string) => string;
}

/**
 * The title bar's buttons, in order: ☆, ＋, the history toggle, 「···」, ×. Each
 * one is drawn only when its input is there (see the props).
 */
export function ChatTitleBarActions({
  apiBase,
  actions,
  size,
  history,
  onStartNew,
  onShare,
  fill,
  onClose,
  favoriteHref,
}: ChatTitleBarActionsProps) {
  const { t } = useObjectTranslation();
  const closeLabel = t('console.ai.dock.close', { defaultValue: 'Close' });
  return (
    <>
      <DockHeaderButtons
        actions={actions}
        history={history}
        size={size}
        onStartNew={onStartNew}
        favoriteHref={favoriteHref}
      />
      <ChatDockMenu apiBase={apiBase} actions={actions} onShare={onShare} fill={fill} />
      {onClose ? (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-foreground"
          onClick={onClose}
          aria-label={closeLabel}
          title={closeLabel}
          data-testid="chat-dock-collapse"
        >
          <X className="h-4 w-4" />
        </Button>
      ) : null}
    </>
  );
}

interface ChatDockMenuProps {
  apiBase: string;
  /** What the body reported for its thread; absent with a `children` body or before the body loads. */
  actions: ChatDockConversationActions | undefined;
  onShare: () => void;
  /** The rail and the full window offer filling the window (or going back); the phone sheet does not. */
  fill?: { full: boolean; onToggle: () => void };
}

/**
 * objectstack#35445 — the drawer's 「···」 menu: AI usage, Share and filling
 * the window, which used to stand as icons across two header rows. The usage
 * reading is the one {@link AiUsageIndicator} draws (the same hook and the
 * same words); while the pool is running low the trigger carries a marker, so
 * the warning is still seen before a send hits the limit.
 */
function ChatDockMenu({ apiBase, actions, onShare, fill }: ChatDockMenuProps) {
  const { t, language } = useObjectTranslation();
  // Same gate as the indicator: no usage read until the catalog lists an agent.
  const { agents, settled } = useAgents({ apiBase });
  // Studio reads the catalog only here, so its pages learn of a stopped AI too.
  useReportAiServed(agents.length > 0 || settled ? agents.length > 0 : undefined);
  const { usage } = useAiUsage({ apiBase, enabled: agents.length > 0 });
  const pool = usage?.pool;
  const fraction = pool && !pool.unmetered && pool.fraction !== null ? pool.fraction : null;
  // objectstack#41633 — on the credit balance (cloud#5832) the reading speaks
  // credits: the balance, this month's use, the purchased credits left and the
  // next grant; spent is "full" whatever the fraction says.
  const credits = usage?.credits;
  const tone = fraction === null ? undefined : credits ? creditTone(credits, fraction) : toneFor(fraction);
  const status =
    tone === 'full'
      ? t('console.ai.usage.statusFull', { defaultValue: 'Limit reached' })
      : tone === 'low'
        ? t('console.ai.usage.statusLow', { defaultValue: 'Running low' })
        : t('console.ai.usage.statusOk', { defaultValue: 'Plenty left' });
  const ctaUrl = getUpgradeUrl() ?? cloudConsoleUrl();
  const showCta = tone !== undefined && tone !== 'ok' && Boolean(pool && (pool.upgrade || pool.topUp)) && !!ctaUrl;
  // The button's words: the server's own once it words them (a spent balance's
  // `notice.actionLabels`), else ours; the verb follows the flags either way.
  const ctaLabel = credits?.notice?.actionLabels
    ? aiUsageCopyFor(credits.notice.actionLabels, language)
    : pool?.upgrade
      ? t('console.ai.usage.ctaUpgrade', { defaultValue: 'Upgrade to keep going' })
      : t('console.ai.usage.ctaTopUp', { defaultValue: 'Top up credits' });
  const creditNotice = credits?.notice ? aiUsageCopyFor(credits.notice.messages, language) : null;
  const grantDate = credits ? formatGrantDate(credits.nextGrantAt, language) : null;
  // objectstack#41633 step 3 — the month's split (cloud#6014) opens in a panel
  // of its own; no split on the answer, no item.
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const splitCredits = hasCreditSplit(credits) ? credits : null;
  const conversationId = actions?.conversationId;
  if (tone === undefined && !actions && !fill) return null;
  const moreLabel = t('console.ai.dock.more', { defaultValue: 'More actions' });
  const fillLabel = fill?.full
    ? t('console.ai.dock.restore', { defaultValue: 'Restore side panel' })
    : t('console.ai.dock.expand', { defaultValue: 'Expand' });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="relative h-7 w-7 text-muted-foreground hover:text-foreground"
            aria-label={moreLabel}
            title={moreLabel}
            data-testid="chat-dock-more"
          >
            <MoreHorizontal className="h-4 w-4" />
            {tone === 'low' || tone === 'full' ? (
              <span className="absolute right-1 top-1 flex size-2" data-testid="chat-dock-more-usage-alert">
                <span
                  aria-hidden="true"
                  className={cn('size-2 rounded-full ring-2 ring-background', tone === 'full' ? 'bg-destructive' : 'bg-amber-500')}
                />
                <span className="sr-only">
                  {t('console.ai.usage.ariaLabel', { defaultValue: 'AI usage: {{status}}', status })}
                </span>
              </span>
            ) : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60" data-testid="chat-dock-menu">
          {tone !== undefined && fraction !== null ? (
            <>
              <div className="px-2 py-1.5 text-xs" data-testid="chat-dock-usage">
                <div className="font-medium text-foreground/80">
                  {credits
                    ? t('console.ai.usage.creditsTitle', { defaultValue: 'AI credits' })
                    : t('console.ai.usage.title', { defaultValue: 'AI usage' })}
                </div>
                <div
                  className={cn(
                    'tabular-nums',
                    tone === 'full' ? 'text-destructive' : tone === 'low' ? 'text-amber-600 dark:text-amber-500' : 'text-muted-foreground',
                  )}
                  data-testid="chat-dock-usage-status"
                >
                  {status}
                  {' · '}
                  {credits
                    ? t('console.ai.usage.creditsLeft', {
                        balance: formatCredits(credits.balance, language),
                        defaultValue: '{{balance}} credits left',
                      })
                    : t('console.ai.usage.poolUsed', {
                        percent: formatNumber(fraction, { locale: language, style: 'percent', maximumFractionDigits: 0 }),
                        defaultValue: '{{percent}} used',
                      })}
                </div>
                {credits ? (
                  <dl className="mt-1.5 space-y-0.5" data-testid="chat-dock-usage-credits">
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-muted-foreground">
                        {t('console.ai.usage.creditsUsedThisMonth', { defaultValue: 'Used this month' })}
                      </dt>
                      <dd className="tabular-nums text-foreground" data-testid="chat-dock-usage-used-this-month">
                        {formatCredits(credits.usedThisMonth, language)}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-muted-foreground">
                        {t('console.ai.usage.creditsPurchased', { defaultValue: 'Purchased credits left' })}
                      </dt>
                      <dd className="tabular-nums text-foreground" data-testid="chat-dock-usage-purchased">
                        {formatCredits(credits.purchasedRemaining, language)}
                      </dd>
                    </div>
                    {grantDate ? (
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="text-muted-foreground">
                          {t('console.ai.usage.creditsNextGrant', { defaultValue: 'Next monthly grant' })}
                        </dt>
                        <dd className="text-foreground" data-testid="chat-dock-usage-next-grant">
                          {grantDate}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                ) : null}
                {creditNotice ? (
                  <div
                    className="mt-2 rounded-md bg-muted px-2 py-1.5 text-foreground"
                    role="status"
                    data-testid="chat-dock-usage-notice"
                  >
                    {creditNotice}
                  </div>
                ) : null}
              </div>
              {showCta ? (
                <DropdownMenuItem
                  className="text-xs"
                  data-testid="chat-dock-usage-cta"
                  onSelect={() => window.open(ctaUrl, '_blank', 'noopener,noreferrer')}
                >
                  {ctaLabel}
                </DropdownMenuItem>
              ) : null}
              {splitCredits ? (
                <DropdownMenuItem
                  className="text-xs"
                  data-testid="chat-dock-usage-details"
                  onSelect={() => setDetailsOpen(true)}
                >
                  <BarChart3 className="mr-2 h-3.5 w-3.5" />
                  {t('console.ai.usage.detailsOpen', { defaultValue: 'Usage this month' })}
                </DropdownMenuItem>
              ) : null}
              {actions || fill ? <DropdownMenuSeparator /> : null}
            </>
          ) : null}
          {actions ? (
            <DropdownMenuItem
              disabled={!conversationId}
              onSelect={onShare}
              title={conversationId ? t('console.ai.shareTitle') : t('console.ai.shareDisabledTitle')}
              data-testid="chat-dock-share"
            >
              <Share2 className="mr-2 h-3.5 w-3.5" />
              {t('console.ai.share', { defaultValue: 'Share' })}
            </DropdownMenuItem>
          ) : null}
          {fill ? (
            <DropdownMenuItem onSelect={fill.onToggle} data-testid="chat-dock-maximize">
              {fill.full ? <Minimize2 className="mr-2 h-3.5 w-3.5" /> : <Maximize2 className="mr-2 h-3.5 w-3.5" />}
              {fillLabel}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {splitCredits ? (
        <AiUsageBreakdownDialog open={detailsOpen} onOpenChange={setDetailsOpen} credits={splitCredits} />
      ) : null}
    </>
  );
}

interface DockHeaderButtonsProps {
  actions: ChatDockConversationActions | undefined;
  /** The rail and the sheet keep the history behind a button; absent in the full window. */
  history?: { open: boolean; onToggle: () => void };
  /** Finger-sized on the phone sheet. */
  size: ChatTitleBarSize;
  /** Closes the history before a new thread replaces the one in view. */
  onStartNew?: () => void;
  /** The address the ☆ stores, from a host that is not the drawer. */
  favoriteHref?: (conversationId: string) => string;
}

/**
 * objectstack#37863 — the header's ☆: adds the thread in view to the user's
 * favourites, or removes it (pressed while it is one). Drawn once the first
 * send has created the thread. While it is a favourite, the stored label
 * follows the label the header reads.
 */
function DockFavoriteButton({
  actions,
  box,
  icon,
  testId,
  favoriteHref,
}: {
  actions: ChatDockConversationActions;
  box: string;
  icon: string;
  testId: string;
  favoriteHref?: (conversationId: string) => string;
}) {
  const { t } = useObjectTranslation();
  const { isFavorite, toggleFavorite, refreshLabel } = useFavorites();
  const conversationId = actions.conversationId as string;
  const id = conversationFavoriteId(conversationId);
  const starred = isFavorite(id);
  const label = actions.labelPending ? undefined : actions.label;
  const refreshLabelRef = React.useRef(refreshLabel);
  React.useLayoutEffect(() => {
    refreshLabelRef.current = refreshLabel;
  });
  React.useEffect(() => {
    if (starred && label) refreshLabelRef.current(id, label);
  }, [starred, id, label]);
  const name = starred
    ? t('common.removeFromFavorites', { defaultValue: 'Remove from favorites' })
    : t('common.addToFavorites', { defaultValue: 'Add to favorites' });
  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn(box, 'text-muted-foreground hover:text-foreground', starred && 'text-amber-500 hover:text-amber-600')}
      onClick={() =>
        toggleFavorite(
          conversationFavoriteItem({
            conversationId,
            agent: actions.agent as string,
            label: label ?? t('console.ai.newConversation', { defaultValue: 'New conversation' }),
            href: favoriteHref?.(conversationId),
          }),
        )
      }
      aria-pressed={starred}
      aria-label={name}
      title={name}
      data-testid={testId}
    >
      <Star className={cn(icon, starred && 'fill-current')} />
    </Button>
  );
}

/**
 * ui ADR-0057 Amendment A5 — the header's ☆ (objectstack#37863), ＋ and history buttons, as icons:
 * ＋ starts a new conversation on the agent in use, the clock shows the
 * history over the chat (pressed while it does) and goes back to the chat.
 */
function DockHeaderButtons({ actions, history, size, onStartNew, favoriteHref }: DockHeaderButtonsProps) {
  const { t } = useObjectTranslation();
  const box = size === 'sheet' ? 'h-9 w-9' : 'h-7 w-7';
  const icon = size === 'sheet' ? 'h-4 w-4' : 'h-3.5 w-3.5';
  const startNew = actions?.startNew;
  const newLabel = t('console.ai.newConversation', { defaultValue: 'New conversation' });
  const historyLabel = history?.open
    ? t('console.ai.dock.backToChat', { defaultValue: 'Back to chat' })
    : t('console.ai.dock.history', { defaultValue: 'History' });
  return (
    <>
      {actions?.conversationId && actions.agent ? (
        <DockFavoriteButton
          actions={actions}
          box={box}
          icon={icon}
          testId={size === 'sheet' ? 'chat-dock-mobile-favorite' : 'chat-dock-favorite'}
          favoriteHref={favoriteHref}
        />
      ) : null}
      {startNew ? (
        <Button
          variant="ghost"
          size="icon"
          className={cn(box, 'text-muted-foreground hover:text-foreground')}
          onClick={() => {
            onStartNew?.();
            startNew();
          }}
          aria-label={newLabel}
          title={newLabel}
          data-testid={size === 'sheet' ? 'chat-dock-mobile-new' : 'chat-dock-new'}
        >
          <Plus className={icon} />
        </Button>
      ) : null}
      {history ? (
        <Button
          variant="ghost"
          size="icon"
          className={cn(box, 'text-muted-foreground hover:text-foreground', history.open && 'bg-accent text-foreground')}
          onClick={history.onToggle}
          aria-pressed={history.open}
          aria-label={historyLabel}
          title={historyLabel}
          data-testid={size === 'sheet' ? 'chat-dock-mobile-history-toggle' : 'chat-dock-history-toggle'}
        >
          <History className={icon} />
        </Button>
      ) : null}
    </>
  );
}
