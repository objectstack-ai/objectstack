// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AppAskPage — an app's AI inquiry page, the built-in component an app places
 * on its menu as a `type: 'component'` entry with `componentRef: 'ai:chat'`
 * (ui ADR-0057 Amendment A4).
 *
 * Home state first: the entry's welcome title and subtitle, a large question
 * box with its placeholder, and up to four suggested questions, all from the
 * entry's `params` (`AiChatNavParamsSchema`), never from the URL; a key the
 * entry omits falls back to the platform's neutral copy. The first question
 * turns the same page into the conversation: the shared `ChatPane`, pinned to
 * the platform `ask` agent (a maker gets `ask` here too), bound to this app's
 * package (`context.activeApp`) under the key `app:PKG:ask`. The create
 * records `metadata.activePackageId`, and the page's address carries
 * `?c=ID` from then on, so a reload restores it. A `?c=` naming a
 * conversation that is not the caller's, or not this app's, opens the home
 * state: no error, and nothing of it is shown. Only a definite answer does: a
 * check that fails (the network, a 5xx) keeps `?c=` and offers a retry.
 *
 * An app with no package (`_packageId`) has nowhere to keep the page's
 * conversations, so the page says so instead of drawing a question box that
 * cannot start one.
 *
 * Below the question box the home state lists this app's recent
 * conversations: of the caller's newest list page, those this page created
 * for this package (`metadata.activePackageId`), the newest few
 * (`recentAskPageConversations`). A drawer thread is never one of them. Opening one
 * writes its `?c=`, so it is restored the way a reload restores it.
 *
 * The home state is the shared empty conversation (`EmptyConversation`,
 * objectstack#37862), large, with this page's own question box in its
 * composer slot: the drawer draws the same layout. Its heading is the entry's
 * declared title, else the time-of-day greeting; the entry's suggestions send.
 *
 * objectstack#38454 — the page is the drawer's conversation body in its
 * full-window presentation (`ChatDockConversation`): the history beside the
 * chat, listing only this app's page conversations (the same rule as `?c=`,
 * `conversationBelongsToAskPage`), and the drawer's title-bar set in the page
 * header (`ChatTitleBarActions`: ☆, ＋, the history button, 「···」 with usage
 * and Share), less expand and ×, which are the drawer's. Its ☆ stores the
 * page's own `?c=` address, so the sidebar's favourite reopens the
 * conversation here, never in the drawer. The home state above
 * is the body's start for a fresh question; the `?c=` verdicts stay the
 * page's. On a phone the history covers the chat while open, as in the
 * drawer's sheet.
 *
 * The page is the one ask conversation on its screen: while it is the active
 * route the console's drawer stays closed and its triggers are hidden or inert
 * (`useConsoleChatDock`'s `askPageActive`). A build hand-off from here still
 * opens the drawer.
 *
 * Registered lazily (`services/builtinComponents.tsx`): this module statically
 * reaches the chat UI, so ⛔ nothing in the eager console graph may import it.
 */

import * as React from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowUp, Paperclip, Sparkles } from 'lucide-react';
import { useAuth } from '@object-ui/auth';
import { useSpecUiRenderSchemasWhen } from '@object-ui/react';
import { Badge, Button, Empty, EmptyDescription, EmptyTitle } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { resolveNavItemLabel } from '@object-ui/layout';
import type { NavigationItem } from '@object-ui/types';
import { resolveAgentParam, useAgents } from '@object-ui/plugin-chatbot/core';
import {
  AIElements,
  AttachmentRefusedNotice,
  CHAT_COMPOSER_ACCEPTED_FILE_TYPES,
  CHAT_COMPOSER_MAX_FILE_SIZE,
  ModelPicker,
  useAiModels,
  promptMessageFiles,
  useAttachmentRefusalNotice,
} from '@object-ui/plugin-chatbot';
import type { ChatbotModelOption } from '@object-ui/plugin-chatbot';
import { AiUnavailable } from './AiUnavailable.js';
import { resolveApiBase } from './resolveApiBase.js';
import {
  ASK_CONVERSATION_PARAM,
  ASK_RECENT_FETCH_LIMIT,
  askPageConversationScope,
  askPageCreateMetadata,
  conversationBelongsToAskPage,
  aiChatEntryDeclaresCopy,
  findAiChatNavEntry,
  readAiChatPageCopy,
  recentAskPageConversations,
} from './appAskPageModel.js';
import { fetchConversation, type ServerConversation } from '../../hooks/useChatConversation.js';
import { useAiSurfaceEnabled } from '../../hooks/useAiSurface.js';
import { useConversationList, type ConversationListItem } from '../../hooks/useConversationList.js';
import { EmptyConversation, EmptyConversationGreeting, RecentConversationList } from './EmptyConversation.js';
import { appHomeSuggestions } from './emptyConversationModel.js';
import { useHomePath } from '../../hooks/useHomePath.js';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { useNavigationContext } from '../../context/NavigationContext.js';
import { matchAppBySegment } from '../../utils/appRoute.js';
import { PageHeader } from '../../layout/PageHeader.js';
import { ChatDockConversation } from '../../layout/ChatDockConversation.js';
import { ChatTitleBarActions } from '../../layout/ChatTitleBarActions.js';
import type { ChatDockConversationActions, ChatDockPresentation, ChatDockTarget } from '../../layout/chatDockTarget.js';
import { usePhoneViewport } from '../../hooks/usePhoneViewport.js';

