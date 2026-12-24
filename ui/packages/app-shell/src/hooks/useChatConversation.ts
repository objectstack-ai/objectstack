// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Server-backed AI chat conversation lifecycle.
 *
 * Binds a chat UI to an `ai_conversations` row owned by the signed-in user.
 * On mount it tries the cached id (per user, optionally per scope). When there
 * is nothing to resume (no cache, the cached one is gone, `forceNew`,
 * `startNew()`, `reset()`), it does NOT mint a row: it settles with no
 * conversation, and the row is created on the FIRST SEND through
 * {@link UseChatConversationReturn.ensureConversation}. Minting on mount left
 * an empty "New conversation" row behind every visit that sent nothing — and
 * the cache is empty after every sign-in (`purgeChatCaches`), so that was most
 * visits. The server cannot dedupe for us: the create carries no scope, so only
 * this hook knows which surface a row belongs to.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
// One parse for one contract. `detectPendingApproval` is the live mapper's own
// reader of the framework HITL envelope, exported (objectui#8442) so this
// hydration path cannot grow a second dialect of it (Commandment #0.1).
// `@object-ui/plugin-chatbot` is already a static member of this package's
// barrel closure (`index.ts` re-exports `AiChatPage`, which imports it), so
// this adds no package edge and no eager bundle weight.
import {
  detectPendingApproval,
  QUESTION_SKIP_STORAGE_PREFIX,
  storedAnswerParts,
  storedUserTurnParts,
  userTurnPartsOf,
} from '@object-ui/plugin-chatbot/core';
import type { StoredAnswerData } from '@object-ui/plugin-chatbot/core';
// Type-only, so it is erased and pulls no barrel closure into the hook.
import type { AnswerSource } from '@object-ui/plugin-chatbot';
import { createAuthenticatedFetch } from '@object-ui/auth';
import type { CreateAiConversationRequest } from '@objectstack/spec/api';

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

/** Minimal UIMessage shape compatible with `@ai-sdk/react`'s `useChat`. */
export interface HydratedUIMessagePart {
  type: string;
  text?: string;
  [key: string]: unknown;
}

export interface HydratedUIMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  parts: HydratedUIMessagePart[];
  /**
   * The turn the server stamped on the message (`AiConversationMessageSchema.turnId`,
   * `@objectstack/spec/api`), carried from a server reload only; the answer's
   * rating routes address it. Absent on a cache restore.
   */
  turnId?: string | null;
  /**
   * The ids of the other stored rows {@link toUIMessages} folded into this
   * message. Absent when it is drawn from one row, and on a cache restore.
   */
  rowIds?: string[];
}

export interface UseChatConversationOptions {
  /** Authenticated user id; hook is inert until this is defined. */
  userId: string | undefined;
  /**
   * Optional scope (e.g. agent name) for keying separate conversations under
   * the same user.
   */
  scope?: string;
  /**
   * Base URL of the AI service (no trailing slash). Hook calls
   * `${apiBase}/conversations[/...]`. Required.
   */
  apiBase: string;
  /**
   * Explicit conversation id to hydrate. When provided the cache is bypassed
   * and the hook fetches this conversation directly; if the server returns
   * 404/403 it settles with no conversation (one is created on first send).
   * When omitted the hook keeps its cache-first behaviour.
   */
  activeId?: string;
  /**
   * `activeId`'s conversation as the host has already read it (the route's
   * answer, history included). The first resolve of that id hydrates from it
   * instead of reading the same history again; any later resolve of the id
   * reads afresh. A record of another id is ignored. Read when the resolve
   * runs, never as an effect dependency.
   */
  activeRecord?: ServerConversation;
  /**
   * Explicit "start a NEW conversation" intent (the sidebar's New button,
   * `/ai?new=1`). Without it a bare `/ai` visit resumes the last cached
   * conversation — which is right for a plain visit but made the New button a
   * no-op: the resolved-once guard kept the current id and the URL-mirroring
   * effect immediately rewrote `/ai` back to `/ai/:currentId`. When true (and
   * no `activeId`), the cache and the guard are skipped, the cache pointer is
   * dropped and the hook settles with NO conversation; the fresh row is minted
   * by the first send, so pressing New on a thread nobody wrote in mints
   * nothing. Ignored while `activeId` is set.
   */
  forceNew?: boolean;
  /**
   * How a plain visit (no `activeId`, no `forceNew`) treats the cached
   * conversation:
   *   - `'resume'` (default): re-open the last conversation. Right for the full
   *     `/ai` page and the stateful BUILD surface, where losing an in-progress
   *     build (staged drafts, the awaiting-confirm plan) is harmful.
   *   - `'fresh'`: open a clean thread instead. Used by the floating assistant's
   *     ASK/data surface, where each open should feel new. To avoid littering
   *     the history (the list endpoint keeps empty rows — there's no prune), an
   *     UNTOUCHED (zero-message) cached conversation is REUSED rather than
   *     re-created; a cached conversation that the user actually used is left in
   *     history and the surface opens with no conversation (the first send
   *     mints one).
   * Ignored when `activeId` or `forceNew` is set.
   */
  resumeMode?: 'resume' | 'fresh';
  /**
   * ADR-0057 Amendment A1.b — migration read for threads keyed under an OLDER
   * scope. When the PRIMARY cache key for `scope` misses on a plain visit (no
   * `activeId`, no `forceNew`), the id cached under `legacyScope` is fetched
   * and offered to {@link adoptLegacy}; on a match it is ADOPTED — written
   * under the NEW scope's cache key and resumed — instead of minting a fresh
   * thread. The legacy key itself is left intact (other product-only surfaces
   * keep resolving through it). No-op without `adoptLegacy`.
   */
  legacyScope?: string;
  /**
   * Predicate deciding whether the `legacyScope` conversation actually belongs
   * to the requesting scope (e.g. "is this build thread bound to package X?").
   * Receives the conversation's hydrated messages — from the server, or from
   * the localStorage message cache when the server returns none (the same
   * cache-fallback the resolve path already uses). Returning false (or the
   * fetch failing) falls through to creating a fresh conversation.
   */
  adoptLegacy?: (messages: HydratedUIMessage[]) => boolean;
  /**
   * The `metadata` the create on the first send carries
   * (`CreateAiConversationRequestSchema.metadata`, `@objectstack/spec/api`).
   * Absent = the create sends an empty body, as every caller did before. The
   * app's AI inquiry page passes `{ activePackageId }`, so the row records the
   * app it belongs to (ui ADR-0057 Amendment A4). Read at the moment of the
   * create, so its identity does not matter.
   */
  createMetadata?: Readonly<Record<string, unknown>>;
  /**
   * objectstack#35081 — the package id of the app the conversation is started
   * in, sent as the create's `packageId` (service-ai records it when the
   * caller can see an app that package ships, and the history list filters
   * by it). Absent = the create names no app. Read at the moment of the
   * create, as {@link createMetadata} is.
   */
  createPackageId?: string;
  /**
   * The agent the chat turn runs on — the resolved catalog name the host
   * posts its turns to (`/agents/NAME/chat`) — sent as the create's `agentId`
   * (`CreateAiConversationRequestSchema.agentId`, "Agent to bind the
   * conversation to"), so the row records its agent and the history and the
   * usage reading can tell one agent's chats from another's. Absent = the
   * create names no agent. NOT {@link scope}: that is the ADR-0057
   * conversation key (`ask`, `build`, `app:PKG:ask`), never an agent name.
   * Read at the moment of the create, as {@link createMetadata} is.
   */
  agentId?: string;
}

