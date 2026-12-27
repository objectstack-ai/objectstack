/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * The ChatDock's default body, split out of `ChatDock.tsx` so the dock chrome
 * can load it on first render (objectui#13410). This module statically reaches
 * `ChatPane` and through it the whole `@object-ui/plugin-chatbot` chat UI;
 * ⛔ nothing in the eager console graph may import it statically, or that UI
 * rejoins every first page load. `ChatDock.tsx` reaches it through `lazy()`.
 */

import * as React from 'react';
import { ShareDialog } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import {
  useAgents,
  agentRouteName,
  isAskAgent,
  isBuiltinAgentName,
  resolveAgentParam,
} from '@object-ui/plugin-chatbot/core';
import { ChatPane, type PendingFirstMessage } from '../console/ai/AiChatPage.js';
import { RecordReaderHost } from '../console/ai/RecordReaderDrawer.js';
import { ConversationsSidebar } from '../console/ai/ConversationsSidebar.js';
import { resolvePublicShareBase } from '../console/organizations/resolveHomeUrl.js';
import { useChatConversation, type HydratedUIMessage } from '../hooks/index.js';
import { fetchConversation, type ServerConversation } from '../hooks/useChatConversation.js';
import { useConversationLabel, type ConversationListItem } from '../hooks/useConversationList.js';
import { chatConversationScope, chatProductOfAgent } from '../hooks/chatScope.js';
import { resolveSurfaceAgent } from '../hooks/surfaceAgent.js';
import { isAiStudioEnabled } from '../runtime-config.js';
import type { ChatSurfaceContext } from './chatSurfaceContext.js';
import { surfaceRecord, useConversationFocus } from './chatFocus.js';
import {
  ambientAppPackage,
  sameDockTarget,
  type ChatDockConversationActions,
  type ChatDockHandoff,
  type ChatDockPresentation,
  type ChatDockTarget,
  type ShownConversation,
} from './chatDockTarget.js';
import { ChatDockControlProvider, useChatDockControl, type ChatDockControl } from './chatDockControl.js';

export interface ChatDockConversationProps {
  userId: string | undefined;
  apiBase: string;
  /**
   * `app.defaultAgent` of the active app — forwarded to the ONE resolver
   * (bounded to ask/build there), so the dock honors the same per-app default
   * the FAB always did. Absent → the surface default (`ask`).
   */
  defaultAgent?: string;
  /**
   * objectstack#30043 — the owning package (`_packageId`) of the app the
   * console is showing, sent as the turn's `context.activeApp`. Absent →
   * app-less.
   */
  appPackageId?: string;
  /**
   * objectstack#30043 — the page in view, as `context.surface` (cloud#1610's
   * shape; the layout reads it off the URL, see `consoleChatSurface`).
   * Re-read on every render and so on every send: navigating with the dock
   * open moves the next turn's surface. Absent → no `surface` key.
   */
  surfaceContext?: ChatSurfaceContext;
  /** objectui#8219 — the display label of `surfaceContext.artifact`, for the chip only. */
  surfaceArtifactLabel?: string;
  /**
   * objectstack#34608 — what the drawer shows (see `chatDockTarget.ts`).
   * Absent → the ambient thread described on {@link ChatDockConversation}.
   */
  target?: ChatDockTarget;
  /** Replaces the target in place: a picked history row or a minted fresh thread. */
  onTargetChange?: (target: ChatDockTarget | undefined) => void;
  /**
   * objectstack#35081 — opens a history row started in another app: the host
   * moves the console to the app `packageId` names, then shows `target` there.
   * Absent → every row opens in place through {@link onTargetChange}.
   */
  onOpenInApp?: (packageId: string, target: ChatDockTarget) => void;
  /** Rail (history behind a button), full window (history beside the chat), or phone sheet. */
  presentation?: ChatDockPresentation;
  /** Rail and sheet only: the history list shown over the chat. */
  historyOpen?: boolean;
  onHistoryOpenChange?: (open: boolean) => void;
  /**
   * objectstack#35445 — the drawer's title bar offers Share in its 「···」
   * menu. A host that passes this receives what that item acts on, and the
   * pane's own header row stops drawing it. The share dialog stays here; the
   * host opens it through the two props below, as it opens the history.
   */
  onActionsChange?: (actions: ChatDockConversationActions | undefined) => void;
  shareOpen?: boolean;
  onShareOpenChange?: (open: boolean) => void;
  /**
   * ui ADR-0057 Amendment A5 — told the conversation this body shows, and
   * again whenever it changes, so the host can record it at a close.
   */
  onShownConversationChange?: (shown: ShownConversation) => void;
  /**
   * objectstack#38454 — the host's own conversation key and the `metadata`
   * its create records (the app's `ai:chat` page: `app:PKG:ask` and
   * `{ activePackageId }`, ui ADR-0057 Amendment A4). Absent → the drawer's
   * key, the product alone, and a create with no metadata.
   */
  hostScope?: { key: string; createMetadata?: Readonly<Record<string, unknown>> };
  /**
   * objectstack#38454 — the one agent this body runs (the page's `ask`). A
   * target's agent is then not read, so no bare `/ai/ID` is resolved, and the
   * pane draws no agent switcher. Absent → the target's agent, else the
   * ambient one.
   */
  pinnedAgent?: string;
  /** objectstack#38454 — which history rows the host lists (`ConversationsSidebar.rowFilter`). Absent → every row. */
  historyRowFilter?: (row: ConversationListItem) => boolean;
  /**
   * objectstack#38454 — what a fresh target shows before its first question,
   * in place of the pane: the host's own start (the page's entry copy and
   * question box). `ask` sends the question as the thread's first message,
   * with the files attached to it (objectstack#39239), as the composer's
   * first send does. The pane then keeps the chat's built-in empty state for
   * an empty thread. Absent → the pane with the shared empty conversation.
   */
  renderEmptyState?: (
    ask: (text: string, files?: File[]) => void,
    model: EmptyStateModelChoice,
  ) => React.ReactNode;
  /**
   * objectstack#38454 — the target conversation as the host has already read
   * it, which the thread hydrates from instead of reading it again
   * (`useChatConversation`'s `activeRecord`). Absent → the thread reads it.
   */
  activeRecord?: ServerConversation;
  /**
   * objectstack#38463 — the answer's in-app links open in a new tab, so the
   * conversation stays where it is (the page passes it; ChatPane's
   * `openLinksInNewTab`). Absent → same-tab navigation, the drawer's ui
   * ADR-0057 A3 behaviour.
   */
  openLinksInNewTab?: boolean;
  /**
   * Where a record opened for a cited passage opens (a cited quote, or a
   * record link of an answer that cites passages of that record): in the body
   * reader (`RecordReaderDrawer.tsx`), from this edge, with the conversation
   * kept where it is. Every other record link opens as a page, as before.
   * Absent → records open as pages.
   */
  recordReaderSide?: 'left' | 'right';
  /**
   * The host's held handoff (`ChatDockControl.open`'s second argument, a
   * question asked outside the drawer, e.g. the workbench home's ask box):
   * its prompt, with the files attached to it, is sent once per `seq`, as the
   * first message of the fresh thread it was opened with, once that thread is
   * in view with no conversation yet. It is never sent into a thread that
   * already exists. Absent → nothing is sent for the user.
   */
  handoff?: ChatDockHandoff;
}

/** The body reader around the chat when the host asks for one. */
function MaybeRecordReader({ side, children }: { side?: 'left' | 'right'; children: React.ReactNode }) {
  return side ? <RecordReaderHost side={side}>{children}</RecordReaderHost> : <>{children}</>;
}

/**
 * objectstack#39878 — the thread's scope, on a line above the chat: the same
 * chip the composer draws for the page in view, aligned with the chat column.
 */
function ChatScopeLabel({ text }: { text: string }) {
  return (
    <div className="flex shrink-0 justify-center px-3 pt-2" data-testid="chat-dock-scope">
      <div className="flex w-full min-w-0 md:max-w-5xl">
        <span className="inline-flex min-w-0 max-w-full items-center truncate rounded-full border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground">
          {text}
        </span>
      </div>
    </div>
  );
}

const EMPTY_INITIAL_MESSAGES: HydratedUIMessage[] = [];

/**
 * The drawer's chat body — resolves the agent + its P1 conversation and mounts
 * the shared {@link ChatPane}, with the conversation history beside it (full
 * window) or behind the header's History button (rail, sheet). Renders nothing
 * when the AI catalog is empty (OSS / no seat).
 *
 * With no target the drawer shows its AMBIENT thread, keyed per ADR-0057 on
 * the product alone: the ask thread is the same in every app (A2).
 *
 * objectstack#34608 — a target names the thread instead (a history row, an old
 * `/ai…` link, the agent launcher): its agent, conversation or a fresh start,
 * exactly as named.
 *
 * objectstack#35014 — a target belongs to the app it was opened in; the host
 * withholds it everywhere else, so the drawer's thread follows the app with
 * no prompt.
 *
 * objectstack#38454 — the app's `ai:chat` page mounts this same body in its
 * full-window presentation, with its own key, agent, history rows, start and
 * hydration read (the props from {@link ChatDockConversationProps.hostScope}
 * on). With none of them the body is the drawer's, unchanged.
 */
/**
 * objectstack#39291 — the model the host's start offers for the first
 * question: the pick this body holds for the conversation (so the pane that
 * follows keeps it) and its setter. `selectedModelId` is `undefined` until
 * something is picked, which means the default model.
 */
export interface EmptyStateModelChoice {
  selectedModelId: string | undefined;
  onModelChange: (modelId: string) => void;
}

export function ChatDockConversation({
  userId,
  apiBase,
  defaultAgent,
  appPackageId,
  surfaceContext,
  surfaceArtifactLabel,
  target,
  onTargetChange,
  onOpenInApp,
  presentation = 'rail',
  historyOpen = false,
  onHistoryOpenChange,
  onActionsChange,
  shareOpen: shareOpenProp,
  onShareOpenChange,
  onShownConversationChange,
  hostScope,
  pinnedAgent,
  historyRowFilter,
  renderEmptyState,
  activeRecord,
  openLinksInNewTab,
  recordReaderSide,
  handoff,
}: ChatDockConversationProps) {
  const { t } = useObjectTranslation();
  const { agents, isLoading, error } = useAgents({ apiBase });
  const catalogNames = React.useMemo(() => agents.map((a) => a.name), [agents]);
  const aiStudioEnabled = isAiStudioEnabled();
  const ambientAgent = React.useMemo(
    () => resolveSurfaceAgent('default', { agents, appDefaultAgent: defaultAgent, aiStudioEnabled }),
    [agents, defaultAgent, aiStudioEnabled],
  );

  // ── The target's agent ──────────────────────────────────────────────────
  // A named agent the catalog serves wins. A lone segment that names no agent
  // and no built-in is a legacy bare conversation id (`/ai/ID`), resolved to
  // its own agent below. A built-in the catalog does not serve (`build` with no
  // AI Studio) falls back to the ambient agent rather than reading as an id.
  // objectstack#38454 — a pinned agent stands in for the target's.
  const targetAgent = pinnedAgent ?? target?.agent;
  const namedAgent =
    targetAgent && agents.length > 0 ? resolveAgentParam(targetAgent, catalogNames) : undefined;
  const legacyConversationId =
    !pinnedAgent && targetAgent && agents.length > 0 && !namedAgent && !isBuiltinAgentName(targetAgent) && !target?.conversationId
      ? targetAgent
      : undefined;
  const activeAgent = namedAgent ?? ambientAgent;
  const activeAgentRoute = activeAgent ? agentRouteName(activeAgent) : undefined;

  React.useEffect(() => {
    if (!legacyConversationId) return;
    let cancelled = false;
    void (async () => {
      let convAgent: string | undefined;
      try {
        const conv = await fetchConversation(apiBase, legacyConversationId);
        convAgent = (conv as { agentId?: string } | null)?.agentId ?? undefined;
      } catch {
        /* gone or inaccessible — open it on the ambient agent; the pane settles empty */
      }
      if (cancelled) return;
      const resolved = resolveAgentParam(convAgent ?? '', catalogNames) ?? ambientAgent;
      onTargetChange?.({
        agent: resolved ? agentRouteName(resolved) : undefined,
        conversationId: legacyConversationId,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [legacyConversationId, apiBase, catalogNames, ambientAgent, onTargetChange]);

  const chatApi = activeAgent
    ? `${apiBase}/agents/${encodeURIComponent(activeAgent)}/chat`
    : undefined;
  const product = chatProductOfAgent(activeAgent);
  // objectstack#35081 — the app in view (an authorable one; none at Home or in
  // a built-in app): a new conversation is recorded as started in it, and the
  // history lists its conversations by default.
  const ambientApp = ambientAppPackage(appPackageId);
  // objectstack#39878 — an ask thread outside any app (the workbench home,
  // Home, a built-in app) is bound to no app: it is filed under All in the
  // history, and the drawer says so above the chat. In an app the pane's page
  // chip (`console.ai.discussing`) is the only context shown, as before; a
  // host with its own key (the app's `ai:chat` page) draws its own scope.
  const allAppsScope = !hostScope && ambientApp === undefined && isAskAgent(activeAgent);
  const scope = activeAgent ? (hostScope?.key ?? chatConversationScope({ product })) : undefined;
  const requestedConversationId = legacyConversationId ? undefined : target?.conversationId;
  const forceNew = Boolean(target?.fresh) && !requestedConversationId;
  // The user the conversation resolves for (none until the agent is known).
  const conversationUserId = activeAgent && !legacyConversationId ? userId : undefined;
  const {
    conversationId,
    conversationScope,
    initialMessages,
    ensureConversation,
    createError,
    conversationMetadata,
    createdConversationId,
  } = useChatConversation({
    userId: conversationUserId,
    scope,
    apiBase,
    activeId: requestedConversationId,
    activeRecord,
    forceNew,
    createMetadata: hostScope?.createMetadata,
    createPackageId: ambientApp,
    // The agent the turns run on (the `chatApi` above), not the scope key.
    agentId: activeAgent,
  });
  // #2450 — hand the pane only a scope-matched conversation. Switching agents
  // changes the scope while the dock stays mounted; until the hook
  // re-resolves, `conversationId` is still the previous agent's thread.
  const scopeMatched = conversationScope === scope;
  const paneConversationId = scopeMatched ? conversationId : undefined;
  const paneInitialMessages = scopeMatched ? initialMessages : EMPTY_INITIAL_MESSAGES;

  // ui ADR-0057 Amendment A5 — the host records what this body shows at a close.
  React.useEffect(() => {
    onShownConversationChange?.({ conversationId: paneConversationId, agent: activeAgentRoute });
  }, [onShownConversationChange, paneConversationId, activeAgentRoute]);

  // ── A fresh target names its thread once the first send mints it ────────
  // Snapshot the id visible when the fresh target appears, and never record
  // that id: until the hook re-renders, `conversationId` can still be the
  // previous thread's. Derived state set during render (React re-renders
  // before committing), so no effect of this commit sees a missing snapshot.
  const [staleFresh, setStaleFresh] = React.useState<{ id: string | undefined } | null>(null);
  if (forceNew && staleFresh === null) setStaleFresh({ id: conversationId });
  else if (!forceNew && staleFresh !== null) setStaleFresh(null);
  React.useEffect(() => {
    if (!forceNew || !target || !paneConversationId) return;
    if (!staleFresh || staleFresh.id === paneConversationId) return;
    onTargetChange?.({
      agent: target.agent ?? activeAgentRoute,
      conversationId: paneConversationId,
      packageId: target.packageId,
    });
  }, [forceNew, target, paneConversationId, staleFresh, activeAgentRoute, onTargetChange]);

  const pendingFirstMessageRef = React.useRef<PendingFirstMessage | null>(null);
  // ADR-0028 — the composer's picked model, held here so it outlives the keyed
  // pane's remount when the first send mints the conversation.
  const [selectedModelId, setSelectedModelId] = React.useState<string | undefined>(undefined);
  // objectstack#36999 — the thread's focus (the record it is about), held here
  // for the same reason. It rides on the thread the scope resolved and never
  // re-keys it: a focus does not change which conversation the drawer shows
  // (ADR-0057 as amended for objectui#10926).
  // objectstack#37861 (ADR-0160 D6, seventh amendment) — until the first send
  // the focus is the page's record; a thread opened again restores its own
  // from this tab or from its row's metadata. Another target while unsent is
  // another conversation, so × on the last one does not carry over.
  const pageRecord = React.useMemo(() => surfaceRecord(surfaceContext), [surfaceContext]);
  const focusOrigin = React.useMemo(() => (target ? JSON.stringify(target) : undefined), [target]);
  const conversationFocus = useConversationFocus(
    paneConversationId,
    createError,
    pageRecord,
    scopeMatched ? conversationMetadata : undefined,
    focusOrigin,
    createdConversationId,
  );
  // A first send creates the conversation: the id its create mints takes the
  // focus the conversation had at that send (and no other arriving id does).
  const { markSending: markFocusSending } = conversationFocus;
  const ensureConversationForSend = React.useCallback(() => {
    // With no user there is nothing to create: no mark, so no id that
    // arrives later takes the focus as this send's.
    if (conversationUserId) markFocusSending();
    return ensureConversation();
  }, [conversationUserId, markFocusSending, ensureConversation]);

  // objectstack#38454 — the host's start stands in for the pane until a fresh
  // target's first question; another target starts over. Derived state set
  // during render, as the fresh snapshot above.
  const [asked, setAsked] = React.useState<{ origin: string | undefined } | null>(null);
  if (asked !== null && asked.origin !== focusOrigin) setAsked(null);
  const askFirst = React.useCallback(
    (text: string, files?: File[]) => {
      const content = text.trim();
      const attached = files && files.length > 0 ? files : undefined;
      if (!content && !attached) return;
      pendingFirstMessageRef.current = attached ? { content, files: attached } : { content };
      setAsked({ origin: focusOrigin });
    },
    [focusOrigin],
  );
  const showHostStart = renderEmptyState !== undefined && forceNew && asked === null;

  // The host's handoff: its prompt becomes the first message of the fresh
  // thread it opened, exactly as if the user had typed it into that thread's
  // composer (held in the stash, the conversation created, then replayed —
  // `useDeferredFirstSend`). Taken only once the fresh thread is the one in
  // view with no conversation yet: until the conversation hook re-renders,
  // `paneConversationId` can still be the previous thread's, and the prompt
  // must never land there. Each `seq` is sent at most once.
  const sentHandoffSeqRef = React.useRef<number | undefined>(undefined);
  const [handoffSignal, setHandoffSignal] = React.useState(0);
  React.useEffect(() => {
    if (!handoff || sentHandoffSeqRef.current === handoff.seq) return;
    const content = handoff.state.handoffPrompt?.trim() ?? '';
    // objectstack#39878 — the files attached where the question was asked go
    // with it, into the composer's own send (`ChatPane`'s `doSend`).
    const files = handoff.state.files && handoff.state.files.length > 0 ? handoff.state.files : undefined;
    if (!content && !files) {
      sentHandoffSeqRef.current = handoff.seq;
      return;
    }
    if (!forceNew || !scopeMatched || paneConversationId) return;
    sentHandoffSeqRef.current = handoff.seq;
    // A first message still held (asked again before the conversation was
    // created) is joined, never replaced, as a second composer submit is:
    // the words after its words, the files after its files.
    const held = pendingFirstMessageRef.current;
    if (held && !held.targetAgentRoute) {
      const joinedFiles = [...(held.files ?? []), ...(files ?? [])];
      pendingFirstMessageRef.current = {
        ...held,
        content: held.content && content ? `${held.content}\n\n${content}` : held.content || content,
        ...(joinedFiles.length > 0 ? { files: joinedFiles } : {}),
      };
    } else {
      pendingFirstMessageRef.current = files ? { content, files } : { content };
    }
    // The pane's replay keys on this signal: a ref written here re-runs no
    // effect of its own, and the pane's effects ran before this one.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHandoffSignal((n) => n + 1);
  }, [handoff, forceNew, scopeMatched, paneConversationId]);

  // ── The drawer's own controls over its thread ───────────────────────────
  // The launcher in the pane opens targets through the host. Picking the agent the ambient thread already runs goes
  // back to the ambient thread rather than an unbound copy of it.
  const host = useChatDockControl();
  const drawerControl = React.useMemo<ChatDockControl | null>(() => {
    if (!host) return null;
    return {
      ...host,
      open: (next, nextHandoff) => {
        const agentOnly =
          next?.agent && !next.conversationId && !next.packageId && !next.fresh && !nextHandoff
            ? next.agent
            : undefined;
        const backToAmbient =
          agentOnly !== undefined &&
          ambientAgent !== undefined &&
          resolveAgentParam(agentOnly, catalogNames) === ambientAgent;
        host.open(backToAmbient ? null : next, nextHandoff);
      },
    };
  }, [host, ambientAgent, catalogNames]);

  const startNewConversation = React.useCallback(() => {
    onTargetChange?.({ agent: activeAgentRoute, fresh: true });
    onHistoryOpenChange?.(false);
  }, [onTargetChange, activeAgentRoute, onHistoryOpenChange]);
  // objectstack#35081 — a row started in another app moves the console to
  // that app first (the host's `onOpenInApp`), and the thread opens there; a
  // row with no app, or started in the app in view, opens in place.
  const openConversation = React.useCallback(
    (conversation: { id: string; agentId?: string; packageId?: string }) => {
      const next: ChatDockTarget = {
        agent: conversation.agentId ? agentRouteName(conversation.agentId) : activeAgentRoute,
        conversationId: conversation.id,
      };
      if (conversation.packageId && conversation.packageId !== appPackageId && onOpenInApp) {
        onOpenInApp(conversation.packageId, next);
      } else if (!sameDockTarget(next, target)) {
        onTargetChange?.(next);
      }
      onHistoryOpenChange?.(false);
    },
    [activeAgentRoute, appPackageId, target, onTargetChange, onOpenInApp, onHistoryOpenChange],
  );

  // History freshness: a sent turn moves its row up, and the server titles a
  // new thread after its first answer, so the list is re-read a little later.
  const [refreshKey, setRefreshKey] = React.useState(0);
  const titledRef = React.useRef<Set<string>>(new Set());
  // ui ADR-0057 Amendment A5 — until the server answers with the thread's
  // label, the header reads the user's first message of it, which is what the
  // history row shows for a thread the server has not titled.
  const [sentHint, setSentHint] = React.useState<{ id: string; text: string } | undefined>(undefined);
  const handleSent = React.useCallback(
    (firstUserMessage?: string) => {
      setRefreshKey((k) => k + 1);
      if (!firstUserMessage || !conversationId || titledRef.current.has(conversationId)) return;
      titledRef.current.add(conversationId);
      setSentHint({ id: conversationId, text: firstUserMessage.trim() });
      setTimeout(() => setRefreshKey((k) => k + 1), 2500);
      setTimeout(() => setRefreshKey((k) => k + 1), 6000);
    },
    [conversationId],
  );
  // The header's ＋ through a ref: the action reaches the chrome through an
  // effect, which must not re-run on a callback's identity (ui AGENTS.md #10).
  const startNewRef = React.useRef(startNewConversation);
  React.useLayoutEffect(() => {
    startNewRef.current = startNewConversation;
  });
  const [startNew] = React.useState(() => () => startNewRef.current());
  const labelReading = useConversationLabel({ apiBase, conversationId: paneConversationId, refreshKey });
  const hint = sentHint && sentHint.id === paneConversationId && sentHint.text ? sentHint.text : undefined;
  const headerLabel = labelReading.label ?? hint;
  const labelPending = Boolean(paneConversationId) && !labelReading.settled && !hint;

  // Share: the drawer's 「···」 menu offers it when its host takes it
  // (objectstack#35445), else the pane's header does.
  const [ownShareOpen, setOwnShareOpen] = React.useState(false);
  const shareOpen = shareOpenProp ?? ownShareOpen;
  const setShareOpen = onShareOpenChange ?? setOwnShareOpen;
  const actionsInHost = onActionsChange !== undefined;
  const restApiBase = React.useMemo(
    () => apiBase.replace(/\/v1\/ai$/, '').replace(/\/ai$/, '') || '/api',
    [apiBase],
  );
  const publicShareBase = React.useMemo(() => resolvePublicShareBase(), []);
  const emptyConversation = React.useMemo(
    () => ({
      size: presentation === 'full' ? ('large' as const) : ('compact' as const),
      userId,
      onOpenConversation: openConversation,
    }),
    [presentation, userId, openConversation],
  );
  const inert = !isLoading && agents.length === 0;
  React.useEffect(() => {
    onActionsChange?.(
      inert
        ? undefined
        : {
            conversationId,
            showDebug: false,
            label: paneConversationId ? headerLabel : undefined,
            labelPending,
            startNew,
            agent: activeAgentRoute,
          },
    );
  }, [onActionsChange, inert, conversationId, paneConversationId, headerLabel, labelPending, startNew, activeAgentRoute]);

  // OSS / no AI seat → the whole dock body is inert (the robot is gated too).
  if (inert) return null;

  const history = (
    <ConversationsSidebar
      userId={userId}
      apiBase={apiBase}
      activeAgent={activeAgent}
      refreshKey={refreshKey}
      activeConversationId={paneConversationId}
      onSelectConversation={openConversation}
      onNewConversation={startNewConversation}
      rowFilter={historyRowFilter}
      // objectstack#35081 — the app in view's own conversations first, with an
      // 「All」 switch. A host that lists its own rows (the ai:chat page's
      // filter) keeps exactly those, with no switch.
      appPackageId={historyRowFilter ? undefined : ambientApp}
      className={presentation === 'full' ? 'w-72 shrink-0 border-e' : 'border-e-0'}
    />
  );

  return (
    <ChatDockControlProvider value={drawerControl}>
      <div className="relative flex min-h-0 flex-1" data-testid="chat-dock-body" data-presentation={presentation}>
        {presentation === 'full' ? history : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {allAppsScope ? (
            <ChatScopeLabel text={t('console.ai.scopeAllApps', { defaultValue: 'Scope: all apps' })} />
          ) : null}
          <MaybeRecordReader side={recordReaderSide}>
          {showHostStart
            ? renderEmptyState(askFirst, { selectedModelId, onModelChange: setSelectedModelId })
            : (
          <ChatPane
            key={`${chatApi ?? 'local'}:${paneConversationId ?? 'pending'}`}
            agents={agents}
            agentsLoading={isLoading}
            agentsError={error}
            activeAgent={activeAgent}
            chatApi={chatApi}
            apiBase={apiBase}
            conversationId={paneConversationId}
            requestedConversationId={requestedConversationId}
            // objectstack#30043 — the app the dock sits in is the selected app,
            // whichever agent runs.
            activeAppPackageId={appPackageId}
            surfaceContext={surfaceContext}
            surfaceArtifactLabel={surfaceArtifactLabel}
            conversationFocus={conversationFocus}
            initialMessages={paneInitialMessages}
            pendingFirstMessageRef={pendingFirstMessageRef}
            pendingSignal={handoffSignal}
            ensureConversation={ensureConversationForSend}
            conversationCreateError={createError}
            selectedModelId={selectedModelId}
            onSelectedModelChange={setSelectedModelId}
            onSent={handleSent}
            onShare={() => setShareOpen(true)}
            actionsInHost={actionsInHost}
            // objectstack#38454 — a pinned agent offers no switcher.
            hideHeader={pinnedAgent !== undefined}
            // objectstack#37862 — the shared empty conversation: large where
            // the drawer fills the window, compact in the rail and the sheet;
            // a recent conversation opens here, as a history row does. A host
            // with its own start keeps the chat's built-in empty state.
            emptyConversation={renderEmptyState ? undefined : emptyConversation}
            openLinksInNewTab={openLinksInNewTab}
          />
          )}
          </MaybeRecordReader>
        </div>
        {/* Rail and sheet: the history covers the chat while open; the pane
            stays mounted under it, so a streaming answer is never cut. */}
        {presentation !== 'full' && historyOpen ? (
          <div className="absolute inset-0 z-10 flex flex-col bg-background" data-testid="chat-dock-history">
            {history}
          </div>
        ) : null}
      </div>
      {conversationId ? (
        <ShareDialog
          open={shareOpen}
          onOpenChange={setShareOpen}
          objectName="ai_conversations"
          recordId={conversationId}
          recordLabel={t('shareDialog.thisConversation', { defaultValue: 'this conversation' })}
          apiBase={restApiBase}
          publicBaseUrl={publicShareBase}
        />
      ) : null}
    </ChatDockControlProvider>
  );
}
