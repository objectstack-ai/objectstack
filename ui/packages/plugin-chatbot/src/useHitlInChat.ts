/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * useHitlInChat — bridge between the streaming chat and the framework's
 * HITL (Human-In-The-Loop) approval REST endpoints.
 *
 * Background
 * ----------
 * When an LLM picks an action-tool that's marked dangerous on the framework
 * side (`enableActionApproval` + `confirmText` / `mode:'delete'` / `variant:
 * 'danger'`), the tool handler does NOT execute. Instead it hands the call
 * off for the person's confirmation and returns
 *   `{ status: 'pending_confirmation', pendingId: 'pa_…', message: '…' }`
 * inside the tool result. A conversation stored before that answer replaced
 * the old one carries `{ status: 'pending_approval', pendingActionId: 'pa_…' }`
 * instead (`@objectstack/service-ai/tools/action-tools.ts` answers it until
 * the runtime moves).
 *
 * The chat client sees this as a regular tool-output text part. `mapMessages`
 * reads either answer through the one recogniser (`detectPendingApproval`)
 * and lifts the item's id as `pendingActionId` plus a synthetic
 * `state: 'approval-requested'` onto the `ChatToolInvocation`. This hook then
 * lets the operator approve or reject the proposal inline — without leaving
 * the chat for the standalone AI Approvals inbox.
 *
 * Wire-up
 * -------
 * ```tsx
 * const hitl = useHitlInChat({ messages, apiBase, headers });
 * <FloatingChatbot
 *   {...rest}
 *   messages={messages}
 *   onToolApprove={hitl.decide}
 *   toolDecisions={hitl.decisions}
 * />
 * ```
 *
 * The decision rides the host's AUTHENTICATED fetch (`SchemaRendererProvider`'s
 * `apiFetch`), the channel the renderers' own reads use: a session held by its
 * bearer token alone carries no cookie, so `credentials: 'include'` on the bare
 * global fetch was answered as anonymous, and a `401` never reached the host's
 * session-ended check. A host that mounts no provider keeps the global fetch,
 * cookies included.
 */
import * as React from 'react';
import { announceActionWrite } from '@object-ui/core';
import { SchemaRendererContext, declaredUserMessage } from '@object-ui/react';
import type { ChatbotEnhancedMessage as ChatMessage, ToolDecisionState } from './ChatbotEnhanced';
import type { ToolDecisionSentence } from './chat/types';
import type { ApproveOutcome, RejectOutcome } from './usePendingActions';
import { outcomeSentenceOf, storedResultOf } from './approvalOutcome';
import { hitlContinuationTag } from './hitlContinuation';
import {
  isLapsedPendingAction,
  isPendingActionLapsedConflict,
  PENDING_ACTION_LAPSED_REASON,
} from './pendingActionLapse';
import type { PendingActionRow } from './usePendingActions';

export type { ToolDecisionState };

export interface UseHitlInChatOptions {
  /**
   * Chat message list (already-mapped `ChatMessage[]` from `useObjectChat`
   * or `uiMessagesToChatMessages`). The hook scans `toolInvocations[*]`
   * looking for entries with `pendingActionId` and indexes them.
   */
  messages: ChatMessage[];
  /**
   * Framework AI base URL — for example `http://localhost:3004/api/v1/ai`.
   * Defaults to `/api/v1/ai` (same-origin) to match `usePendingActions`.
   */
  apiBase?: string;
  /**
   * Extra headers (e.g. `X-Environment-Id`). The host's signed-in session is
   * what the approve and reject doors admit; an API key or service token in
   * `Authorization` is refused there whoever it resolves to.
   */
  headers?: Record<string, string>;
  /**
   * Optional callback fired after a decision completes (regardless of
   * success/failure). Useful for refreshing the inbox view if it is also
   * mounted on the same page.
   *
   * `outcome` is the spec decision response as the endpoint returned it, so
   * read it by side: `result` / `error` on approve, `id` on reject
   * (objectui#3783 — the previous local types promised `id` on BOTH, and the
   * approve response has never carried one). `pendingActionId` is available
   * from `ContinueContext` and from the row you decided on; do not fish it out
   * of an approve outcome.
   *
   * On a non-2xx there IS no decision response, and this callback is still
   * invoked, with an envelope the hook synthesizes locally:
   * {@link DecisionFailureOutcome}. That includes an approved call whose
   * execution failed, which the approve route answers as a non-2xx
   * (objectstack#32603). Whether the callback should be handed something else
   * on that path is a public-contract question tracked in objectui#3790.
   */
  onDecided?: (toolCallId: string, outcome: ApproveOutcome | RejectOutcome | DecisionFailureOutcome) => void;
  /**
   * When set, on a *successful* decision the hook synthesizes a short
   * follow-up prompt (e.g. "Operator approved pa_xxx. Result: {...}.
   * Continue.") and invokes this callback. Wire to `useObjectChat`'s
   * `sendMessage` to close the conversation loop — the LLM then continues
   * reasoning with full awareness of the executed action's outcome.
   *
   * Failures (a non-2xx, including an approved call whose execution
   * failed, and transport errors) still surface in
   * `decisions[toolCallId]` but do NOT trigger a continuation prompt — the
   * operator is expected to read the error and decide what to do next. A
   * `held` outcome (the write waits on an approval outside the conversation)
   * does not trigger one either: nothing has been written to report.
   *
   * The prompt starts with the `[HITL <id>]` tag, and that tag is how every
   * reader knows the turn is not the person's own words: the chat transcript
   * draws no bubble for it, and the conversation list and language probe skip
   * it (`isHitlContinuation`, objectstack#30223). Send it unchanged — a host
   * that rewrites or prefixes it puts the text back in front of the person.
   */
  continueConversation?: (prompt: string, context: ContinueContext) => void;
}

