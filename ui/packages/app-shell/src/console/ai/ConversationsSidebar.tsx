// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Sidebar listing the signed-in user's AI conversations. Two hosts:
 *  - a routed page: the active row is `useParams<{ conversationId }>()`, a row
 *    navigates to `/ai/:agent/:id` and "New chat" to `/ai/:agent?new=1`;
 *  - the console's chat drawer (objectstack#34608), which has no route: it
 *    passes {@link ConversationsSidebarProps.onSelectConversation} and its
 *    siblings, and the list calls them instead of navigating.
 *
 * objectstack#38454 — a host may also narrow the list to the rows it owns
 * ({@link ConversationsSidebarProps.rowFilter}): the app's `ai:chat` page lists
 * only the conversations it started for its app.
 *
 * objectstack#35081 — the drawer lists the conversations started in the app in
 * view by default ({@link ConversationsSidebarProps.appPackageId}), with an
 * 「All」 switch beside it; with no app in view the list holds them all.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Plus, Trash2, Pencil, MessageSquare, Search, Check, X } from 'lucide-react';
import {
  formatDate,
  formatDateTimeStamp,
  fromDisplayWallClock,
  getDisplayTimeZone,
  subscribeDisplayTimeZone,
  toDisplayWallClock,
} from '@object-ui/core';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import {
  Button,
  Input,
  ScrollArea,
  Empty,
  EmptyTitle,
  EmptyDescription,
  cn,
} from '@object-ui/components';
import { agentAliasGroup, agentRouteName } from '@object-ui/plugin-chatbot/core';
import { useConversationList, type ConversationListItem } from '../../hooks/useConversationList.js';

export interface ConversationsSidebarProps {
  userId: string | undefined;
  apiBase: string;
  /**
   * Backend name of the surface's active agent. When set, the list is scoped to
   * this agent's conversations (each `/ai/:agent` surface shows its own history)
   * and New/delete navigation stays on the surface. Alias-aware, so legacy and
   * new ids match. Omit for an unscoped, all-agents list.
   */
  activeAgent?: string;
  className?: string;
  refreshKey?: number | string;
  titleHints?: Record<string, string>;
  onNavigate?: () => void;
  /**
   * objectstack#34608 — the drawer host. When set, a row calls this instead of
   * navigating, the active row is {@link activeConversationId}, and "New chat"
   * and deleting the open conversation call {@link onNewConversation}.
   */
  onSelectConversation?: (conversation: { id: string; agentId?: string; packageId?: string }) => void;
  /** The drawer host's "New chat" (also after deleting the open conversation). */
  onNewConversation?: () => void;
  /** The drawer host's open conversation; read only with {@link onSelectConversation}. */
  activeConversationId?: string;
  /**
   * objectstack#38454 — the rows this host lists: a row the predicate refuses
   * is never shown, the open conversation included, and its missing preview is
   * never read from its detail route. Applied before the agent scoping above
   * and the search box, so the empty state reads "no chats" when no row
   * qualifies. The predicate is the host's own rule over the row as the list
   * route returns it (its `metadata` included), e.g. the `ai:chat` page's
   * `conversationBelongsToAskPage` (ui ADR-0057 Amendment A4). Absent → every
   * row, scoped by agent alone.
   */
  rowFilter?: (conversation: ConversationListItem) => boolean;
  /**
   * objectstack#35081 — the package of the app in view. Set, the list shows the
   * conversations started in that app (the list route's `packageId` filter) and
   * offers an 「All」 switch to every conversation; it returns to the app's own
   * list whenever the app changes. Absent (no app in view), the list shows
   * every conversation and draws no switch.
   */
  appPackageId?: string;
}

function formatTimestamp(
  iso: string | undefined,
  t: ReturnType<typeof useObjectTranslation>['t'],
  locale: string,
): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = Date.now();
  const diff = now - d.getTime();
  const min = 60 * 1000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < min) return t('console.ai.justNow');
  if (diff < hour) return t('console.ai.minutesAgo', { count: Math.floor(diff / min) });
  if (diff < day) return t('console.ai.hoursAgo', { count: Math.floor(diff / hour) });
  if (diff < 7 * day) return t('console.ai.daysAgo', { count: Math.floor(diff / day) });
  // The 7-days-and-older tail is a date, in the DISPLAY locale the row threads
  // — a bare `toLocaleDateString()` fell out of the translated buckets above
  // straight into the MACHINE's locale (objectui#9909; objectui#3441's shape).
  return formatDate(d, undefined, { locale, alwaysShowYear: true });
}