export interface UseChatConversationReturn {
  conversationId: string | undefined;
  /**
   * The `scope` (agent) the current `conversationId` was resolved under. Lets a
   * host distinguish "this id belongs to the active agent" from "this id is the
   * PREVIOUS agent's, pending re-resolution after a switch" — so it doesn't
   * mirror a stale id onto the new agent's URL.
   */
  conversationScope: string | undefined;
  initialMessages: HydratedUIMessage[];
  /**
   * objectstack#37861 — the `metadata` of the row `conversationId` names, as
   * the conversation routes returned it when the hook read or created that
   * row (`AiConversationSchema.metadata`, `@objectstack/spec/api`). `undefined`
   * while no conversation is held, or for a row served without one.
   */
  conversationMetadata: Readonly<Record<string, unknown>> | undefined;
  /**
   * objectstack#37861 — the id of the row this hook's own create minted last
   * (a first send, through `ensureConversation`), `undefined` before any. It
   * is never cleared: a host that reads it as "the row this send created"
   * compares it with the value it saw when the send was made, since a thread
   * an earlier send created can be resolved again or opened from history.
   */
  createdConversationId: string | undefined;
  isLoading: boolean;
  /**
   * Create the conversation on the FIRST SEND. The hook never mints a row on
   * its own; a host calls this when the user sends while `conversationId` is
   * still undefined (ChatPane does, through `useDeferredFirstSend`, which
   * stashes the message and replays it once the id lands).
   *
   * Idempotent: while a create is in flight every call shares it (a fast
   * double submit makes ONE row), and once a conversation is held for the
   * current (user, scope) it resolves to that id without a request. Called
   * while the hook is still resolving, it records the request and creates the
   * moment the resolve settles with nothing to resume — or drops the request
   * when the resolve finds a conversation, which the stashed send then joins.
   * Resolves to the id, or `undefined` when there is none (yet), when the
   * request was recorded for later, or when the create failed (the host's next
   * send retries).
   */
  ensureConversation: () => Promise<string | undefined>;
  /**
   * Why the last create failed, while no conversation is held. Tagged like a
   * refused chat send (`notSent: true`, plus `status` when the server answered),
   * because the first message waiting on it never left the client: a host
   * hands it to the composer as its send error. Cleared when the next create
   * starts and whenever a conversation is held.
   */
  createError: Error | undefined;
  /** Delete the current conversation; the next send starts a fresh one. */
  reset: () => Promise<void>;
  /**
   * Start a NEW conversation WITHOUT deleting the current one (the floating
   * assistant's "New chat" button). Switches to no conversation, so the next
   * send mints the fresh row; the prior thread stays in history (reachable from
   * the `/ai` sidebar). Pressed on a thread nobody has written in, it mints
   * nothing. Contrast with {@link reset}, which deletes the current
   * conversation first.
   */
  startNew: () => Promise<void>;
  /**
   * ADR-0057 Amendment A1.b "bind on create" — re-key the CURRENT conversation
   * under `newScope` without re-resolving: the id is written to the new scope's
   * cache key and `conversationScope` flips to `newScope` SYNCHRONOUSLY (a ref
   * write, visible to the very next render). Call it right before navigating
   * to the URL that makes the host compute `newScope` as its scope, so the
   * host's `conversationScope === scope` gate (#2450) holds through the
   * transition and the mounted pane never sees a mismatched window (which
   * would remount it mid-stream). The PREVIOUS scope's cache key is left
   * intact — other surfaces still keyed there (dock/FAB) keep resolving.
   * No-op until a conversation is resolved.
   */
  rekeyScope: (newScope: string) => void;
}

interface CacheableChatToolInvocation {
  toolCallId: string;
  toolName: string;
  state?: string;
  errorText?: string;
  /**
   * objectui#9232 — the two halves of an ACTIONABLE approval, mirroring
   * objectui#8442 on the way IN to the cache. They travel differently and that
   * asymmetry is the whole design (see `sanitizeChatMessagesForCache`):
   *
   *   * `approval` is the AI SDK envelope and rides the persisted PART, so it
   *     is written back as a part key and read back as one (`partApproval`);
   *   * `pendingActionId` is the ObjectStack `pending_actions` row id, is
   *     never persisted as a part key on ANY path, and is therefore restored
   *     by re-minting the result envelope `detectPendingApproval` re-parses.
   */
  approval?: {
    id: string;
    approved?: boolean;
    reason?: string;
    isAutomatic?: boolean;
    signature?: string;
  };
  pendingActionId?: string;
  /**
   * objectstack#31868 — the data tool's `source` block ("How this was
   * computed"), or `query_dataset`'s `provenance` (objectstack#33734), as
   * `detectAnswerSource` lifted it. It rides INSIDE the cached
   * `output`, beside whichever envelope took it, because `output` is the one
   * carrier both hydration paths re-parse (see `sanitizeChatMessagesForCache`).
   */
  answerSource?: AnswerSource;
}

interface CacheableChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content?: string;
  toolInvocations?: CacheableChatToolInvocation[];
  /** The answer's charts, each at its `textOffset` into `content`. */
  charts?: StoredAnswerData['charts'];
  /** objectstack#37487 — the answer's verified record citations, cached as persisted. */
  recordCitations?: StoredAnswerData['recordCitations'];
  /** objectstack#38609 — why the answer's turn ended and whether it may be resumed, cached as read. */
  turnEnd?: StoredAnswerData['turnEnd'];
  /** objectstack#40182 — the answer's live result tables, cached as their queries (never rows). */
  tables?: StoredAnswerData['tables'];
  /** objectstack#39249 — a user turn's stored files, local attachments and model note, cached so it draws again. */
  attachments?: Parameters<typeof userTurnPartsOf>[0]['attachments'];
  localAttachments?: Parameters<typeof userTurnPartsOf>[0]['localAttachments'];
  modelNote?: string;
}

/**
 * Rebuild the MINIMAL HITL envelope `mapMessages.detectPendingApproval`
 * re-parses (objectui#9232). Inverse of that detector.
 *
 * This exists because the id travels asymmetrically. The AI SDK `approval`
 * envelope is a persisted PART key, so the cache can write it and the
 * hydration mapper reads it straight back; `pendingActionId` is not a part key
 * on any path — it lives only inside the tool RESULT — so the only way to
 * round-trip it is to re-mint the envelope the one detector re-parses. A
 * second hand-rolled reader on the cache side would be the second dialect of
 * one contract that Commandment #0.1 refuses.
 *
 * It mints `{ status: 'pending_approval', pendingActionId }` whichever answer
 * the live result carried, `pending_confirmation` with `pendingId` included:
 * the one detector reads both, so a cached entry restores either way.
 *
 * The two keys the detector reads are the only two written: the framework's
 * real envelope also carries a human `message` and the proposed arguments, and
 * none of that is re-serialized, which is why a cached thread does not grow a
 * copy of every pending action's payload.
 */
function pendingApprovalToCachedResult(pendingActionId: string): Record<string, unknown> {
  return { status: 'pending_approval', pendingActionId };
}

const CACHE_PREFIX = 'objectstack:ai-chat-conversation-id';
const MESSAGE_CACHE_PREFIX = 'objectstack:ai-chat-messages';

function cacheKey(userId: string, scope?: string): string {
  return scope ? `${CACHE_PREFIX}:${userId}:${scope}` : `${CACHE_PREFIX}:${userId}`;
}

function readCache(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeCache(key: string, value: string | undefined): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* ignore — private mode, quota, etc. */
  }
}

function messageCacheKey(conversationId: string): string {
  return `${MESSAGE_CACHE_PREFIX}:${conversationId}`;
}

/**
 * Security — clear ALL cached AI-chat state from localStorage (per-user
 * conversation-id pointers, per-conversation message bodies, and the question
 * card's per-conversation skip marks). Conversation
 * content + tool payloads are cached in plaintext (keyed by `objectstack:
 * ai-chat-*`); without this, on a shared machine the next profile user could
 * read the previous user's AI threads (which may contain data surfaced by the
 * `ask` agent). Called on a user change / logout (see the hook effect below);
 * also exported so an explicit logout path can invoke it directly.
 */