/**
 * What the page knows about the conversation its address names. `failed`: the
 * check could not be answered (not a 403 or 404), so it is neither. `record`:
 * the check's read of an `ours` conversation, which the thread hydrates from,
 * so opening it reads its history once.
 */
type RequestedVerdict = {
  id: string;
  verdict: 'checking' | 'ours' | 'foreign' | 'failed';
  record?: ServerConversation;
};

export function AppAskPage() {
  const { t, language } = useObjectTranslation();
  const navigate = useNavigate();
  const homePath = useHomePath();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const userId = user?.id;

  // ── The app, its `ai:chat` entry and the entry's copy ───────────────────
  const metadata = useMetadata();
  const { currentAppName } = useNavigationContext();
  const routeParams = useParams();
  const app = matchAppBySegment(
    (metadata.apps ?? []) as Array<Record<string, unknown>>,
    currentAppName || routeParams.appName,
  );
  const packageId = typeof app?._packageId === 'string' ? app._packageId : undefined;
  const entry = React.useMemo(() => findAiChatNavEntry(app), [app]);
  // The schema the entry's copy is judged by, loaded on demand (#40029):
  // suspends only when the entry declares copy.
  const copySchemas = useSpecUiRenderSchemasWhen(aiChatEntryDeclaresCopy(entry));
  const copy = React.useMemo(() => readAiChatPageCopy(entry, copySchemas), [entry, copySchemas]);
  const pageLabel = entry ? resolveNavItemLabel(entry as unknown as NavigationItem, t, undefined, language) : '';
  // The page header's name when the entry has no label: the declared title,
  // else the neutral one. The home state's heading greets instead (below).
  const title = copy.title ?? t('console.ai.empty.ask.title', { defaultValue: 'Ask your data' });
  const subtitle = copy.subtitle ?? t('console.ai.empty.ask.description', {
      defaultValue:
        'Ask questions about your records — counts, lists, and summaries across the data you can access.',
    });
  const placeholder = copy.placeholder ?? t('console.ai.askAnything', { defaultValue: 'Ask anything…' });

  // ── The agent: always the platform `ask` ────────────────────────────────
  const apiBase = React.useMemo(() => resolveApiBase(), []);
  const surface = useAiSurfaceEnabled();
  const { agents, isLoading: agentsLoading, error: agentsError, refetch: refetchAgents } = useAgents({ apiBase });
  // objectstack#39291 — the models the first question can go to, asked for as
  // the conversation composer asks (only once the catalog names an agent), and
  // only where the page offers a question box: an app with no package has none.
  const { models: aiModels, defaultModelId } = useAiModels({
    apiBase,
    enabled: agents.length > 0 && packageId !== undefined,
  });
  const catalogNames = React.useMemo(() => agents.map((a) => a.name), [agents]);
  const askAgent = agents.length > 0 ? resolveAgentParam('ask', catalogNames) : undefined;
  const unavailable = !surface.isLoading && !surface.enabled && !agentsLoading;

  // ── The conversation the address names (`?c=`) ──────────────────────────
  const requestedId = searchParams.get(ASK_CONVERSATION_PARAM)?.trim() || undefined;
  // Ids the page's body named (its first send minted it, or the page's own
  // rule listed it in the history): this app's by construction, so the
  // address the page writes for them is never re-checked.
  const ownIdsRef = React.useRef<Set<string>>(new Set());
  const [requested, setRequested] = React.useState<RequestedVerdict | undefined>(undefined);
  if (requestedId && requested?.id !== requestedId) {
    setRequested({ id: requestedId, verdict: ownIdsRef.current.has(requestedId) ? 'ours' : 'checking' });
  } else if (!requestedId && requested) {
    setRequested(undefined);
  }
  const checking = requested?.verdict === 'checking' ? requested.id : undefined;
  React.useEffect(() => {
    if (!checking) return;
    let cancelled = false;
    void (async () => {
      let next: RequestedVerdict = { id: checking, verdict: 'foreign' };
      if (packageId) {
        try {
          // `null` is the server's definite "gone, or not the caller's" (404, 403).
          const conversation = await fetchConversation(apiBase, checking);
          if (conversation && conversationBelongsToAskPage(conversation, packageId)) {
            next = { id: checking, verdict: 'ours', record: conversation };
          }
        } catch {
          next = { id: checking, verdict: 'failed' };
        }
      }
      if (cancelled) return;
      setRequested((prev) => (prev?.id === checking ? next : prev));
    })();
    return () => {
      cancelled = true;
    };
  }, [checking, apiBase, packageId]);
  // A foreign `?c=` leaves the address: the page opens its home state.
  const foreign = requested?.verdict === 'foreign' ? requested.id : undefined;
  React.useEffect(() => {
    if (!foreign) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (next.get(ASK_CONVERSATION_PARAM) === foreign) next.delete(ASK_CONVERSATION_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [foreign, setSearchParams]);
  const activeId = requested?.verdict === 'ours' ? requested.id : undefined;
  const restoreFailed = requested?.verdict === 'failed';
  const retryRestore = React.useCallback(() => {
    setRequested((prev) => (prev?.verdict === 'failed' ? { id: prev.id, verdict: 'checking' } : prev));
  }, []);

  // ── The page's thread: the drawer's body, full window (objectstack#38454) ──
  // The body speaks targets; the page speaks `?c=`. No `?c=` (or one still
  // being judged) is a fresh question; an `ours` verdict names the thread.
  const target = React.useMemo<ChatDockTarget>(
    () => (activeId ? { conversationId: activeId } : { fresh: true }),
    [activeId],
  );
  const hostScope = React.useMemo(
    () => (packageId ? { key: askPageConversationScope(packageId), createMetadata: askPageCreateMetadata(packageId) } : undefined),
    [packageId],
  );
  const historyRowFilter = React.useCallback(
    (row: ConversationListItem) => (packageId ? conversationBelongsToAskPage(row, packageId) : false),
    [packageId],
  );
  const startOver = React.useCallback(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete(ASK_CONVERSATION_PARAM);
        return next;
      },
    );
  }, [setSearchParams]);
  // A recent conversation opens through its `?c=`: the restore path above
  // judges it like any other address.
  const openRecent = React.useCallback(
    (id: string) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set(ASK_CONVERSATION_PARAM, id);
        return next;
      });
    },
    [setSearchParams],
  );
  // What the body names is this app's by construction: the id its first send
  // minted, or a history row the page's own rule listed. It is written to the
  // address and never re-checked. A first conversation replaces the fresh
  // address, as the first send always has; a switch between two is a step.
  const requestedIdRef = React.useRef(requestedId);
  React.useLayoutEffect(() => {
    requestedIdRef.current = requestedId;
  });
  const onTargetChange = React.useCallback(
    (next: ChatDockTarget | undefined) => {
      const id = next?.conversationId;
      if (!id) {
        if (requestedIdRef.current) startOver();
        return;
      }
      if (id === requestedIdRef.current) return;
      ownIdsRef.current.add(id);
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          params.set(ASK_CONVERSATION_PARAM, id);
          return params;
        },
        { replace: !requestedIdRef.current },
      );
    },
    [setSearchParams, startOver],
  );

  // ── The title bar (ChatTitleBarActions, no expand and no ×) ─────────────
  const phone = usePhoneViewport();
  const [actions, setActions] = React.useState<ChatDockConversationActions | undefined>(undefined);
  const [shareOpen, setShareOpen] = React.useState(false);
  // The history sits beside the chat, and the title bar's history button
  // folds it away; on a phone it covers the chat while open, as the drawer's
  // sheet does.
  const [historyBeside, setHistoryBeside] = React.useState(true);
  const [historyOver, setHistoryOver] = React.useState(false);
  const presentation: ChatDockPresentation = phone ? 'sheet' : historyBeside ? 'full' : 'rail';
  // The ☆ stores this page's address for the thread, which the sidebar's
  // favourite row follows back here (objectstack#38454).
  const { pathname } = useLocation();
  const favoriteHref = React.useCallback(
    (id: string) => `${pathname}?${new URLSearchParams({ [ASK_CONVERSATION_PARAM]: id })}`,
    [pathname],
  );

  // ── What the page draws ─────────────────────────────────────────────────
  let body: React.ReactNode;
  let ready = false;
  if (unavailable || (!surface.isLoading && surface.enabled && !agentsLoading && !askAgent)) {
    body = (
      <AiUnavailable
        hasError={Boolean(agentsError)}
        onRetry={refetchAgents}
        onHome={() => navigate(homePath)}
        t={t}
      />
    );
  } else if (!surface.isLoading && !packageId) {
    body = (
      <AskNotice
        title={t('console.ai.askPage.noPackageTitle', { defaultValue: "This app can't keep conversations here" })}
        description={t('console.ai.askPage.noPackageDescription', {
          defaultValue: "This page keeps its conversations with the app's package, and this app isn't part of one.",
        })}
        testId="app-ask-page-no-package"
      />
    );
  } else if (surface.isLoading || checking) {
    body = <div className="flex-1" data-testid="app-ask-page-loading" aria-busy="true" />;
  } else if (restoreFailed) {
    body = (
      <AskNotice
        title={t('console.ai.askPage.restoreFailedTitle', { defaultValue: "Couldn't open this conversation" })}
        description={t('console.ai.askPage.restoreFailedDescription', {
          defaultValue: "It couldn't be read just now. Try again, or ask a new question.",
        })}
        testId="app-ask-page-restore-failed"
      >
        <Button variant="outline" onClick={retryRestore} data-testid="app-ask-page-restore-retry">
          {t('console.ai.askPage.restoreRetry', { defaultValue: 'Try again' })}
        </Button>
        <Button variant="ghost" onClick={startOver} data-testid="app-ask-page-restore-new">
          {t('console.ai.newConversation', { defaultValue: 'New conversation' })}
        </Button>
      </AskNotice>
    );
  } else {
    ready = true;
    body = (
      <div className="flex min-h-0 flex-1 flex-col" data-testid={activeId ? 'app-ask-page-conversation' : 'app-ask-page-start'}>
        <ChatDockConversation
          userId={userId}
          apiBase={apiBase}
          appPackageId={packageId}
          pinnedAgent="ask"
          hostScope={hostScope}
          historyRowFilter={historyRowFilter}
          target={target}
          onTargetChange={onTargetChange}
          activeRecord={requested?.verdict === 'ours' ? requested.record : undefined}
          // objectstack#38463 — an answer's links open in a new tab, so the
          // question asked here stays on the page (ruling 7302940124).
          openLinksInNewTab
          // A record opened for a cited passage opens beside the conversation, its body alone
          // (RecordReaderDrawer.tsx); on a phone there is no reader, and a record
          // opens as it always has.
          recordReaderSide={phone ? undefined : 'right'}
          presentation={presentation}
          historyOpen={phone && historyOver}
          onHistoryOpenChange={phone ? setHistoryOver : undefined}
          onActionsChange={setActions}
          shareOpen={shareOpen}
          onShareOpenChange={setShareOpen}
          renderEmptyState={(ask, model) => (
            <AskHome
              heading={copy.title ?? <EmptyConversationGreeting />}
              subtitle={subtitle}
              placeholder={placeholder}
              suggestions={copy.suggestions}
              scopeLabel={t('console.ai.askPage.scopeBadge', { defaultValue: 'Answers prefer this app' })}
              sendLabel={t('console.ai.submit', { defaultValue: 'Submit' })}
              attachLabel={t('chatbot.composer.addAttachment', { defaultValue: 'Add attachment' })}
              uploadLabel={t('console.ai.uploadFiles', { defaultValue: 'Upload files' })}
              removeAttachmentLabel={t('detail.removeAttachment', { defaultValue: 'Remove attachment' })}
              onAsk={ask}
              models={aiModels}
              modelLabel={t('console.ai.model', { defaultValue: 'Model' })}
              selectedModelId={model.selectedModelId ?? defaultModelId}
              onModelChange={model.onModelChange}
              recent={
                packageId && userId ? (
                  <RecentAskConversations userId={userId} apiBase={apiBase} packageId={packageId} onOpen={openRecent} />
                ) : null
              }
            />
          )}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="app-ask-page">
      <PageHeader
        posture="list"
        title={pageLabel || title}
        icon={<Sparkles className="h-4 w-4" />}
        actions={
          ready ? (
            <span className="flex shrink-0 items-center gap-0.5" data-testid="app-ask-page-actions">
              <ChatTitleBarActions
                apiBase={apiBase}
                actions={actions}
                size={phone ? 'sheet' : 'rail'}
                history={
                  phone
                    ? { open: historyOver, onToggle: () => setHistoryOver((open) => !open) }
                    : { open: historyBeside, onToggle: () => setHistoryBeside((open) => !open) }
                }
                onStartNew={() => setHistoryOver(false)}
                onShare={() => setShareOpen(true)}
                favoriteHref={favoriteHref}
              />
            </span>
          ) : undefined
        }
      />
      {body}
    </div>
  );
}