/**
 * Full, locale-aware date+time for the row's `title` tooltip. The visible
 * label is relative ("2 minutes ago") which is scannable but vague — hovering
 * reveals the exact moment, matching ChatGPT/Claude. Returns '' for a missing
 * or invalid timestamp so no empty tooltip appears.
 */
function absoluteTimestamp(iso: string | undefined, locale: string): string {
  if (!iso) return '';
  return Number.isNaN(Date.parse(iso)) ? '' : formatDateTimeStamp(iso, { locale });
}

export type ConversationGroupKey = 'today' | 'yesterday' | 'previous7Days' | 'previous30Days' | 'older';

export interface ConversationGroup {
  key: ConversationGroupKey;
  items: ConversationListItem[];
}

const GROUP_ORDER: ConversationGroupKey[] = ['today', 'yesterday', 'previous7Days', 'previous30Days', 'older'];

/** English fallbacks for the section headers (overridable via i18n). */
export const CONVERSATION_GROUP_LABELS: Record<ConversationGroupKey, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  previous7Days: 'Previous 7 days',
  previous30Days: 'Previous 30 days',
  older: 'Older',
};

/**
 * Bucket conversations into recency sections (ChatGPT/Claude-style), newest
 * first within each. Boundaries are calendar-day based off midnight in the
 * display zone, the one the rows' own dates are written in, so
 * "Today"/"Yesterday" track the actual day rather than a rolling 24h.
 * Exported for tests; `nowMs` defaults to the current time (kept out of the
 * component's render path). Empty sections are omitted.
 */
export function groupConversationsByDate(
  conversations: ConversationListItem[],
  nowMs: number = Date.now(),
): ConversationGroup[] {
  const DAY = 24 * 60 * 60 * 1000;
  const wallClock = toDisplayWallClock(new Date(nowMs));
  const todayMs = fromDisplayWallClock(wallClock - (((wallClock % DAY) + DAY) % DAY)).getTime();
  const stamp = (c: ConversationListItem): number => {
    const v = new Date(c.updatedAt ?? c.createdAt ?? 0).getTime();
    return Number.isNaN(v) ? 0 : v;
  };
  const buckets: Record<ConversationGroupKey, ConversationListItem[]> = {
    today: [],
    yesterday: [],
    previous7Days: [],
    previous30Days: [],
    older: [],
  };
  for (const c of [...conversations].sort((a, b) => stamp(b) - stamp(a))) {
    const v = stamp(c);
    if (v >= todayMs) buckets.today.push(c);
    else if (v >= todayMs - DAY) buckets.yesterday.push(c);
    else if (v >= todayMs - 7 * DAY) buckets.previous7Days.push(c);
    else if (v >= todayMs - 30 * DAY) buckets.previous30Days.push(c);
    else buckets.older.push(c);
  }
  return GROUP_ORDER.filter((k) => buckets[k].length > 0).map((key) => ({ key, items: buckets[key] }));
}