export function purgeChatCaches(): void {
  conversationReads.clear();
  try {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (
        key &&
        (key.startsWith(CACHE_PREFIX) ||
          key.startsWith(MESSAGE_CACHE_PREFIX) ||
          key.startsWith(QUESTION_SKIP_STORAGE_PREFIX))
      ) {
        doomed.push(key);
      }
    }
    doomed.forEach((key) => localStorage.removeItem(key));
  } catch {
    /* ignore — private mode, quota, disabled storage */
  }
  conversationReadListeners.forEach((listener) => listener());
}

/**
 * ## Cache-format compatibility — objectui#9232 chose READ-SIDE TOLERANCE
 *
 * objectui#9232 added two keys to what `sanitizeChatMessagesForCache` writes,
 * so entries already in a user's `localStorage` are a short format behind.
 * Three routes were on the table — tolerate them, bump `MESSAGE_CACHE_PREFIX`
 * to a `:v2` key, or discard on read. This path deliberately TOLERATES, and
 * the reasoning is pinned in `useChatConversation.test.tsx` rather than left to
 * be re-derived:
 *
 *   1. Nothing can break on an old entry. The cached payload is a list of OPEN
 *      records (`HydratedUIMessagePart`), and both readers of the new keys
 *      already answer "absent" rather than throwing — `partApproval` returns
 *      undefined for a missing envelope, `detectPendingApproval` returns
 *      undefined for a result that is not one. An old entry restores exactly
 *      as it does today.
 *   2. A version bump or a discard would throw away everything the old writer
 *      got RIGHT — the transcript text, the charts, the answer sources — to
 *      recover one affordance. This cache is only ever read when
 *      the server returned no messages, so the discarded thread is the only
 *      thread the operator would have seen: a strictly worse trade.
 *   3. Old entries self-heal. The cache is rewritten from `runtimeMessages` on
 *      every render, so the first server-backed load after this ships restores
 *      the id through the objectui#8442 path and writes it back in the new
 *      shape. The stale window closes by itself, and only stays open on a
 *      conversation the server cannot serve at all — where there is nothing
 *      better to restore from anyway.
 *
 * What tolerance does NOT do is invent: an old entry keeps `approval-requested`
 * with no id, which is precisely today's behaviour, and no id is fabricated to
 * paper over it. See the objectui#9232 block in the tests.
 */