/** A state the page explains in place of its question box: a title, a sentence, and its ways on. */
function AskNotice({
  title,
  description,
  testId,
  children,
}: {
  title: string;
  description: string;
  testId: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-1 items-center justify-center p-6" data-testid={testId}>
      <Empty>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
        {children ? <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row">{children}</div> : null}
      </Empty>
    </div>
  );
}

interface AskHomeProps {
  heading: React.ReactNode;
  subtitle: string;
  placeholder: string;
  suggestions: string[];
  scopeLabel: string;
  sendLabel: string;
  attachLabel: string;
  uploadLabel: string;
  removeAttachmentLabel: string;
  /** Sends the first question, with the files attached to it. */
  onAsk: (text: string, files?: File[]) => void;
  /** The recent-conversations section, drawn below the suggestions. */
  recent?: React.ReactNode;
  /** The models offered; the picker shows only for a real choice (2+), as in the composer. */
  models?: ReadonlyArray<ChatbotModelOption>;
  modelLabel?: string;
  /** The model the first question goes to. */
  selectedModelId?: string;
  onModelChange?: (modelId: string) => void;
}

const {
  PromptInput,
  PromptInputAttachment,
  PromptInputAttachments,
  PromptInputBody,
  PromptInputButton,
  PromptInputFooter,
  PromptInputTextarea,
  PromptInputTools,
  usePromptInputAttachments,
} = AIElements;

/**
 * The home state: the shared empty conversation, large, with this page's
 * question box in its composer slot. The entry's suggestions send.
 *
 * objectstack#39239 — the box is the conversation composer's own
 * `PromptInput`: it takes the files the composer takes (its accept list and
 * size limit), by paste, drop or the attach button, shows them before the
 * send with a way to remove each, and names a file it refuses in the
 * composer's words. The files go with the first question, a suggestion's
 * included.
 */
function AskHome({
  heading,
  subtitle,
  placeholder,
  suggestions,
  scopeLabel,
  sendLabel,
  attachLabel,
  uploadLabel,
  removeAttachmentLabel,
  onAsk,
  recent,
  models,
  modelLabel,
  selectedModelId,
  onModelChange,
}: AskHomeProps) {
  const [text, setText] = React.useState('');
  // The files attached right now, for a suggestion's send: the suggestions sit
  // outside the box, and the attachments live inside it.
  const attachedRef = React.useRef<File[]>([]);
  const refusals = useAttachmentRefusalNotice({
    acceptedFileTypes: CHAT_COMPOSER_ACCEPTED_FILE_TYPES,
    maxFileSize: CHAT_COMPOSER_MAX_FILE_SIZE,
  });
  const homeSuggestions = React.useMemo(() => appHomeSuggestions(suggestions), [suggestions]);
  return (
    <div className="flex flex-1 flex-col items-center overflow-y-auto" data-testid="app-ask-home">
      <EmptyConversation
        size="large"
        heading={heading}
        subtitle={subtitle}
        suggestions={homeSuggestions}
        onSuggestion={(suggestion) => onAsk(suggestion.text, attachedRef.current)}
        recent={recent}
        composer={
          <div className="w-full">
            {refusals.notice ? <AttachmentRefusedNotice text={refusals.notice} onClose={refusals.dismiss} /> : null}
            <PromptInput
              accept={CHAT_COMPOSER_ACCEPTED_FILE_TYPES}
              maxFileSize={CHAT_COMPOSER_MAX_FILE_SIZE}
              fileInputLabel={uploadLabel}
              onError={refusals.report}
              onSubmit={(message) => {
                const files = promptMessageFiles(message);
                if (!message.text.trim() && files.length === 0) return;
                refusals.dismiss();
                onAsk(message.text, files);
              }}
              className="w-full [&>[data-slot=input-group]]:rounded-2xl [&>[data-slot=input-group]]:bg-background [&>[data-slot=input-group]]:p-2 [&>[data-slot=input-group]]:shadow-sm"
            >
              <PromptInputBody>
                <PromptInputAttachments className="px-1 pt-1 pb-0">
                  {(attachment) => <PromptInputAttachment data={attachment} removeLabel={removeAttachmentLabel} />}
                </PromptInputAttachments>
              </PromptInputBody>
              <PromptInputTextarea
                value={text}
                onChange={(event) => setText(event.currentTarget.value)}
                placeholder={placeholder}
                aria-label={placeholder}
                rows={3}
                className="min-h-24 text-base"
                data-testid="app-ask-input"
              />
              <PromptInputFooter>
                <PromptInputTools className="min-w-0">
                  <AskHomeAttach label={attachLabel} />
                  {models && models.length > 1 && onModelChange ? (
                    <ModelPicker
                      label={modelLabel ?? 'Model'}
                      models={models}
                      value={selectedModelId ?? models[0].id}
                      onPick={onModelChange}
                    />
                  ) : null}
                  <Badge variant="secondary" className="font-normal" data-testid="app-ask-scope">
                    {scopeLabel}
                  </Badge>
                </PromptInputTools>
                <AskHomeSend label={sendLabel} hasText={text.trim() !== ''} attachedRef={attachedRef} />
              </PromptInputFooter>
            </PromptInput>
          </div>
        }
      />
    </div>
  );
}

/** The box's attach button: opens the file picker, as the composer's menu item does. */
function AskHomeAttach({ label }: { label: string }) {
  const attachments = usePromptInputAttachments();
  return (
    <PromptInputButton
      aria-label={label}
      title={label}
      onClick={() => attachments.openFileDialog()}
      data-testid="app-ask-add-attachment"
    >
      <Paperclip className="size-4" />
    </PromptInputButton>
  );
}

/**
 * The send button, live once there is a question or a file; it also keeps the
 * page's copy of the attached files current for a suggestion's send.
 */
function AskHomeSend({
  label,
  hasText,
  attachedRef,
}: {
  label: string;
  hasText: boolean;
  attachedRef: React.MutableRefObject<File[]>;
}) {
  const { files } = usePromptInputAttachments();
  React.useLayoutEffect(() => {
    attachedRef.current = files.flatMap((item) => (item.file ? [item.file] : []));
  });
  return (
    <Button
      type="submit"
      size="icon"
      className="h-9 w-9 rounded-full"
      disabled={!hasText && files.length === 0}
      aria-label={label}
      data-testid="app-ask-send"
    >
      <ArrowUp className="h-4 w-4" />
    </Button>
  );
}

interface RecentAskConversationsProps {
  userId: string;
  apiBase: string;
  packageId: string;
  onOpen: (id: string) => void;
}

/**
 * This app's recent conversations on the home state, newest first, each with
 * its title and when it was last active; an empty state when there are none.
 * Mounted with the home state, so each return to it reads the list afresh.
 */
function RecentAskConversations({ userId, apiBase, packageId, onOpen }: RecentAskConversationsProps) {
  const { t } = useObjectTranslation();
  // Only the rows listed here read their missing previews: never one detail
  // read per untitled row of the whole page.
  const { conversations, isLoading, error } = useConversationList({
    userId,
    apiBase,
    limit: ASK_RECENT_FETCH_LIMIT,
    refreshKey: packageId,
    selectBackfillRows: (rows) => recentAskPageConversations(rows, packageId),
  });
  const recent = React.useMemo(() => recentAskPageConversations(conversations, packageId), [conversations, packageId]);
  // A list that has not answered, or failed, draws nothing: never an empty state it cannot vouch for.
  if (isLoading || error) return null;
  return (
    <RecentConversationList
      size="large"
      conversations={recent}
      emptyText={t('console.ai.askPage.recentEmpty', { defaultValue: 'Questions you ask here will appear here.' })}
      onOpen={(conversation) => onOpen(conversation.id)}
    />
  );
}

export default AppAskPage;