export function ConversationsSidebar({
  userId,
  apiBase,
  activeAgent,
  className,
  refreshKey,
  titleHints,
  onNavigate,
  onSelectConversation,
  onNewConversation,
  activeConversationId,
  rowFilter,
  appPackageId,
}: ConversationsSidebarProps) {
  const { t } = useObjectTranslation();
  // `groupConversationsByDate` reads the display zone, and the list may be on
  // screen before the workspace's has arrived (objectstack#43356).
  useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, getDisplayTimeZone);
  const navigate = useNavigate();
  const { conversationId: routeActiveId } = useParams<{ conversationId?: string }>();
  const hosted = onSelectConversation !== undefined;
  const activeId = hosted ? activeConversationId : routeActiveId;
  // objectstack#35081 — 「All」 is chosen per app: another app starts on its
  // own list. Derived state set during render, keyed by the app.
  const [allFor, setAllFor] = useState<string | undefined>(undefined);
  if (allFor !== undefined && allFor !== appPackageId) setAllFor(undefined);
  const showAll = appPackageId === undefined || allFor === appPackageId;
  const listApp = showAll ? undefined : appPackageId;
  const { conversations, isLoading, error, remove, rename } = useConversationList({
    userId,
    apiBase,
    refreshKey,
    packageId: listApp,
    // Only the rows this host lists read their missing previews.
    selectBackfillRows: rowFilter ? (rows) => rows.filter(rowFilter) : undefined,
  });

  const [filter, setFilter] = useState('');
  const [renamingId, setRenamingId] = useState<string | undefined>(undefined);

  // Friendly route segment for New/delete navigation (stays on this surface).
  const agentRoute = activeAgent ? agentRouteName(activeAgent) : undefined;
  // Names equivalent to the active agent, for scoping the list (alias-aware).
  const agentGroup = useMemo(
    () => (activeAgent ? new Set(agentAliasGroup(activeAgent)) : undefined),
    [activeAgent],
  );

  const decoratedConversations = useMemo(() => {
    return conversations.map((conversation) => {
      const hint = titleHints?.[conversation.id]?.trim();
      if (!hint || conversation.title?.trim() || conversation.preview?.trim()) {
        return conversation;
      }
      return { ...conversation, preview: hint };
    });
  }, [conversations, titleHints]);

  // The host's own rows first (objectstack#38454): strict, no row is exempt.
  // Not memoised on the predicate: its identity is the host's, and a host's
  // memoised callback is no promise (ui AGENTS.md #10). Absent, the list is
  // the memoised one above, so the unfiltered path is as it was.
  const hostRows = rowFilter ? decoratedConversations.filter((c) => rowFilter(c)) : decoratedConversations;

  // Scope to this surface's agent. Lenient: a conversation with no agent yet
  // (freshly created, pre-first-message) and the currently-open one are always
  // kept so nothing the user is looking at can vanish from the list.
  const scoped = useMemo(() => {
    if (!agentGroup) return hostRows;
    return hostRows.filter(
      (c) => !c.agentId || agentGroup.has(c.agentId) || c.id === activeId,
    );
  }, [hostRows, agentGroup, activeId]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return scoped;
    return scoped.filter((c) => {
      const hay = `${c.title ?? ''} ${c.preview ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [scoped, filter]);

  // Navigate to a conversation on its OWN agent surface (so a lenient
  // cross-agent row still opens correctly); fall back to this surface.
  const conversationHref = useCallback(
    (c: ConversationListItem) => {
      const seg = c.agentId ? agentRouteName(c.agentId) : agentRoute;
      return seg ? `/ai/${seg}/${c.id}` : `/ai/${c.id}`;
    },
    [agentRoute],
  );

  const handleNew = useCallback(() => {
    // `?new=1` is the explicit new-conversation intent — a bare surface visit
    // resumes the last cached conversation (by design), so without the flag
    // this button silently landed back on the current chat. Stays on the
    // active agent's surface.
    if (hosted) onNewConversation?.();
    else navigate(agentRoute ? `/ai/${agentRoute}?new=1` : '/ai?new=1');
    onNavigate?.();
  }, [hosted, onNewConversation, navigate, agentRoute, onNavigate]);

  const handleDelete = useCallback(
    async (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      await remove(id);
      if (id === activeId) {
        if (hosted) onNewConversation?.();
        else navigate(agentRoute ? `/ai/${agentRoute}` : '/ai', { replace: true });
        onNavigate?.();
      }
    },
    [remove, activeId, hosted, onNewConversation, navigate, agentRoute, onNavigate],
  );

  const handleRenameSubmit = useCallback(
    async (id: string, title: string) => {
      setRenamingId(undefined);
      try {
        await rename(id, title);
      } catch {
        // optimistic update already rolled back via refetch in the hook
      }
    },
    [rename],
  );

  return (
    <aside
      className={cn('flex h-full min-h-0 flex-col bg-muted/30', className)}
      data-testid="ai-conversations-sidebar"
    >
      <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium">{t('console.ai.chats')}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={handleNew}
            data-testid="ai-new-chat"
          >
            <Plus className="h-3.5 w-3.5" />
            {t('console.ai.newChat')}
          </Button>
        </div>
        {appPackageId !== undefined ? (
          <div
            role="group"
            aria-label={t('console.ai.historyScope.label')}
            className="grid grid-cols-2 gap-0.5 rounded-md bg-muted p-0.5"
            data-testid="ai-conversations-scope"
          >
            {([
              { all: false, label: t('console.ai.historyScope.app') },
              { all: true, label: t('console.ai.historyScope.all') },
            ] as const).map((option) => (
              <button
                key={option.all ? 'all' : 'app'}
                type="button"
                aria-pressed={showAll === option.all}
                onClick={() => setAllFor(option.all ? appPackageId : undefined)}
                className={cn(
                  'rounded px-2 py-0.5 text-xs transition-colors',
                  showAll === option.all
                    ? 'bg-background font-medium text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
                data-testid={option.all ? 'ai-conversations-scope-all' : 'ai-conversations-scope-app'}
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : null}
        <div className="relative">
          <Search className="pointer-events-none absolute start-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('console.ai.searchChats')}
            className="h-7 ps-7 text-xs"
            data-testid="ai-conversations-search"
          />
        </div>
      </div>
      <ScrollArea className="flex-1 min-h-0">
        {isLoading && conversations.length === 0 ? (
          <div className="px-3 py-4 text-xs text-muted-foreground">{t('common.loading')}</div>
        ) : error ? (
          <div className="px-3 py-4 text-xs text-destructive">
            {error.message}
          </div>
        ) : scoped.length === 0 ? (
          <Empty className="px-3 py-8">
            <MessageSquare className="h-8 w-8 text-muted-foreground" />
            <EmptyTitle>{t(listApp ? 'console.ai.noChatsInApp' : 'console.ai.noChatsYet')}</EmptyTitle>
            <EmptyDescription>
              {t(listApp ? 'console.ai.noChatsInAppDescription' : 'console.ai.noChatsDescription')}
            </EmptyDescription>
          </Empty>
        ) : visible.length === 0 ? (
          <div className="px-3 py-4 text-xs text-muted-foreground">{t('console.ai.noMatchingChats')}</div>
        ) : (
          <div className="flex flex-col py-1">
            {groupConversationsByDate(visible).map((group) => (
              <section key={group.key} data-testid={`ai-conversation-group-${group.key}`}>
                <h3 className="px-3 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {t(`console.ai.group.${group.key}`, { defaultValue: CONVERSATION_GROUP_LABELS[group.key] })}
                </h3>
                <ul className="flex flex-col">
                  {group.items.map((c) => (
                    <ConversationRow
                      key={c.id}
                      conversation={c}
                      query={filter.trim()}
                      active={c.id === activeId}
                      renaming={c.id === renamingId}
                      onSelect={() => {
                        if (onSelectConversation) {
                          onSelectConversation({
                            id: c.id,
                            agentId: c.agentId,
                            ...(c.packageId ? { packageId: c.packageId } : {}),
                          });
                        }
                        else navigate(conversationHref(c));
                        onNavigate?.();
                      }}
                      onDelete={(e) => handleDelete(e, c.id)}
                      onStartRename={() => setRenamingId(c.id)}
                      onCancelRename={() => setRenamingId(undefined)}
                      onSubmitRename={(title) => handleRenameSubmit(c.id, title)}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </ScrollArea>
    </aside>
  );
}

interface RowProps {
  conversation: ConversationListItem;
  /** Active search query — matched substrings are highlighted in title/preview. */
  query?: string;
  active: boolean;
  renaming: boolean;
  onSelect: () => void;
  onDelete: (e: React.MouseEvent) => void;
  onStartRename: () => void;
  onCancelRename: () => void;
  onSubmitRename: (title: string) => void;
}

/**
 * Wrap each case-insensitive occurrence of `query` inside `text` in a styled
 * <mark>, so a conversation-list search makes clear WHICH term matched a row.
 * Returns the text untouched when there is no active query (the common case),
 * so non-searching renders pay nothing.
 */
function highlightQuery(text: string | undefined | null, query: string | undefined): ReactNode {
  if (!text) return text ?? null;
  const needle = query?.trim().toLowerCase();
  if (!needle) return text;
  const haystack = text.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let key = 0;
  for (;;) {
    const idx = haystack.indexOf(needle, cursor);
    if (idx === -1) {
      parts.push(text.slice(cursor));
      break;
    }
    if (idx > cursor) parts.push(text.slice(cursor, idx));
    parts.push(
      <mark key={key++} className="rounded-[2px] bg-primary/20 px-0.5 text-foreground">
        {text.slice(idx, idx + needle.length)}
      </mark>,
    );
    cursor = idx + needle.length;
  }
  return parts;
}

function ConversationRow({
  conversation,
  query,
  active,
  renaming,
  onSelect,
  onDelete,
  onStartRename,
  onCancelRename,
  onSubmitRename,
}: RowProps) {
  const { t } = useObjectTranslation();
  // Dates and numbers on this surface read the display locale; a bare
  // `toLocale*()` call used the MACHINE's locale (objectui#9909).
  const displayLocale = useDisplayLocale();
  const title = conversation.title?.trim() || conversation.preview?.trim() || t('console.ai.newConversation');
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renaming) {
      setDraft(conversation.title?.trim() || conversation.preview?.trim() || '');
      // Focus the input on next paint so the click that opened it doesn't blur immediately.
      setTimeout(() => inputRef.current?.select(), 0);
    }
  }, [renaming, conversation.title, conversation.preview]);

  if (renaming) {
    return (
      <li>
        <div
          className={cn(
            'flex w-full items-center gap-1 border-s-2 px-3 py-2',
            active ? 'border-primary bg-accent' : 'border-transparent',
          )}
          data-testid={`ai-conversation-rename-row-${conversation.id}`}
        >
          <Input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onSubmitRename(draft);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onCancelRename();
              }
            }}
            className="h-7 flex-1 text-sm"
            data-testid={`ai-conversation-rename-input-${conversation.id}`}
            aria-label={t('console.ai.renameConversation')}
          />
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            onClick={() => onSubmitRename(draft)}
            data-testid={`ai-conversation-rename-confirm-${conversation.id}`}
            aria-label={t('console.ai.saveRename')}
          >
            <Check className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            onClick={onCancelRename}
            aria-label={t('console.ai.cancelRename')}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </li>
    );
  }

  return (
    <li>
      <div
        className={cn(
          'group flex w-full items-start gap-2 border-s-2 border-transparent px-3 py-2 text-sm transition-colors hover:bg-accent/50',
          active && 'border-primary bg-accent',
        )}
        data-testid={`ai-conversation-row-${conversation.id}`}
      >
        <button
          type="button"
          onClick={onSelect}
          className="min-w-0 flex-1 text-start"
          data-testid={`ai-conversation-select-${conversation.id}`}
        >
          <span className="line-clamp-1 font-medium">{highlightQuery(title, query)}</span>
          {/* objectstack#39292 — a row is its title and its time, as AI chat
              lists are. The last message sent (a paste, an attachment note)
              under a title that names the first question only crowds the
              list; it still stands in for a missing title and is searched. */}
          <span
            className="mt-0.5 block text-xs text-muted-foreground"
            title={absoluteTimestamp(conversation.updatedAt ?? conversation.createdAt, displayLocale)}
          >
            {formatTimestamp(conversation.updatedAt ?? conversation.createdAt, t, displayLocale)}
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0 hover:text-primary"
            onClick={onStartRename}
            data-testid={`ai-conversation-rename-${conversation.id}`}
            aria-label={t('console.ai.renameConversation')}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0 hover:text-destructive"
            onClick={onDelete}
            data-testid={`ai-conversation-delete-${conversation.id}`}
            aria-label={t('console.ai.deleteConversation')}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </li>
  );
}