function readMessageCache(conversationId: string): HydratedUIMessage[] {
  try {
    const raw = localStorage.getItem(messageCacheKey(conversationId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((msg): msg is HydratedUIMessage => {
      return (
        Boolean(msg) &&
        typeof msg === 'object' &&
        typeof (msg as { id?: unknown }).id === 'string' &&
        ((msg as { role?: unknown }).role === 'user' ||
          (msg as { role?: unknown }).role === 'assistant' ||
          (msg as { role?: unknown }).role === 'system') &&
        Array.isArray((msg as { parts?: unknown }).parts)
      );
    });
  } catch {
    return [];
  }
}

export function writeConversationMessagesCache(
  conversationId: string | undefined,
  messages: HydratedUIMessage[],
): void {
  if (!conversationId) return;
  try {
    if (messages.length === 0) {
      localStorage.removeItem(messageCacheKey(conversationId));
      return;
    }
    localStorage.setItem(messageCacheKey(conversationId), JSON.stringify(messages));
  } catch {
    /* ignore — private mode, quota, etc. */
  }
}

export function sanitizeChatMessagesForCache(
  messages: CacheableChatMessage[],
): HydratedUIMessage[] {
  return messages
    .map<HydratedUIMessage | undefined>((message) => {
      // objectstack#25908 — an answer's charts are cached as the `data-chart`
      // parts the live stream gave, between the text runs they sat between:
      // the stream's own chart part is never stored, and a tool part carries
      // no position, so this is the one record that keeps both the chart and
      // its place. `hydratedMessagesToChatMessages` reads them back.
      // objectstack#37487 — with every other kept data part
      // (`STORED_ANSWER_DATA_PARTS`): the verified citations list is cached as
      // the `data-record-citations` part, so its chips survive a cache reload.
      // objectstack#40182 — a live result table is cached as its `data-table`
      // part, the query alone: the browser cache never holds a row of it.
      // objectstack#39249 — a user turn is cached with its stored files, its
      // local attachments and its model note, so a cache restore draws the
      // bubble the live turn drew.
      const parts: HydratedUIMessagePart[] =
        message.role === 'user'
          ? (userTurnPartsOf(message) as HydratedUIMessagePart[])
          : storedAnswerParts(
              message.content ?? '',
              message.role === 'assistant'
                ? {
                    charts: message.charts,
                    recordCitations: message.recordCitations,
                    turnEnd: message.turnEnd,
                    tables: message.tables,
                  }
                : {},
            );
      if (message.role === 'assistant') {
        for (const tool of message.toolInvocations ?? []) {
          // objectui#9232 — the pending approval is re-minted into a compact
          // tool `output`. `state` already survived this rebuild, so without
          // it a cached `approval-requested` came back carrying nothing to
          // decide with: the operator got Approve / Reject buttons whose only
          // possible outcome was "No pending-action id found for this tool
          // call". `output` (not a custom part field) is used because the AI
          // SDK preserves it through `useChat` init, exactly as the
          // server-backed tool-result merge relies on.
          //
          // The id is also written as a part key below. The two carriers are
          // not redundant; each reaches where the other cannot:
          //
          //   * `output` is the only carrier that survives API mode's SDK
          //     store, because `useObjectChat`'s `aiInitialMessages` rebuilds
          //     each part through `toSdkToolPart`, which constructs the chat
          //     runtime's own discriminated tool part — a per-state key set
          //     that carries `output` and has no place for a cache-side key —
          //     and drops every other key, after which
          //     `extractToolInvocations` re-derives the id by re-parsing the
          //     result.
          //   * the PART KEY is the carrier local mode keeps, because
          //     `normalizeMessages` passes `toolInvocations` through verbatim,
          //     and `hydratedMessagesToChatMessages` lifts it on the way back.
          const cachedOutput = tool.pendingActionId
            ? pendingApprovalToCachedResult(tool.pendingActionId)
            : undefined;
          // objectstack#31868 — the source block is a top-level key of the
          // data tool's result, so it is written as one into `output`, BESIDE
          // the envelope above rather than as a rival arm: it is not an
          // affordance and must never displace one. A data tool usually has no
          // envelope, so it gets an `output` of its own; a turn that also
          // carries a pending approval keeps `status` / `pendingActionId` and
          // gains `source`, and `detectPendingApproval` and
          // `detectAnswerSource` each read their own keys back.
          // objectstack#33734 — a `query_dataset` lift (`kind: 'dataset'`)
          // goes back under `provenance`, the key that tool answers it under,
          // so the same reader lifts it on reload.
          const output = tool.answerSource
            ? {
                ...(cachedOutput ?? {}),
                ...('kind' in tool.answerSource
                  ? { provenance: tool.answerSource }
                  : { source: tool.answerSource }),
              }
            : cachedOutput;
          parts.push({
            type: `tool-${tool.toolName}`,
            toolCallId: tool.toolCallId,
            toolName: tool.toolName,
            state: tool.state ?? (tool.errorText ? 'output-error' : 'output-available'),
            ...(tool.errorText ? { errorText: tool.errorText } : {}),
            // The SDK envelope rides the PART, both here and on the server
            // path — `partApproval` narrows it straight back off this key.
            ...(tool.approval ? { approval: tool.approval } : {}),
            // The id as a part key — the carrier that survives a taken
            // `output`. It is a CACHE-side supplement, never a rival reading of
            // the framework envelope: `hydratedMessagesToChatMessages` consults
            // `detectPendingApproval` FIRST and only falls back here, so the
            // one contract still decides wherever it has anything to say.
            ...(tool.pendingActionId ? { pendingActionId: tool.pendingActionId } : {}),
            ...(output !== undefined ? { output } : {}),
          });
        }
      }
      if (parts.length === 0) return undefined;
      return {
        id: message.id,
        role: message.role,
        parts,
      };
    })
    .filter((message): message is HydratedUIMessage => Boolean(message));
}

interface ServerMessage {
  id?: string;
  role: string;
  content: unknown;
  /** `AiConversationMessageSchema.turnId`: absent or null on a message stored with no turn. */
  turnId?: string | null;
  /**
   * `AiConversationMessageSchema.turnEnd`: on the turn's last message, why the
   * turn ended and whether it may be resumed. Read through `TurnEndSchema` by
   * `extractTurnEnd` once it is a `data-turn-end` part, never here.
   */
  turnEnd?: unknown;
  /**
   * `AiMessageSchema.parts`: on a user message, the turn as the person sent it
   * (their words, the marked model note, one `file` part per stored
   * attachment), stored beside `content` by cloud#5401. Absent on a turn
   * stored before it, and on one with neither a note nor an attachment.
   */
  parts?: unknown;
}

export interface ServerConversation {
  id: string;
  messages?: ServerMessage[];
  /** `AiConversationSchema.metadata` (`@objectstack/spec/api`), as the conversation routes return it. */
  metadata?: Record<string, unknown>;
  /**
   * `AiConversationSchema.conversationWindow`: from which row on the assistant
   * sees the conversation. Only the read by id says it. Kept as it came: the
   * chat parses it on its own, so a bad one never costs the messages.
   */
  conversationWindow?: unknown;
}

/** What the last read of a conversation said about its window (`ConversationRead` of `@object-ui/plugin-chatbot`). */
interface HeldConversationRead {
  conversationWindow?: unknown;
  messages?: ReadonlyArray<Pick<ServerMessage, 'id' | 'role' | 'turnId' | 'turnEnd'>>;
  readAt: number;
}

/**
 * The last read of each conversation, by its id. {@link fetchConversation}
 * writes it, so every reader counts alike: the resolve, the host's own read of
 * a deep link, and the looks after a stopped or broken stream.
 */
const conversationReads = new Map<string, HeldConversationRead>();
const conversationReadListeners = new Set<() => void>();

function holdConversationRead(id: string, readAt: number, conversation: ServerConversation | null): void {
  // A 200 answer whose body is `null` says nothing about the conversation.
  if (!conversation) return;
  const { conversationWindow, messages } = conversation;
  const held = conversationReads.get(id);
  // Two reads can cross: the one sent last is the newer.
  if (held && held.readAt > readAt) return;
  conversationReads.set(id, {
    readAt,
    conversationWindow,
    // Kept with no window too: their turn ends say whether the store has the turn that just ran.
    messages: messages?.map(({ id: rowId, role, turnId, turnEnd }) => ({ id: rowId, role, turnId, turnEnd })),
  });
  conversationReadListeners.forEach((listener) => listener());
}

function subscribeConversationReads(listener: () => void): () => void {
  conversationReadListeners.add(listener);
  return () => void conversationReadListeners.delete(listener);
}

/** The last read of `conversationId` in this tab, for `useObjectChat({ conversationRead })`; `undefined` before any. */
export function useConversationRead(conversationId: string | undefined): HeldConversationRead | undefined {
  const read = () => (conversationId ? conversationReads.get(conversationId) : undefined);
  return useSyncExternalStore(subscribeConversationReads, read, read);
}

function contentToParts(content: unknown): HydratedUIMessagePart[] {
  if (typeof content === 'string') {
    return content ? [{ type: 'text', text: content }] : [];
  }
  if (Array.isArray(content)) {
    return content
      .map<HydratedUIMessagePart | undefined>((part) => {
        if (typeof part === 'string') {
          return part ? { type: 'text', text: part } : undefined;
        }
        if (
          part &&
          typeof part === 'object' &&
          'type' in part &&
          typeof (part as { type?: unknown }).type === 'string'
        ) {
          return part as HydratedUIMessagePart;
        }
        if (
          part &&
          typeof part === 'object' &&
          'text' in part &&
          typeof (part as { text?: unknown }).text === 'string'
        ) {
          return { type: 'text', text: (part as { text: string }).text };
        }
        return undefined;
      })
      .filter((part): part is HydratedUIMessagePart => Boolean(part));
  }
  if (
    content &&
    typeof content === 'object' &&
    'parts' in content &&
    Array.isArray((content as { parts?: unknown }).parts)
  ) {
    return contentToParts((content as { parts: unknown[] }).parts);
  }
  return [];
}

/** Tool-part states that mean "a human still owes this call a decision". */
const APPROVAL_STATES = new Set(['approval-requested', 'approval-responded']);

/**
 * Merge a `tool`-role message's tool-result outputs back onto the assistant
 * tool-call parts that requested them. The server persists conversations in
 * ModelMessage format, where a tool CALL (assistant message) and its RESULT (a
 * separate `tool` row) live in different messages. The chat UI needs the output
 * ON the call part so the result detectors can rebuild the cards after a
 * reload — otherwise the result, and the whole `tool` row (which the UI never
 * renders directly), is dropped and the cards vanish on refresh.
 *
 * ⚠️ The state rewrite below is deliberately NARROW (objectui#9233). Collapsing
 * a dangling `input-streaming` / `input-available` into a terminal state is why
 * the rewrite exists and it stays: a snapshot that never recorded the terminal
 * state otherwise shows every tool "Running" forever after a reload. But an
 * APPROVAL state is not a dangling one — it is the state the awaiting-approval
 * card renders on (`isAwaitingApproval` in `ChatbotEnhanced`). Rewriting it here
 * meant a rehydrated pending approval reached the chat as Completed, so the
 * operator got no Approve / Reject card at all even though `useHitlInChat` had
 * the id and `decide()` was live. The arms below are the live mapper's
 * (`mapMessages.extractToolInvocations`), not a second predicate: a pending
 * envelope promotes, an error still wins over it, everything else terminalizes
 * exactly as before.
 */
function mergeToolResultsInto(
  content: unknown,
  byCallId: Map<string, HydratedUIMessagePart>,
): void {
  for (const part of contentToParts(content)) {
    const callId = typeof part.toolCallId === 'string' ? part.toolCallId : undefined;
    if (!callId) continue;
    const target = byCallId.get(callId);
    if (!target) continue;
    const output =
      (part as { output?: unknown }).output ?? (part as { result?: unknown }).result;
    if (output === undefined) continue;
    target.output = output;
    const errorText = (part as { errorText?: unknown }).errorText;
    const isError = Boolean((part as { isError?: unknown }).isError) || typeof errorText === 'string';
    const baseState = isError ? 'output-error' : 'output-available';
    const heldApproval =
      typeof target.state === 'string' && APPROVAL_STATES.has(target.state)
        ? target.state
        : undefined;
    const approval = detectPendingApproval(output) ? 'approval-requested' : heldApproval;
    target.state = approval && baseState !== 'output-error' ? approval : baseState;
    if (typeof errorText === 'string') target.errorText = errorText;
  }
}

/**
 * The `content` the conversation store writes for an assistant step that
 * called tools and said nothing (`content` is required there): `(called
 * <tool names>)`, or `(tool call)` when no call names a tool. Read off the
 * row's OWN call parts, so only the exact text the store wrote for this row
 * matches, never a model's words. `undefined` for a row that called no tool.
 */
function storedStepPlaceholder(parts: readonly HydratedUIMessagePart[]): string | undefined {
  const calls = parts.filter((part) => typeof part.toolCallId === 'string' && part.type.startsWith('tool-'));
  if (calls.length === 0) return undefined;
  const names = calls
    .map((part) => (typeof part.toolName === 'string' ? part.toolName : ''))
    .filter((name) => name.length > 0)
    .join(', ');
  return names ? `(called ${names})` : '(tool call)';
}

/**
 * objectstack#39283 — the answer a stored assistant row folds into: the
 * message its turn's earlier rows made, while that answer is still open.
 */
interface OpenAnswer {
  message: HydratedUIMessage;
  turnId: string;
  /** The first folded row's placeholder, kept only while the answer has no other text. */
  placeholder?: HydratedUIMessagePart;
}

export function toUIMessages(rows: ServerMessage[] | undefined): HydratedUIMessage[] {
  if (!rows) return [];
  const out: HydratedUIMessage[] = [];
  // Index assistant tool-call parts by id so a later `tool`-role result row can
  // merge its output onto the matching call (see mergeToolResultsInto).
  const toolPartByCallId = new Map<string, HydratedUIMessagePart>();
  // objectstack#39283 — the conversation store writes one assistant row per
  // step of an answer (each round of tool calls, then the answer itself), all
  // stamped with the turn's `turnId`; the live stream gives that answer as ONE
  // assistant message, and a reloaded answer has the same shape. So
  // consecutive assistant rows of one turn fold into one message: each row's
  // parts in order (the tool parts, then the body), carrying the first row's
  // id. `tool` rows between them merge their results by reference and do not
  // break the run. A row that called no tool is the answer that ends the run:
  // a later row of the same turn (a resumed turn's continuation) starts a new
  // message. A row with no `turnId` folds into nothing.
  let open: OpenAnswer | undefined;
  // objectstack#40047 — the turn end of a row that draws no message of its
  // own (a `tool` row, or an assistant row with no content) goes onto the last
  // message its turn drew: a stopped turn stores no answer after the stop, so
  // its end can sit on a `tool` row (`AiConversationMessageSchema.turnEnd`).
  const turnsLastMessage = (row: ServerMessage): HydratedUIMessage | undefined => {
    const turnId = typeof row.turnId === 'string' && row.turnId.length > 0 ? row.turnId : undefined;
    return open && open.turnId === turnId
      ? open.message
      : turnId
        ? [...out].reverse().find((message) => message.turnId === turnId)
        : undefined;
  };
  const endOnTurnsLastMessage = (row: ServerMessage) => {
    if (!row.turnEnd || typeof row.turnEnd !== 'object') return;
    turnsLastMessage(row)?.parts.push(...storedAnswerParts('', { turnEnd: row.turnEnd }));
  };
  // The message each tool call was drawn in, and the ids of the rows an answer
  // holds besides its own: the conversation window (`conversationWindow`) can
  // name any row, and the line goes above the message that holds it. A row
  // with nothing to draw is its turn's answer's, never the person's message's.
  const messageByCallId = new Map<string, HydratedUIMessage>();
  const keepRowId = (message: HydratedUIMessage | undefined, row: ServerMessage) => {
    if (message?.role !== 'assistant' || typeof row.id !== 'string' || row.id === message.id) return;
    message.rowIds = [...(message.rowIds ?? []), row.id];
  };
  rows.forEach((row, idx) => {
    const role = row.role as HydratedUIMessage['role'] | 'tool';
    if (role === 'tool') {
      mergeToolResultsInto(row.content, toolPartByCallId);
      endOnTurnsLastMessage(row);
      const caller = contentToParts(row.content)
        .map((part) => (typeof part.toolCallId === 'string' ? messageByCallId.get(part.toolCallId) : undefined))
        .find(Boolean);
      keepRowId(caller ?? turnsLastMessage(row), row);
      return;
    }
    if (role !== 'user' && role !== 'assistant' && role !== 'system') return;
    // objectstack#39249 — a user turn stored with its parts draws from them:
    // `content` is the text the agent read (the words, the model note and one
    // reference line per file joined), never what the person wrote.
    const parts =
      (role === 'user' ? (storedUserTurnParts(row.parts) as HydratedUIMessagePart[] | undefined) : undefined) ??
      contentToParts(row.content);
    if (parts.length === 0) {
      endOnTurnsLastMessage(row);
      keepRowId(turnsLastMessage(row), row);
      return;
    }
    if (role === 'assistant') {
      for (const part of parts) {
        // ModelMessage format persists an assistant tool CALL as the literal
        // `type:'tool-call'` with the real tool in `toolName`. Left as-is, the
        // chat humanizes the step title to "Call" (and downstream toolName
        // extraction yields "call"). Remap to the AI SDK UI part type
        // `tool-<toolName>` so the step reads "Apply blueprint" / "Propose
        // blueprint" after a clean server-backed reload; the result-merge below
        // and `detect*` are unaffected (they key off toolCallId / output).
        if (part.type === 'tool-call' && typeof part.toolName === 'string' && part.toolName) {
          part.type = `tool-${part.toolName}`;
        }
        const callId = typeof part.toolCallId === 'string' ? part.toolCallId : undefined;
        if (callId && (part.type === 'tool-call' || part.type.startsWith('tool-'))) {
          toolPartByCallId.set(callId, part);
        }
      }
    }
    // objectstack#38609 — the stored turn end goes back as the `data-turn-end`
    // part the live stream gave (`STORED_ANSWER_DATA_PARTS.turnEnd`), so one
    // reader, `storedAnswerData`, parses it on every path.
    // objectstack#40047 — on the person's own message too: a turn stopped
    // before any round was stored keeps its end there.
    if ((role === 'assistant' || role === 'user') && row.turnEnd && typeof row.turnEnd === 'object') {
      parts.push(...storedAnswerParts('', { turnEnd: row.turnEnd }));
    }
    const turnId = typeof row.turnId === 'string' && row.turnId.length > 0 ? row.turnId : undefined;
    const placeholder = role === 'assistant' ? storedStepPlaceholder(parts) : undefined;
    if (role === 'assistant' && open && turnId === open.turnId) {
      foldIntoAnswer(open, parts, placeholder);
      keepRowId(open.message, row);
    } else {
      const message: HydratedUIMessage = {
        id: row.id ?? `msg-${idx}`,
        role,
        parts,
        ...(row.turnId !== undefined ? { turnId: row.turnId } : {}),
      };
      out.push(message);
      open = role === 'assistant' && turnId ? { message, turnId } : undefined;
      if (open && placeholder) {
        const text = parts.find((part) => part.type === 'text' && part.text === placeholder);
        if (text && parts.every((part) => part.type !== 'text' || part === text)) open.placeholder = text;
      }
    }
    const drawn = open?.message ?? out[out.length - 1];
    for (const part of parts) {
      if (role === 'assistant' && typeof part.toolCallId === 'string') messageByCallId.set(part.toolCallId, drawn);
    }
    // A row that called no tool is its answer's end: the next row starts a new message.
    if (open && placeholder === undefined) open = undefined;
  });
  return out;
}

/**
 * objectstack#39283 — fold one more stored row of a turn into its open answer.
 * The store's step placeholder is no text of the answer (the live stream has
 * none), so it is left out, and the first folded one is dropped once the
 * answer holds any other text; an answer that holds no text but placeholders
 * keeps the first, which the chat draws as its quiet activity note.
 */
function foldIntoAnswer(
  open: OpenAnswer,
  parts: HydratedUIMessagePart[],
  placeholder: string | undefined,
): void {
  const kept = parts.filter(
    (part) => !(placeholder !== undefined && part.type === 'text' && part.text === placeholder),
  );
  if (open.placeholder && kept.some((part) => part.type === 'text')) {
    open.message.parts = open.message.parts.filter((part) => part !== open.placeholder);
    open.placeholder = undefined;
  }
  open.message.parts.push(...kept);
}

/**
 * A FLAT `ai_messages` row as returned by the public share endpoint
 * (`GET /api/v1/share-links/:token/messages`), which streams the raw object
 * rows rather than the reconstructed ModelMessage history that the
 * authenticated `GET /conversations/:id` returns.
 */
export interface RawAiMessageRow {
  id?: string;
  role: string;
  /** Persisted text (assistant/user/system) OR a JSON-stringified tool-result array (tool role). */
  content?: unknown;
  /** Assistant tool CALLS, JSON-stringified (`tool-call` parts). */
  tool_calls?: string | null;
  /** Tool RESULT's owning call id (legacy plain-string tool rows). */
  tool_call_id?: string | null;
}

function safeParseArray(value: unknown): Array<Record<string, unknown>> | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reconstruct the ModelMessage-shaped `content` that {@link toUIMessages}
 * expects from the FLAT columns the public share endpoint returns raw.
 *
 * The authenticated path gets this reconstruction server-side
 * (`ObjqlConversationService.toMessage`): an assistant turn's tool CALLS live
 * in the separate `tool_calls` column, and a `tool` row's RESULTS are a
 * JSON-stringified array in `content`. The share endpoint skips that step and
 * dumps the rows verbatim — so the shared transcript previously rendered the
 * raw `{"type":"tool-result",…}` envelope as text instead of a card. Mirroring
 * `toMessage` here lets the share page reuse the exact same hydrate → render
 * pipeline as the live chat. Keep this in lockstep with `toMessage`.
 */
export function aiMessageRowsToServerMessages(rows: RawAiMessageRow[] | undefined): ServerMessage[] {
  if (!rows) return [];
  return rows.map((row) => {
    const id = row.id;
    const text = typeof row.content === 'string' ? row.content : '';
    if (row.role === 'assistant') {
      const toolCalls = safeParseArray(row.tool_calls);
      if (toolCalls && toolCalls.length > 0) {
        const content: Array<Record<string, unknown>> = [];
        if (text) content.push({ type: 'text', text });
        content.push(...toolCalls);
        return { id, role: 'assistant', content };
      }
      return { id, role: 'assistant', content: text };
    }
    if (row.role === 'tool') {
      const results = safeParseArray(row.content);
      if (results && results.length > 0 && results[0]?.type === 'tool-result') {
        return { id, role: 'tool', content: results };
      }
      // Back-compat: pre-array tool rows persisted a plain string.
      return {
        id,
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: row.tool_call_id ?? '',
            toolName: 'unknown',
            output: { type: 'text', value: text },
          },
        ],
      };
    }
    return { id, role: row.role, content: text };
  });
}