/**
 * What {@link UseHitlInChatOptions.onDecided} is handed when the decision got
 * no decision response (a non-2xx): synthesized by the hook, never read off
 * the wire. `error` is the server's `message`, or `pending_action_lapsed` for
 * an item that lapsed before the decision reached it. It is not the text the
 * card draws when the server marked one for the person (`error.userMessage`);
 * that is `decisions[toolCallId].message`.
 */
export interface DecisionFailureOutcome {
  id: string;
  status: 'failed';
  error: string;
}

/** Argument passed to {@link UseHitlInChatOptions.continueConversation}. */
export interface ContinueContext {
  toolCallId: string;
  pendingActionId: string;
  decision: 'approved' | 'rejected';
  /**
   * Raw REST payload — the spec decision response: `{ status: 'executed' |
   * 'held', result? }` on approve, `{ status: 'rejected', id }` on reject
   * (objectui#3783). A failed execution is a non-2xx and never continues the
   * conversation (objectstack#32603). Note `id` is on the REJECT side only; use
   * `pendingActionId` above, which is populated for both decisions.
   */
  outcome: ApproveOutcome | RejectOutcome;
  /** Tool name as it appeared in the message part (e.g. `action_delete_task`). */
  toolName?: string;
}

export interface UseHitlInChatReturn {
  /**
   * Map keyed by toolCallId. Pass directly to `<ChatbotEnhanced
   * toolDecisions={…}>` to render inline status under each pending tool.
   */
  decisions: Record<string, ToolDecisionState>;
  /**
   * Approve / reject handler — wire to `onToolApprove`. Looks up the
   * `pendingActionId` registered by `mapMessages` for the given toolCallId
   * and calls the matching REST endpoint.
   */
  decide: (toolCallId: string, approved: boolean, reason?: string) => Promise<void>;
  /**
   * True while at least one in-flight REST call is outstanding.
   * (Useful for disabling chat input while approvals settle, if desired.)
   */
  isDeciding: boolean;
}

function normalizeBase(base?: string): string {
  if (!base || base.length === 0) return '/api/v1/ai';
  return base.endsWith('/') ? base.slice(0, -1) : base;
}

function buildHeaders(
  base: Record<string, string> | undefined,
  body: boolean,
): HeadersInit {
  const headers: Record<string, string> = { ...(base ?? {}) };
  if (body) headers['Content-Type'] = 'application/json';
  return headers;
}

async function parseJson(response: Response): Promise<Record<string, unknown> | null> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { raw: text } as Record<string, unknown>;
  }
}

/** A pending-actions read. `null` when there is no answer to read. */
async function getJson(
  doFetch: typeof fetch,
  url: string,
  headers: Record<string, string> | undefined,
): Promise<Record<string, unknown> | null> {
  try {
    const response = await doFetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: buildHeaders(headers, false),
    });
    if (!response.ok) return null;
    return await parseJson(response);
  } catch {
    // No answer (offline, no AI service): the card keeps its buttons; a press
    // still meets the lapse `409` and draws Expired.
    return null;
  }
}