export async function fetchConversation(apiBase: string, id: string): Promise<ServerConversation | null> {
  const readAt = Date.now();
  const res = await authFetch(`${apiBase}/conversations/${encodeURIComponent(id)}`, {
    credentials: 'include',
  });
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw Object.assign(new Error(`GET conversation failed: ${res.status}`), { status: res.status });
  const conversation = (await res.json()) as ServerConversation | null;
  holdConversationRead(id, readAt, conversation);
  return conversation;
}

async function createConversation(
  apiBase: string,
  metadata?: Readonly<Record<string, unknown>>,
  packageId?: string,
  agentId?: string,
): Promise<ServerConversation> {
  const body: CreateAiConversationRequest = {};
  if (metadata) body.metadata = metadata;
  if (packageId) body.packageId = packageId;
  if (agentId) body.agentId = agentId;
  const res = await authFetch(`${apiBase}/conversations`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw notSentCreateError(`POST conversation failed: ${res.status}`, res.status);
  return (await res.json()) as ServerConversation;
}

/** A create failure, tagged the way `useObjectChat` tags a send that never left the client. */
function notSentCreateError(message: string, status?: number): Error {
  return Object.assign(new Error(message), { notSent: true as const }, status === undefined ? {} : { status });
}

async function deleteConversation(apiBase: string, id: string): Promise<void> {
  await authFetch(`${apiBase}/conversations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    credentials: 'include',
  }).catch(() => {
    /* best-effort */
  });
}

export function useChatConversation(
  options: UseChatConversationOptions,
): UseChatConversationReturn {
  const {
    userId,
    scope,
    apiBase,
    activeId,
    activeRecord,
    forceNew,
    resumeMode = 'resume',
    legacyScope,
    adoptLegacy,
    createMetadata,
    createPackageId,
    agentId,
  } = options;
  // The host's read of `activeId`, spent by the first resolve that uses it.
  const activeRecordRef = useRef(activeRecord);
  const spentActiveRecordRef = useRef<ServerConversation | undefined>(undefined);
  activeRecordRef.current = activeRecord;
  // Ref'd so the resolve effect reads the LATEST predicate without depending on
  // its identity (hosts pass inline closures; re-resolving on every render of
  // the host would defeat the resolved-once guard).
  const adoptLegacyRef = useRef(adoptLegacy);
  adoptLegacyRef.current = adoptLegacy;
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [initialMessages, setInitialMessages] = useState<HydratedUIMessage[]>([]);
  // The metadata of the row last read or created, tagged with its id so a
  // stale row never answers for another conversation.
  const [heldMetadata, setHeldMetadata] = useState<
    { id: string; metadata: Readonly<Record<string, unknown>> | undefined } | undefined
  >(undefined);
  const [createdConversationId, setCreatedConversationId] = useState<string | undefined>(undefined);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(userId));
  const [createError, setCreateError] = useState<Error | undefined>(undefined);
  const mountedRef = useRef(true);
  // Tracks the (user, scope) we have already resolved a no-activeId
  // conversation for. Keyed by SCOPE as well as user so a deliberate agent
  // switch (the `/ai/:agent` launcher changes `scope`) re-resolves under the
  // new agent's cache instead of clinging to the previous agent's conversation,
  // while a no-op re-render under the same scope still short-circuits.
  const resolvedForUserRef = useRef<string | undefined>(undefined);
  const resolvedScopeRef = useRef<string | undefined>(undefined);
  // Last non-transient user we saw, to detect a logout / user switch.
  const prevUserIdRef = useRef<string | undefined>(userId);
  // ── Create-on-first-send state (objectstack#32031) ──────────────────────
  // The committed props, so `ensureConversation` (called from a host effect or
  // event handler, after commit) acts for the surface the user is looking at.
  // Synced in a LAYOUT effect: those run before every passive effect of the
  // commit, the host's replay effect included.
  const latestRef = useRef({ userId, scope, apiBase, createMetadata, createPackageId, agentId });
  // Mirror of `conversationId`, written eagerly beside every create/settle so
  // a call landing before the re-render still sees the held id.
  const conversationIdRef = useRef<string | undefined>(conversationId);
  useLayoutEffect(() => {
    latestRef.current = { userId, scope, apiBase, createMetadata, createPackageId, agentId };
    conversationIdRef.current = conversationId;
  }, [userId, scope, apiBase, createMetadata, createPackageId, agentId, conversationId]);
  // The cache key the hook has SETTLED on with no conversation: nothing to
  // resume, so the first send mints the row. `undefined` while a resolve runs
  // or once a conversation is held.
  const pendingKeyRef = useRef<string | undefined>(undefined);
  // A first send that arrived while the resolve was still running; fulfilled
  // when it settles with nothing to resume, dropped when it finds a thread.
  const requestedKeyRef = useRef<string | undefined>(undefined);
  // The one create in flight, shared by every caller for the same key.
  const inflightRef = useRef<{ key: string; promise: Promise<string | undefined> } | null>(null);
  // objectstack#33685 — the key whose resolve FAILED (a 5xx or network error
  // reading the conversation to resume), so it settled on nothing: a send
  // there runs the resolve again instead of waiting on one that never comes.
  const failedKeyRef = useRef<string | undefined>(undefined);
  const [resolveAttempt, setResolveAttempt] = useState(0);

  const createFor = useCallback(
    (key: string, forUser: string, forScope: string | undefined, base: string) => {
      const inflight = inflightRef.current;
      if (inflight && inflight.key === key) return inflight.promise;
      const entry = { key, promise: Promise.resolve<string | undefined>(undefined) };
      if (mountedRef.current) setCreateError(undefined);
      entry.promise = (async (): Promise<string | undefined> => {
        try {
          const { createMetadata: metadata, createPackageId: packageId, agentId: agent } = latestRef.current;
          const fresh = await createConversation(base, metadata, packageId, agent);
          // The row exists and is the (user, scope)'s, whatever happens next.
          writeCache(key, fresh.id);
          // Adopt only while the hook is still waiting on THIS key. A resolve
          // that started meanwhile awaits this promise and adopts it itself.
          if (mountedRef.current && pendingKeyRef.current === key) {
            pendingKeyRef.current = undefined;
            conversationIdRef.current = fresh.id;
            resolvedForUserRef.current = forUser;
            resolvedScopeRef.current = forScope;
            setConversationId(fresh.id);
            setCreatedConversationId(fresh.id);
            setHeldMetadata({ id: fresh.id, metadata: fresh.metadata });
            setInitialMessages(toUIMessages(fresh.messages));
          }
          return fresh.id;
        } catch (err) {
          // No row, no id. Reported to the host, whose first message waits on
          // this create; the next send retries it.
          if (mountedRef.current) {
            setCreateError(
              err instanceof Error && (err as { notSent?: unknown }).notSent === true
                ? err
                : notSentCreateError(err instanceof Error ? err.message : 'POST conversation failed'),
            );
          }
          return undefined;
        } finally {
          if (inflightRef.current === entry) inflightRef.current = null;
        }
      })();
      inflightRef.current = entry;
      return entry.promise;
    },
    [],
  );

  // Settle on "no conversation yet" for (user, scope): the surface renders an
  // empty chat and the first send creates the row. A first send that arrived
  // during the resolve is fulfilled right here.
  const settlePending = useCallback(
    (key: string, forUser: string, forScope: string | undefined, base: string) => {
      conversationIdRef.current = undefined;
      setConversationId(undefined);
      setInitialMessages([]);
      // A fresh empty surface: no create has failed for it yet.
      setCreateError(undefined);
      resolvedForUserRef.current = forUser;
      resolvedScopeRef.current = forScope;
      pendingKeyRef.current = key;
      if (requestedKeyRef.current === key) {
        requestedKeyRef.current = undefined;
        void createFor(key, forUser, forScope, base);
      }
    },
    [createFor],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Security — on a logout or user switch (a previously-known user is now gone
  // or different), wipe the plaintext AI-chat cache so the next person on a
  // shared machine can't read the prior user's threads. A mid-session auth
  // flicker (userId momentarily undefined during a token refresh) would also
  // purge, but that only forces a harmless server re-fetch — the server is the
  // source of truth. The initial mount (prev === userId) never purges.
  useEffect(() => {
    const prev = prevUserIdRef.current;
    prevUserIdRef.current = userId;
    if (prev && prev !== userId) {
      purgeChatCaches();
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      setConversationId(undefined);
      setInitialMessages([]);
      setIsLoading(false);
      resolvedForUserRef.current = undefined;
      resolvedScopeRef.current = undefined;
      pendingKeyRef.current = undefined;
      requestedKeyRef.current = undefined;
      return;
    }
    // Already resolved a conversation for this (user, scope) during the
    // no-activeId window — don't re-create just because an unrelated dep
    // changed. A `forceNew` intent or a scope (agent) change overrides it.
    const scopeChanged = resolvedScopeRef.current !== scope;
    if (
      !activeId &&
      !forceNew &&
      !scopeChanged &&
      resolvedForUserRef.current === userId &&
      conversationId
    ) {
      return;
    }
    let cancelled = false;
    const key = cacheKey(userId, scope);
    // Drop the previous id NOW, before the async resolve, for both an explicit
    // new-conversation intent AND an agent switch: the host page mirrors
    // `conversationId` into the URL the moment `activeId` is empty, so a stale
    // id left in state would be written onto the new agent's URL (`/ai/:agent`)
    // and then resumed as that agent's conversation.
    if (!activeId && (forceNew || (scopeChanged && resolvedForUserRef.current === userId))) {
      setConversationId(undefined);
      setInitialMessages([]);
    }
    // Resolving: no longer settled on "nothing to resume" until this run says so.
    pendingKeyRef.current = undefined;
    failedKeyRef.current = undefined;
    setIsLoading(true);

    (async () => {
      // Which conversation this resolve is FOR, as far as it gets. The catch
      // below needs it to tell "the one we already hold" from "some other id".
      let targetId: string | undefined = activeId;
      try {
        if (activeId) {
          const held = activeRecordRef.current;
          const reuse = held?.id === activeId && spentActiveRecordRef.current !== held;
          const existing = reuse ? held : await fetchConversation(apiBase, activeId);
          if (cancelled) return;
          if (reuse) spentActiveRecordRef.current = held;
          if (existing) {
            writeCache(key, existing.id);
            setConversationId(existing.id);
            setHeldMetadata({ id: existing.id, metadata: existing.metadata });
            const messages = toUIMessages(existing.messages);
            const next = messages.length > 0 ? messages : readMessageCache(existing.id);
            // A re-resolve of the conversation we ALREADY hold (e.g. the scope
            // prop changed after an A1.b re-key, or the URL-mirror flipped
            // activeId onto the resolved id) can race an in-flight turn: the
            // server persists a turn at COMPLETION, so a mid-stream read
            // returns no history. Never let that empty read wipe hydrated
            // messages we already have for the SAME conversation — a later
            // pane remount would hydrate from this state and render an empty
            // thread. `conversationId` here is the effect-time closure value:
            // exactly "the conversation whose messages we currently hold".
            if (next.length > 0 || existing.id !== conversationId) {
              setInitialMessages(next);
            }
            resolvedForUserRef.current = userId;
            resolvedScopeRef.current = scope;
            return;
          }
          // Requested id is gone — fall through to "no conversation yet". The
          // server was DEFINITIVE (404/403), so from here on we are no longer
          // re-reading a conversation worth preserving: drop the catch guard's
          // claim on it, or a failure below would keep an id we have just been
          // told is dead (and whose caches we just cleared).
          targetId = undefined;
          writeCache(key, undefined);
          writeConversationMessagesCache(activeId, []);
        } else if (!forceNew) {
          const cached = readCache(key);
          targetId = cached;
          // A1.b migration read: nothing cached under THIS scope yet — the
          // thread may predate the scope (e.g. a build conversation keyed
          // product-only before bind-on-create shipped). Offer the legacy
          // scope's conversation to the host's predicate; adopt on match.
          if (!cached && legacyScope && adoptLegacyRef.current) {
            const legacyId = readCache(cacheKey(userId, legacyScope));
            if (legacyId) {
              // Inner try/catch: a failing legacy fetch must degrade to a
              // plain miss (settle below; the first send creates), not
              // dead-end the resolve — the outer catch would leave the surface
              // with no conversation and no way to make one.
              try {
                const legacy = await fetchConversation(apiBase, legacyId);
                if (cancelled) return;
                if (legacy) {
                  const messages = toUIMessages(legacy.messages);
                  // Server returned no history (it can) → judge the message
                  // cache instead, same fallback the resume path renders from.
                  const judged = messages.length > 0 ? messages : readMessageCache(legacy.id);
                  if (adoptLegacyRef.current?.(judged)) {
                    writeCache(key, legacy.id);
                    setConversationId(legacy.id);
                    setHeldMetadata({ id: legacy.id, metadata: legacy.metadata });
                    setInitialMessages(judged);
                    resolvedForUserRef.current = userId;
                    resolvedScopeRef.current = scope;
                    return;
                  }
                }
              } catch {
                /* treat as a miss — fall through to "no conversation yet" */
              }
              if (cancelled) return;
            }
          }
          if (cached) {
            const existing = await fetchConversation(apiBase, cached);
            if (cancelled) return;
            if (existing) {
              const messages = toUIMessages(existing.messages);
              // 'fresh' (the floating ASK surface): only reuse the cached
              // conversation while it's untouched — once the user has actually
              // used it, start a clean thread instead so opening the assistant
              // feels new. Reusing an empty conversation (rather than minting
              // another) keeps repeated opens from littering the history with
              // empty rows. 'resume' (default) re-opens the prior thread.
              const reuse = resumeMode !== 'fresh' || messages.length === 0;
              if (reuse) {
                setConversationId(existing.id);
                setHeldMetadata({ id: existing.id, metadata: existing.metadata });
                setInitialMessages(
                  resumeMode === 'fresh'
                    ? []
                    : messages.length > 0
                      ? messages
                      : readMessageCache(existing.id),
                );
                resolvedForUserRef.current = userId;
                resolvedScopeRef.current = scope;
                return;
              }
              // 'fresh' + a used conversation: fall through to "no
              // conversation yet"; the used thread stays in history and the
              // first send mints the fresh one (and repoints the cache).
              targetId = undefined;
            } else {
              // Definitive miss — same as the activeId 404 above: stop claiming
              // this id, so a failure below cannot preserve a dead one.
              targetId = undefined;
              writeCache(key, undefined);
              writeConversationMessagesCache(cached, []);
            }
          }
        }
        // Nothing to resume. objectstack#32031 — do NOT mint a row here: a
        // visit that sends nothing would leave an empty "New conversation"
        // behind, and the cache is empty after every sign-in. Settle with no
        // conversation; `ensureConversation` creates it on the first send.
        //
        // One exception keeps the two halves coherent: a first send's create
        // may already be in flight for this very key (a re-resolve started
        // while it was on the wire). That row is the conversation now — wait
        // for it and adopt it, instead of settling over it.
        const inflight = inflightRef.current;
        if (inflight && inflight.key === key) {
          const createdId = await inflight.promise;
          if (cancelled) return;
          if (createdId) {
            conversationIdRef.current = createdId;
            setConversationId(createdId);
            setCreatedConversationId(createdId);
            setInitialMessages([]);
            resolvedForUserRef.current = userId;
            resolvedScopeRef.current = scope;
            return;
          }
        }
        // `?new` leaves the old thread in history but stops resuming it: a
        // later plain visit opens a clean chat, as it did when New minted one.
        if (!activeId && forceNew) writeCache(key, undefined);
        settlePending(key, userId, scope, apiBase);
      } catch (err) {
        if (cancelled) return;
        // objectui#2627 — the OTHER half of the same-conversation guard above.
        // That one stops an EMPTY re-read from wiping hydrated messages; this
        // one stops a FAILED re-read from dropping the conversation itself.
        //
        // The A1.b re-key fires a refetch of the id we already hold at the
        // worst possible moment: the instant a long build turn ends (the bind
        // effect waits for `isLoading` to fall, then re-keys and navigates
        // `?package=`), when the server is still busy finishing that turn. A
        // 5xx/network blip on that one GET landed here, and clearing the id is
        // destructive rather than conservative: the host keys its chat pane on
        // `conversationId ?? 'pending'` (AiChatPage), so `undefined` REMOUNTS
        // the pane, and the live thread — which lives in the chat hook's own
        // instance, not in this state — is discarded. That is the reported
        // "the whole conversation went blank right after the build finished,
        // and only came back after switching threads and back".
        //
        // The id is still valid and the messages we hold are still the truth,
        // so keep both: the surface stays exactly as it was and the next
        // resolve recovers. Only a resolve aimed at a DIFFERENT conversation
        // (a sidebar switch, a forced-new intent) still clears — there the old
        // thread genuinely no longer matches what the URL asks for.
        if (targetId && targetId === conversationId) return;
        setConversationId(undefined);
        setInitialMessages([]);
        // objectstack#33685 — nothing to resume could be READ, so nothing is
        // settled and no create may run. A send recorded during this run is
        // told it was not sent (the host gives its text back with the notice,
        // as for a failed create); the next send reads the conversation again.
        failedKeyRef.current = key;
        if (requestedKeyRef.current === key) {
          setCreateError(
            notSentCreateError(
              err instanceof Error ? err.message : 'GET conversation failed',
              (err as { status?: number } | undefined)?.status,
            ),
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
          // A first send recorded during this run is only for a run that
          // settled with nothing to resume; one that found a thread drops it
          // (the stashed send joins that thread), so a LATER settle on this
          // key never mints a row nobody sent into.
          if (pendingKeyRef.current !== key && requestedKeyRef.current === key) {
            requestedKeyRef.current = undefined;
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // `conversationId` intentionally omitted: it's only read inside the
    // short-circuit guard, which is governed by the ref. Including it would
    // re-run the effect after we successfully resolved an id. `adoptLegacy` is
    // read through a ref for the same reason (inline closures would re-resolve
    // every host render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, scope, apiBase, activeId, forceNew, resumeMode, legacyScope, resolveAttempt]);

  const ensureConversation = useCallback(async (): Promise<string | undefined> => {
    const { userId: forUser, scope: forScope, apiBase: base } = latestRef.current;
    if (!forUser) return undefined;
    const key = cacheKey(forUser, forScope);
    // Already holding this surface's conversation: nothing to create.
    if (
      conversationIdRef.current &&
      resolvedForUserRef.current === forUser &&
      resolvedScopeRef.current === forScope
    ) {
      return conversationIdRef.current;
    }
    // A create is on the wire for this key: share it (one row per first send).
    const inflight = inflightRef.current;
    if (inflight && inflight.key === key) return inflight.promise;
    // Still resolving (or resolving for another surface): record the request;
    // the resolve fulfils it if it settles with nothing to resume.
    if (pendingKeyRef.current !== key) {
      requestedKeyRef.current = key;
      // objectstack#33685 — the last resolve for this key failed and nothing
      // is resolving: run it again, with this request recorded, and drop the
      // failure the previous send was given back with.
      if (failedKeyRef.current === key) {
        failedKeyRef.current = undefined;
        if (mountedRef.current) {
          setCreateError(undefined);
          setResolveAttempt((n) => n + 1);
        }
      }
      return undefined;
    }
    return createFor(key, forUser, forScope, base);
  }, [createFor]);

  const reset = useCallback(async () => {
    if (!userId) return;
    const key = cacheKey(userId, scope);
    setIsLoading(true);
    try {
      if (conversationId) await deleteConversation(apiBase, conversationId);
      writeConversationMessagesCache(conversationId, []);
      writeCache(key, undefined);
      if (!mountedRef.current) return;
      // No replacement row: the next send creates it (objectstack#32031).
      settlePending(key, userId, scope, apiBase);
    } finally {
      if (mountedRef.current) setIsLoading(false);
    }
  }, [conversationId, userId, scope, apiBase, settlePending]);

  const startNew = useCallback(async () => {
    if (!userId) return;
    const key = cacheKey(userId, scope);
    // Switch to "no conversation yet"; the next send mints the fresh row. The
    // current conversation is intentionally NOT deleted — it stays in history
    // (reachable from the `/ai` sidebar), unlike reset(). Dropping the cache
    // pointer makes a later plain visit open the new (clean) chat rather than
    // resume the old one. The remount keyed on `conversationId` in the host
    // clears the visible thread. objectstack#32031 — minting here left an
    // empty row behind every New pressed on a thread nobody wrote in.
    writeCache(key, undefined);
    settlePending(key, userId, scope, apiBase);
  }, [userId, scope, apiBase, settlePending]);

  // A1.b bind-on-create. Synchronous on purpose: the caller invokes this
  // immediately before the navigation that flips its own scope computation to
  // `newScope`, so by the time that navigation's render commits,
  // `conversationScope` (the ref) already agrees with the new scope and the
  // #2450 scope-match gate never opens a remount window. The subsequent
  // resolve-effect run (scope prop changed, `activeId` present) refetches the
  // same id — the same benign refetch the URL-mirror already induces today.
  const rekeyScope = useCallback(
    (newScope: string) => {
      if (!userId || !conversationId) return;
      writeCache(cacheKey(userId, newScope), conversationId);
      resolvedForUserRef.current = userId;
      resolvedScopeRef.current = newScope;
    },
    [userId, conversationId],
  );

  // `resolvedScopeRef` is updated in lockstep with every `setConversationId`
  // (same async tick), so at render time it always describes the scope the
  // current `conversationId` was resolved under.
  return {
    conversationId,
    conversationScope: resolvedScopeRef.current,
    initialMessages,
    conversationMetadata:
      conversationId && heldMetadata?.id === conversationId ? heldMetadata.metadata : undefined,
    createdConversationId,
    isLoading,
    ensureConversation,
    createError: conversationId ? undefined : createError,
    reset,
    startNew,
    rekeyScope,
  };
}