/** The failure a card draws for a press that did not go through. */
type DecisionFailure = Extract<ToolDecisionState, { state: 'error' }>;

/**
 * A failed press that may have left the action waiting: what the card says, and
 * whether the action is taken to wait when its row cannot be read.
 */
interface UnsettledPress {
  failure: DecisionFailure;
  waitsIfUnread: boolean;
}

/**
 * A failure that says nothing final about the action: the server or a proxy
 * failed, the session ended, or the request came too early or too often.
 * Every other refusal is final for this person and this action.
 */
function isPassingFailure(status: number): boolean {
  return status >= 500 || status === 401 || status === 408 || status === 425 || status === 429;
}

export function useHitlInChat(options: UseHitlInChatOptions): UseHitlInChatReturn {
  const { messages, apiBase, headers, onDecided, continueConversation } = options;
  const base = normalizeBase(apiBase);
  // Read directly, not via `useSchemaContext`, which throws with no provider.
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;

  // Index toolCallId → { pendingActionId, toolName } from the latest
  // messages. Memoised because messages stream tick-by-tick and we don't
  // want to rebuild the map on every keystroke.
  const idMap = React.useMemo(() => {
    const map = new Map<string, { pendingActionId: string; toolName: string }>();
    for (const msg of messages) {
      const tools = msg.toolInvocations ?? [];
      for (const tool of tools) {
        if (tool.pendingActionId && tool.toolCallId) {
          map.set(tool.toolCallId, {
            pendingActionId: tool.pendingActionId,
            toolName: tool.toolName,
          });
        }
      }
    }
    return map;
  }, [messages]);

  const [decisions, setDecisions] = React.useState<Record<string, ToolDecisionState>>({});
  const inflightRef = React.useRef(0);
  const [isDeciding, setIsDeciding] = React.useState(false);

  const setDecision = React.useCallback(
    (toolCallId: string, next: ToolDecisionState | undefined) => {
      setDecisions((prev) => {
        if (!next) {
          if (!(toolCallId in prev)) return prev;
          const { [toolCallId]: _omit, ...rest } = prev;
          return rest;
        }
        return { ...prev, [toolCallId]: next };
      });
    },
    [],
  );

  // objectstack#38250 — a card restored from a saved conversation still says
  // `approval-requested`, whatever became of its pending action since: the
  // transcript is the proposal, not its outcome. So each awaiting card's row
  // is read once, and the card settles where the row says it settled.
  //
  // The reads are bounded per conversation, not per card (objectstack#38344):
  // the first card's row comes from the item read (`GET …/pending-actions/:id`,
  // what `@objectstack/client`'s `pendingActions.get` reads), and the row names
  // its `conversation_id`; the other cards' rows then come from ONE list read
  // filtered to that conversation (`GET …/pending-actions?conversationId=`, the
  // filter the AI Approvals inbox and `pendingActions.list` send). The list
  // route takes no id filter, so this is the narrowest existing read. A card
  // the list does not answer (past its row cap, or a row with no conversation)
  // falls back to its own item read, so no card is left unread.
  const awaiting = React.useMemo(() => {
    const list: Array<{ toolCallId: string; pendingActionId: string }> = [];
    for (const msg of messages) {
      for (const tool of msg.toolInvocations ?? []) {
        if (tool.state === 'approval-requested' && tool.pendingActionId && tool.toolCallId) {
          list.push({ toolCallId: tool.toolCallId, pendingActionId: tool.pendingActionId });
        }
      }
    }
    return list;
  }, [messages]);
  /** Rows already asked for, by pending-action id: each row is read once per mount. */
  const rowReadRef = React.useRef(new Set<string>());
  // Unmount guard. Not a per-run flag: the effect below re-runs whenever a new
  // message arrives, and a read already in flight must still land then.
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const readRow = React.useCallback(
    async (pendingActionId: string): Promise<RestoredRow | null> =>
      readPendingActionRow(
        await getJson(
          apiFetch ?? fetch,
          `${base}/pending-actions/${encodeURIComponent(pendingActionId)}`,
          headers,
        ),
      ),
    [base, headers, apiFetch],
  );

  // Re-running is cheap and safe: a card whose row was already asked for is
  // skipped, so a new `headers` object or a streamed message re-reads nothing.
  React.useEffect(() => {
    const unread: Array<{ toolCallId: string; pendingActionId: string }> = [];
    for (const card of awaiting) {
      if (rowReadRef.current.has(card.pendingActionId)) continue;
      rowReadRef.current.add(card.pendingActionId);
      unread.push(card);
    }
    if (unread.length === 0) return;
    void settleCards(unread);

    function settle(toolCallId: string, row: RestoredRow | null) {
      if (!mountedRef.current || !row) return;
      const settled = settledDecisionOf(row);
      if (!settled) return;
      // Never over a decision made on this card meanwhile: the press wins.
      setDecisions((prev) => (toolCallId in prev ? prev : { ...prev, [toolCallId]: settled }));
    }

    async function settleCards(cards: Array<{ toolCallId: string; pendingActionId: string }>) {
      const [first, ...rest] = cards;
      const firstRow = await readRow(first.pendingActionId);
      settle(first.toolCallId, firstRow);
      if (rest.length === 0) return;
      const conversationId = firstRow?.conversation_id;
      const listed = conversationId ? await readConversationRows(conversationId) : null;
      await Promise.all(
        rest.map(async ({ toolCallId, pendingActionId }) => {
          settle(toolCallId, listed?.get(pendingActionId) ?? (await readRow(pendingActionId)));
        }),
      );
    }

    async function readConversationRows(conversationId: string) {
      return readPendingActionRows(
        await getJson(
          apiFetch ?? fetch,
          `${base}/pending-actions?conversationId=${encodeURIComponent(conversationId)}`,
          headers,
        ),
      );
    }
  }, [awaiting, base, headers, apiFetch, readRow]);

  // The answer to a failed press did not say what became of the action, so its
  // row does (objectstack#46906): still `pending` keeps the buttons under the
  // error; settled draws what a reload would draw. Until the read lands the card
  // has no buttons, and the read never overwrites a later decision.
  const settleFailedPress = React.useCallback(
    async (toolCallId: string, pendingActionId: string, press: UnsettledPress) => {
      const { failure, waitsIfUnread } = press;
      const row = await readRow(pendingActionId);
      if (!mountedRef.current) return;
      const waits = row ? row.status === 'pending' : waitsIfUnread;
      const next: ToolDecisionState | null | undefined = waits
        ? { ...failure, stillPending: true }
        : row && settledDecisionOf(row);
      if (!next) return;
      setDecisions((prev) => (prev[toolCallId] === failure ? { ...prev, [toolCallId]: next } : prev));
    },
    [readRow],
  );

  const decide = React.useCallback(
    async (toolCallId: string, approved: boolean, reason?: string) => {
      const entry = idMap.get(toolCallId);
      if (!entry) {
        setDecision(toolCallId, {
          state: 'error',
          message:
            'No pending-action id found for this tool call. The tool result may not be a HITL proposal.',
          sentence: { say: 'noPendingAction' },
        });
        return;
      }
      const { pendingActionId: id, toolName } = entry;
      // Which button was pressed rides on every state (cloud#3565): a card
      // that draws its own outcome reads it rather than the English message.
      const decision = approved ? 'approved' : 'rejected';
      setDecision(toolCallId, {
        state: 'pending',
        message: approved ? APPROVING_MESSAGE : 'Rejecting…',
        decision,
        sentence: { say: approved ? 'approving' : 'rejecting' },
      });
      let unsettled: UnsettledPress | undefined;
      inflightRef.current += 1;
      setIsDeciding(true);
      try {
        const url = `${base}/pending-actions/${encodeURIComponent(id)}/${
          approved ? 'approve' : 'reject'
        }`;
        const body = approved ? '{}' : JSON.stringify({ reason: reason ?? '' });
        const doFetch = apiFetch ?? fetch;
        const response = await doFetch(url, {
          method: 'POST',
          credentials: 'include',
          headers: buildHeaders(headers, true),
          body,
        });
        const payload = (await parseJson(response)) ?? {};
        if (!response.ok) {
          // The item lapsed before this decision reached it (objectstack#34255):
          // nobody rejected it and nothing was written, so the card draws
          // "Expired" in place of the conflict error. No continuation turn —
          // there is no decision to report to the model.
          if (isPendingActionLapsedConflict(response.status, payload)) {
            setDecision(toolCallId, { state: 'expired', decision });
            onDecided?.(toolCallId, {
              id,
              status: 'failed',
              error: PENDING_ACTION_LAPSED_REASON,
            } satisfies DecisionFailureOutcome);
            return;
          }
          // An approved call whose execution failed lands here too: a non-2xx
          // carrying the execution's own message and `error.details.pendingAction`
          // (objectstack#32603). The card draws the server's words: the
          // sentence marked for the person when there is one, else `message`,
          // which can lead with the machine code. `onDecided` keeps `message`.
          const {
            message: serverMessage,
            userMessage,
            reason: errorReason,
            spent,
          } = readDecisionError(payload);
          const message =
            serverMessage ??
            `${approved ? 'Approval' : 'Rejection'} failed: HTTP ${response.status}`;
          const failure: DecisionFailure = {
            state: 'error',
            message: userMessage ?? message,
            decision,
            ...(errorReason ? { reason: errorReason } : {}),
            ...(userMessage ?? serverMessage
              ? {}
              : {
                  sentence: {
                    say: approved ? 'approvalFailed' : 'rejectionFailed',
                    status: String(response.status),
                  },
                }),
          };
          setDecision(toolCallId, failure);
          const passing = isPassingFailure(response.status);
          if (!spent && (passing || response.status === 409)) {
            unsettled = { failure, waitsIfUnread: passing };
          }
          // Not a wire response: on a non-2xx there IS no decision response, so
          // this envelope is synthesized locally to notify `onDecided`. The
          // `id` stays on it deliberately — it has been part of what consumers
          // receive on this path since the callback shipped, and objectui#3783
          // is a type-only correction (`ApproveOutcome` no longer DECLARES
          // `id`, because the approve wire never carried one). What the
          // callback SHOULD be handed on transport/HTTP failure is a public
          // contract question, filed as objectui#3790, not settled here.
          onDecided?.(toolCallId, {
            id,
            status: 'failed',
            error: message,
          } satisfies DecisionFailureOutcome);
          return;
        }
        const status = (payload.status as string) ?? (approved ? 'executed' : 'rejected');
        let succeeded = false;
        if (status === 'executed') {
          setDecision(toolCallId, {
            state: 'success',
            decision,
            result: payload.result,
            ...executedWords({ status, result: payload.result }),
          });
          succeeded = true;
        } else if (status === 'rejected') {
          setDecision(toolCallId, {
            state: 'success',
            message: rejectedMessage(reason),
            decision,
            sentence: rejectedSentence(reason),
          });
          succeeded = true;
        } else if (status === 'held') {
          // The confirmation was accepted, but a host policy holds the write
          // for an approval outside the conversation: nothing is written yet.
          // Its own state, never `success` — the card draws "waiting for
          // approval" — and no continuation turn, so the model is not told
          // the action ran.
          setDecision(toolCallId, { state: 'held', decision: 'approved', result: payload.result });
        } else {
          // A 2xx answers `executed` or `held` on approve and `rejected` on
          // reject. A failed execution is a non-2xx (objectstack#32603), read
          // above. Any other status is not a success the card can vouch for:
          // drawn as an error, with no continuation turn, so neither the
          // person nor the model is told a write happened when it may not
          // have.
          const serverError = typeof payload.error === 'string' && payload.error ? payload.error : undefined;
          setDecision(toolCallId, {
            state: 'error',
            message: serverError ?? unexpectedStatusMessage(status),
            decision,
            ...(serverError ? {} : { sentence: { say: 'unexpectedStatus', status } }),
          });
        }
        onDecided?.(toolCallId, payload as ApproveOutcome | RejectOutcome);

        // Close the conversation loop. We only continue on a clean
        // success — execution failures stay visible in `decisions` so the
        // operator can react manually instead of feeding the model a
        // confusing "approved but failed" envelope.
        if (succeeded && continueConversation) {
          const prompt = buildContinuationPrompt({
            approved,
            status,
            toolName,
            pendingActionId: id,
            outcome: payload,
            reason,
          });
          if (prompt) {
            continueConversation(prompt, {
              toolCallId,
              pendingActionId: id,
              decision: approved ? 'approved' : 'rejected',
              outcome: payload as ApproveOutcome | RejectOutcome,
              toolName,
            });
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const failure: DecisionFailure = { state: 'error', message, decision };
        setDecision(toolCallId, failure);
        unsettled = { failure, waitsIfUnread: true };
      } finally {
        // An approved call writes on the server by this request, outside any
        // turn, and one that failed or lost its answer may have written first
        // (objectstack#44165). A rejected one writes nothing.
        if (approved) announceActionWrite({ reread: true });
        inflightRef.current -= 1;
        if (inflightRef.current <= 0) {
          inflightRef.current = 0;
          setIsDeciding(false);
        }
        if (unsettled) await settleFailedPress(toolCallId, id, unsettled);
      }
    },
    [base, headers, apiFetch, idMap, onDecided, continueConversation, setDecision, settleFailedPress],
  );

  return { decisions, decide, isDeciding };
}

/**
 * The wording a decision draws, shared by the press path above and by a
 * restored card, so a card that settled elsewhere reads exactly as it would
 * after its own press. The card draws the `sentence` named beside each, in the
 * reader's language; these are its English, for a host that reads `message`.
 */
const EXECUTED_MESSAGE = 'Approved — action executed.';
/**
 * The words of an executed action: the sentence its result carries for the
 * person, else the card's own. The first has no `sentence` beside it, so the
 * card draws it as it is.
 */
function executedWords(answer: { status?: unknown; result?: unknown }): {
  message: string;
  sentence?: ToolDecisionSentence;
} {
  const outcome = outcomeSentenceOf(answer);
  return outcome ? { message: outcome } : { message: EXECUTED_MESSAGE, sentence: { say: 'executed' } };
}
/**
 * What a refused decision says about itself. The decision doors answer a
 * non-2xx with the error envelope `{ success: false, error: { code, message,
 * userMessage?, details: { reason } } }`; an older or foreign host may answer a
 * bare string `error`. Either way the server's own words beat a bare `HTTP
 * <status>`, `userMessage` is the sentence the server wrote for the person
 * (read by the one rule every other refusal surface uses,
 * {@link declaredUserMessage}), and `details.reason` lets the card say it in
 * the reader's language. `spent`: the answer carries `details.pendingAction`,
 * which only an approved call whose execution failed does
 * (`ApproveAiPendingActionFailureDetailsSchema`), so nothing waits any more.
 */
function readDecisionError(payload: Record<string, unknown>): {
  message?: string;
  userMessage?: string;
  reason?: string;
  spent?: boolean;
} {
  const error = payload.error;
  if (typeof error === 'string') return error ? { message: error } : {};
  if (!error || typeof error !== 'object') return {};
  const { message, details } = error as { message?: unknown; details?: unknown };
  const reason =
    details && typeof details === 'object'
      ? (details as { reason?: unknown }).reason
      : undefined;
  const userMessage = declaredUserMessage(error);
  const spent =
    details !== null &&
    typeof details === 'object' &&
    Boolean((details as { pendingAction?: unknown }).pendingAction);
  return {
    ...(spent ? { spent } : {}),
    ...(typeof message === 'string' && message ? { message } : {}),
    ...(userMessage ? { userMessage } : {}),
    ...(typeof reason === 'string' && reason ? { reason } : {}),
  };
}

const EXECUTION_FAILED_MESSAGE = 'Action approved but execution failed.';
function unexpectedStatusMessage(status: string): string {
  return `The server answered an unexpected status: ${status}. Check the item before deciding again.`;
}
const APPROVING_MESSAGE = 'Approving…';
function rejectedMessage(reason: string | undefined): string {
  return reason ? `Rejected: ${reason}` : 'Rejected.';
}
function rejectedSentence(reason: string | undefined): ToolDecisionSentence {
  return reason ? { say: 'rejected', reason } : { say: 'rejected' };
}

/** The fields of a pending-action row a restored card reads. */
type RestoredRow = Pick<
  PendingActionRow,
  'status' | 'rejection_reason' | 'decided_by' | 'result' | 'error' | 'conversation_id'
> &
  Partial<Pick<PendingActionRow, 'id'>>;

/**
 * The inner value of an answer: the bare value, or the `{ success, data }`
 * envelope around it (`@objectstack/client` reads both).
 */
function unwrapEnvelope(body: Record<string, unknown>): Record<string, unknown> {
  return typeof body.success === 'boolean' && body.data && typeof body.data === 'object'
    ? (body.data as Record<string, unknown>)
    : body;
}

/** A row is an object with a string `status`; anything else is not one. */
function asRow(value: unknown): RestoredRow | null {
  if (!value || typeof value !== 'object') return null;
  if (typeof (value as { status?: unknown }).status !== 'string') return null;
  return value as RestoredRow;
}

/**
 * The row out of a `GET …/pending-actions/:id` answer, bare or enveloped.
 * Anything without a string `status` is not a row, and the card is left as it
 * is.
 */
function readPendingActionRow(body: Record<string, unknown> | null): RestoredRow | null {
  if (!body) return null;
  return asRow(unwrapEnvelope(body));
}

/**
 * The rows of a `GET …/pending-actions?conversationId=` answer
 * (`{ items, total }`, bare or enveloped), by id. `null` when the answer holds
 * no item list, so every card falls back to its own read.
 */
function readPendingActionRows(
  body: Record<string, unknown> | null,
): Map<string, RestoredRow> | null {
  if (!body) return null;
  const items = unwrapEnvelope(body).items;
  if (!Array.isArray(items)) return null;
  const rows = new Map<string, RestoredRow>();
  for (const item of items) {
    const row = asRow(item);
    if (row && typeof row.id === 'string') rows.set(row.id, row);
  }
  return rows;
}

/**
 * What a restored card shows for a row that has already settled, or
 * `undefined` to leave its buttons (the row is still `pending`, or its status
 * is not one this card knows).
 *
 *  - lapsed (nobody decided in time, or the proposer lost access) → `expired`,
 *    the state a press on it would reach through the lapse `409`;
 *  - rejected by a person (a decider is recorded) → the rejection, drawn as
 *    the card draws one made in this session;
 *  - `executed`, `held`, `failed` → the state and wording the press path draws
 *    for the same approve outcome;
 *  - `approved` (the approval was taken and no outcome is recorded yet) → the
 *    state the card holds between an Approve press and its answer, so the
 *    card never claims a write that is not recorded.
 */
function settledDecisionOf(row: RestoredRow): ToolDecisionState | undefined {
  if (isLapsedPendingAction(row)) return { state: 'expired' };
  switch (row.status) {
    case 'rejected':
      return {
        state: 'success',
        message: rejectedMessage(row.rejection_reason),
        decision: 'rejected',
        sentence: rejectedSentence(row.rejection_reason),
      };
    case 'executed':
      return {
        state: 'success',
        decision: 'approved',
        result: storedResultOf(row.result),
        ...executedWords(row),
      };
    case 'held':
      return { state: 'held', decision: 'approved', result: storedResultOf(row.result) };
    case 'failed':
      return {
        state: 'error',
        message: row.error ?? EXECUTION_FAILED_MESSAGE,
        decision: 'approved',
        ...(row.error == null ? { sentence: { say: 'executionFailed' } } : {}),
      };
    case 'approved':
      return {
        state: 'pending',
        message: APPROVING_MESSAGE,
        decision: 'approved',
        sentence: { say: 'approving' },
      };
    default:
      return undefined;
  }
}

/**
 * Build the synthetic follow-up prompt fed back to the LLM after the
 * operator decides. Kept terse on purpose — every extra token costs the
 * caller money and most agents only need the bare facts to continue.
 */
function buildContinuationPrompt(input: {
  approved: boolean;
  status: string;
  toolName: string;
  pendingActionId: string;
  outcome: Record<string, unknown>;
  reason?: string;
}): string | undefined {
  const { approved, status, toolName, pendingActionId, outcome, reason } = input;
  // The leading tag is the continuation marker every reader filters on
  // (`isHitlContinuation`): keep it first, and keep its spelling in
  // `./hitlContinuation` (objectstack#30223).
  const tag = hitlContinuationTag(pendingActionId);
  if (approved && status === 'executed') {
    const result = outcome.result;
    const resultText =
      result === undefined || result === null
        ? '(no payload)'
        : typeof result === 'string'
          ? result
          : truncate(JSON.stringify(result), 800);
    return (
      `${tag} The operator approved the \`${toolName}\` call. It executed successfully ` +
      `with result: ${resultText}. Acknowledge the outcome concisely and continue the user's task.`
    );
  }
  if (!approved && status === 'rejected') {
    const reasonText = reason && reason.trim().length > 0 ? ` Reason: ${reason}.` : '';
    return (
      `${tag} The operator rejected the \`${toolName}\` call.${reasonText} ` +
      `Acknowledge the rejection and ask whether to try a different approach.`
    );
  }
  if (status === 'failed') {
    const err = outcome.error;
    const errText = typeof err === 'string' ? err : truncate(JSON.stringify(err ?? {}), 400);
    return (
      `${tag} The \`${toolName}\` call was approved but execution failed: ${errText}. ` +
      `Apologize concisely and offer alternatives.`
    );
  }
  return undefined;
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}
