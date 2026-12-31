/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The runtime contract `<ChatbotEnhanced>` renders: the message, tool-invocation,
 * label and prop types. `../ChatbotEnhanced` re-exports every one of them, and
 * that path stays the one importers use.
 */
import * as React from 'react';
import type { ListLinkFilter as OpenListFilter, OpenListLink } from '../recordLink';
import type { RecordWrite, SampleDataCleanup, PackageRemoval } from '../mapMessages';
import type { DraftReviewPublishResult } from './DraftReviewCard';
import type { ChatLocalAttachment, ChatMessageAttachment } from './userTurn';
import type {
  DatasetProvenance,
  DraftReviewItemParsed,
  DraftReviewListParsed,
  ObjectQuerySource,
  RecordCitationParsed,
  TurnEndParsed,
} from '@objectstack/spec/ai';

/**
 * One chat message as `<ChatbotEnhanced>` RENDERS it — the runtime contract of
 * this package. Not `@object-ui/types`' `ChatMessage`, which is the JSON/SDUI
 * AUTHORING contract (`ChatbotSchema['messages']`); `toRuntimeMessages`
 * converts one into the other. Two meanings, two names (objectui#6349,
 * batch 5): this declaration used to be called `ChatMessage` too.
 */
export interface ChatbotEnhancedMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp?: string;
  avatar?: string;
  avatarFallback?: string;
  /** Streaming flag — surfaces a shimmer cursor on the assistant bubble. */
  streaming?: boolean;
  /**
   * Tool invocations attached to this message. Mirrors the AI SDK's
   * `ToolUIPart` shape (see `vercel/ai` v3) so we can render them with the
   * vendored `<Tool>` element without any extra mapping.
   */
  toolInvocations?: ChatbotEnhancedToolInvocation[];
  /** Chain-of-thought / reasoning text emitted alongside the answer. */
  reasoning?: string;
  /** What the agent said before its tool calls (objectstack#40245); drawn with the turn's steps, not in the answer. */
  narration?: string[];
  /** Optional citation / RAG sources for this assistant message. */
  sources?: ChatSource[];
  /** Optional backend trace id (e.g. `ai_traces.id`) for debugging. */
  traceId?: string;
  /**
   * Charts to render inline in the assistant bubble, lifted from the stream's
   * `data-chart` parts (emitted by the `visualize_data` tool via
   * `ctx.onProgress`). Each renders through the platform's SDUI `<chart>`
   * component, so an AI data answer can show a bar/line/pie chart rather than
   * only a wall of text.
   */
  charts?: ChatChart[];
  /**
   * objectstack#40182 — live result tables, lifted from the message's
   * `data-table` parts by `extractTables`. Each carries the QUERY the answer
   * was given and never its rows: the table reads its rows through the data
   * API, as the viewer, every time it is drawn (`AnswerTables`).
   */
  tables?: ChatTable[];
  /**
   * The answer's verified record citations (ADR-0160 D9), lifted from the
   * message's `data-record-citations` part by `extractRecordCitations`. Drawn
   * as chips beside the "How this was computed" block; a click opens the
   * cited record at its section through `onOpenRecord`.
   */
  recordCitations?: RecordCitationParsed[];
  /**
   * The drafts the turn saved, lifted from the message's `data-draft-review`
   * part by `extractDraftReview`. Drawn as a review card under the answer,
   * with Studio review links through `onOpenReviewLink` and, with a host
   * `onPublishDraft`, a pinned Publish per draft. Live only: a
   * history rebuild does not carry it.
   */
  draftReview?: DraftReviewListParsed;
  /**
   * Why the turn ended and whether the server would carry it on, lifted from
   * the message's `data-turn-end` part by `extractTurnEnd` (or from the stored
   * turn end on a reload). Under the conversation's last answer, a resumable
   * turn end with resumes left draws the Continue control (`onResumeTurn`).
   */
  turnEnd?: TurnEndParsed;
  /**
   * objectstack#44703 — Continue added text to this answer in this session.
   * The new text is at the answer's end, so a long answer stays unfolded when
   * its stream ends, with the control to fold it. Live only: a reload draws
   * each resumed part as an answer of its own.
   */
  continued?: boolean;
  /**
   * objectstack#40047 — the person stopped this message's turn, and this is
   * the turn's last message: a stop the server answered as held stopped in
   * this session, or a stored turn end with `stopped: true`. Draws the
   * Stopped note under the message (`TurnStoppedNote`).
   */
  stopped?: boolean;
  /**
   * The turn the message belongs to: the id the server stored it under, which
   * the answer's rating routes address. A live answer takes the id of the user
   * message that started its turn (the `turnId` the chat transport sends); a
   * restored message takes the `turnId` its history carried, and `null` when it
   * carried none. Absent or `null` ⇒ the answer cannot be rated.
   */
  turnId?: string | null;
  /**
   * The ids of the other stored rows this message was drawn from, on a message
   * restored from history: the store keeps one answer as several rows, and
   * `id` is the first one's. The conversation window can name any of them.
   */
  rowIds?: readonly string[];
  /**
   * The assistant sees the conversation from this message on, and not the
   * messages before it directly. `useObjectChat` puts it on one message at
   * most (`markWindowStart`); the chat draws the line above that message.
   */
  windowStart?: boolean;
  /**
   * The stored files a user turn carries, lifted from its `file` parts
   * (objectstack#39249): the bubble draws an image as a thumbnail and any
   * other file as a chip, each opening the stored file.
   */
  attachments?: ChatMessageAttachment[];
  /**
   * The user turn's attachments that are not file parts, lifted from its
   * `data-local-attachments` part (objectstack#39249): a spreadsheet read in
   * the page, and each file that was not sent, with why. Drawn as chips, a
   * file not sent with a sentence in the console's language.
   */
  localAttachments?: ChatLocalAttachment[];
  /**
   * The text a user turn sent the agent after the person's words and never
   * drew (objectstack#39249): its text parts marked
   * `providerMetadata.objectstack.modelNote`, trimmed. Kept so a restored turn
   * is sent to the agent again as it was first sent.
   */
  modelNote?: string;
}

/**
 * A chart lifted from a `data-chart` stream part. Mirrors the `schema` prop of
 * the SDUI `<chart>` renderer (plugin-charts `ChartRenderer`), so its chart
 * keys can be fed straight into `<SchemaRenderer schema={{ type: 'chart', … }} />`;
 * `textOffset` is the one key that places the chart in the bubble instead.
 */
export interface ChatChart {
  chartType?:
    | 'bar'
    | 'column'
    | 'horizontal-bar'
    | 'line'
    | 'area'
    | 'pie'
    | 'donut'
    | 'radar'
    | 'scatter';
  /** Optional chart title shown above the chart. */
  title?: string;
  /** Aggregated rows — one object per category. */
  data: Array<Record<string, unknown>>;
  /** Field name used for the category axis (x-axis / pie slices). */
  xAxisKey?: string;
  /** One entry per plotted measure. `dataKey` is the row column to read. */
  series: Array<{ dataKey: string; label?: string }>;
  /**
   * Where the chart sits in the answer: how many characters of the message's
   * `content` the stream produced before it (objectui#13492). The bubble
   * renders the text up to that point, then the chart, then the rest, so a
   * chart the model drew before writing its analysis shows first. Absent, or
   * past the end of `content`, the chart renders after all the text.
   * `mapMessages` sets it from the part order; it is a placement key and never
   * reaches the `<chart>` schema.
   */
  textOffset?: number;
}

/**
 * objectstack#40182 — a live result table lifted from a `data-table` stream
 * part: the query an answer was given, never its rows. The rows are read
 * through the data API, as the person viewing the chat, every time the table
 * is drawn, so access is checked at read time and nothing the answer saw is
 * stored with the conversation.
 */
export interface ChatTable {
  /** The object the query reads (object-name grammar). */
  object: string;
  /**
   * The list view the header opens, by name: the list link's `view`
   * (`/list/OBJECT?view=NAME`, `parseListLink`) with its grammar and meaning.
   * The producer names a view that adds no filter of its own, so the opened
   * list holds the records the table counts. Absent: the list opens on the
   * object's default view, whose own filter may hide some of them, so the
   * header shows no count.
   */
  view?: string;
  /**
   * The query's conditions, in the list link's Filter panel envelope
   * (`uf__filter`: `{ logic, conditions }`, one spec `ViewFilterRule` per
   * condition), so the header's open-in-list link carries them unchanged.
   * Absent: every record the viewer may read.
   */
  filter?: OpenListFilter;
  /** The query's order, the spec's list-view sort entries. */
  sort?: Array<{ field: string; order: 'asc' | 'desc' }>;
  /** The fields drawn as columns, in order: 1 to `CHAT_TABLE_MAX_COLUMNS` (`toolResultParsers`). */
  columns: string[];
  /** How many records matched when the answer was produced. */
  total: number;
  /** When the answer was produced (ISO 8601). */
  askedAt: string;
}

/**
 * One tool invocation as `<ChatbotEnhanced>` RENDERS it: the AI SDK v6 states
 * (the three approval states included) plus the render-only keys
 * `mapMessages.ts` lifts out of tool results. Not `@object-ui/types`'
 * `ChatToolInvocation`, the AUTHORING face that refuses those states
 * (objectui#10018). Two meanings, two names (objectui#6349, batch 5): this
 * declaration used to be called `ChatToolInvocation` too.
 */
export interface ChatbotEnhancedToolInvocation {
  toolCallId: string;
  toolName: string;
  args?: unknown;
  result?: unknown;
  errorText?: string;
  /**
   * AI SDK v6 lifecycle states for a tool part. Defaults to
   * `output-available` when only `result` is present and `input-available`
   * when only `args` is present.
   */
  state?:
    | 'input-streaming'
    | 'input-available'
    | 'approval-requested'
    | 'approval-responded'
    | 'output-available'
    | 'output-error'
    | 'output-denied';
  /**
   * AI SDK v6 approval envelope, mirrored from `@object-ui/types`'
   * `ChatToolInvocation` (objectui#8442). The SDK requires it alongside the
   * three approval states; it is what carries a rehydrated pending approval's
   * identity and, once decided, the decision itself.
   *
   * ⚠️ Distinct from `pendingActionId` below and NOT a replacement for it:
   * this is the SDK's own request id, while `pendingActionId` is the
   * ObjectStack `pending_actions` row the REST approve/reject endpoints take.
   * The approval affordance is wired on the latter.
   */
  approval?: {
    id: string;
    approved?: boolean;
    reason?: string;
    isAutomatic?: boolean;
    signature?: string;
  };
  /**
   * ObjectStack HITL extension. When the in-app assistant hands a gated call
   * off for the person's confirmation, the tool result carries
   * `{ status: 'pending_confirmation', pendingId: 'pa_…' }`; a conversation
   * stored before that answer replaced the old one carries
   * `{ status: 'pending_approval', pendingActionId: 'pa_…' }` instead. Both are
   * read by the one recogniser, `detectPendingApproval` (`toolResultParsers.ts`),
   * and `mapMessages.ts` lifts the item's id here, under this name whichever
   * answer carried it, so chat UIs can call the
   * `POST /api/v1/ai/pending-actions/:id/{approve,reject}` REST endpoints
   * without parsing the tool result JSON themselves.
   */
  pendingActionId?: string;
  /**
   * cloud#1658 — the ask agent's `open_record` structured hand-off. Rendered as a "打开这条记录 →" action landing
   * on the record the agent already resolved.
   */
  recordHandoff?: {
    objectName: string;
    recordId: string;
    label?: string;
    reason?: string;
  };
  /**
   * cloud#3565 — the ONE-record write the user confirms on a card before it is
   * written (`create_record` / `update_record`). Rides the same pending
   * approval as `pendingActionId`; the card draws the record, old → new on an
   * update, and three buttons: 确认 / 打开完整表单 / 取消.
   */
  recordWrite?: RecordWrite;
  /**
   * The `source` block a data tool answered beside its result: what the
   * answer was computed from, drawn for every reader as the turn's collapsed
   * "How this was computed" block. Only this lifted copy is drawn there, never
   * `result` itself.
   */
  answerSource?: ObjectQuerySource | DatasetProvenance;
  /**
   * cloud#3565 — 「清理示例数据」: the tables and counts the seed ledger
   * recorded, listed on the card before the user confirms (the generic
   * Approve / Deny strip is the decision).
   */
  sampleDataCleanup?: SampleDataCleanup;
  /**
   * objectstack#31025 — 「删除软件包」: the objects with their row counts, the
   * other items by type, and whether the tables are dropped, listed on the card
   * before the user confirms (the generic Approve / Deny strip is the decision).
   */
  packageRemoval?: PackageRemoval;
}

export interface ChatSource {
  id?: string;
  title?: string;
  url: string;
}

/**
 * Localizable UI strings for the chat surface. Every field is optional and
 * falls back to an English default, keeping existing callers source-compatible.
 */
export interface ChatbotLabels {
  /** Empty-state heading shown before the first message. */
  emptyTitle?: string;
  /** Empty-state supporting line. */
  emptyDescription?: string;
  /** "Clear conversation" action label. */
  clear?: string;
  /** Trailing hint next to the send button (e.g. "to send"). */
  sendHint?: string;
  /**
   * objectui#12724 — the newline half of the composer's key hint, after
   * "Shift+↵" («↵ 发送 · Shift+↵ 换行»). Omitted, the hint names sending only.
   */
  newlineHint?: string;
  /** Compact agent activity heading shown in summary mode. */
  agentActivity?: string;
  /** Status label for completed tool work. */
  toolCompleted?: string;
  /** Status label for running tool work. */
  toolRunning?: string;
  /** Status label for tool work waiting for approval. */
  toolAwaitingApproval?: string;
  /** Status label for failed tool work. */
  toolFailed?: string;
  /** Helper text explaining that raw internals are hidden. */
  toolDetailsHidden?: string;
  /** Message action label for copying assistant text. */
  copy?: string;
  /** Message action label shown after a successful copy. */
  copied?: string;
  /** Message action label for regenerating the last assistant response. */
  regenerate?: string;
  /** Accessible label for the model picker. */
  model?: string;
  /** Accessible label for the submit button. */
  submit?: string;
  /** Accessible label for the attachment file picker. */
  uploadFiles?: string;
  /** Accessible label for the stop-streaming button. */
  stopResponse?: string;
  /**
   * Inline notice shown when a message couldn't be sent because of rate-limiting
   * (HTTP 429). The user's text is restored to the composer, so the copy should
   * reassure them it isn't lost — e.g. "You're sending too quickly — your message
   * is kept below, wait a moment and try again."
   */
  sendFailedRateLimited?: string;
  /**
   * Inline notice for any other send failure (network / 5xx). Like
   * {@link sendFailedRateLimited}, the text is restored, so reassure the user.
   */
  sendFailedGeneric?: string;
  /** Trace link label in debug mode. */
  trace?: string;
  /** Trace link tooltip in debug mode. */
  viewTrace?: string;
  /**
   * Shown beside a running turn once the server stream goes quiet (no bytes for
   * a few seconds) — e.g. "Waiting for server…". Honest stall cue, not a claim
   * of progress.
   */
  connectionWaiting?: string;
  /**
   * Shown when a running turn's stream has gone quiet past the threshold —
   * e.g. "Still working…". Pairs with the live elapsed timer so the user sees
   * both that we are waiting and for how long.
   */
  connectionStalledLabel?: string;
  /**
   * Shown when the browser reports it is offline (navigator.onLine === false)
   * mid-turn — e.g. "Connection lost — reconnecting…". The honest disconnect cue.
   */
  connectionOfflineLabel?: string;
}

export type ChatbotProcessVisibility = 'hidden' | 'summary' | 'debug';

export type ChatbotSurface = 'card' | 'plain';

export interface ChatbotEnhancedProps extends React.HTMLAttributes<HTMLDivElement> {
  messages?: ChatbotEnhancedMessage[];
  placeholder?: string;
  /**
   * Send handler. Signature kept backwards compatible — `files` is the list
   * of attachments selected via the prompt-input action menu.
   */
  onSendMessage?: (message: string, files?: File[]) => void;
  onClear?: () => void;
  /** Stop the current streaming response */
  onStop?: () => void;
  /** Reload / retry the last assistant message */
  onReload?: () => void;
  /**
   * Carry the stopped turn named by the last answer's turn end on, from where
   * it stopped: the host sends a chat request with `resume: { turnId }` and no
   * new user message, and the rest of the answer streams into the same turn.
   * Absent, no Continue control is drawn.
   */
  onResumeTurn?: (turnId: string) => void;
  /**
   * Called when the user clicks the upgrade / top-up CTA shown for an AI quota
   * refusal (429 from the cloud token guardrail). Hosts typically open the cloud
   * billing/pricing page. When omitted, no CTA button is shown.
   */
  onUpgrade?: () => void;
  /**
   * objectstack#41633 — the next step for a turn the server ended because the
   * AI credit balance ran out (turn end reason `credit_exhausted`): `topUp` on a
   * paid plan, `upgrade` on Free, as the host reads the balance (the console
   * reads `GET /api/v1/ai/usage`). The notice under that answer offers this
   * button through `onUpgrade`; absent or `null`, it offers none — the turn end
   * itself carries no plan, so the verb is never guessed.
   */
  creditAction?: 'upgrade' | 'topUp' | null;
  /** The server's own words for that button, when the balance reading words it. */
  creditActionLabel?: string;
  disabled?: boolean;
  /**
   * Render a static, non-interactive transcript: hides the prompt-input
   * composer entirely so the conversation can be embedded in a public /
   * read-only surface (e.g. a `/s/:token` share page). The detailed tool
   * cards still render — but their action buttons stay hidden because the
   * host passes no `onSendMessage` callback, so the cards degrade to their
   * read-only/summary form.
   */
  readOnly?: boolean;
  /**
   * Draw the member's rating control (thumbs up / down with an optional note)
   * on each finished assistant answer of `conversationId`. Off by default: the
   * host switches it on where the AI service serves the rating routes. Never
   * drawn on a `readOnly` transcript, with no `conversationId`, or on an answer
   * with no `turnId`.
   */
  rateAnswers?: boolean;
  /**
   * The AI service base the rating routes hang off
   * (`{base}/conversations/:id/turns/:turnId/feedback`). Default `/api/v1/ai`.
   */
  answerFeedbackApiBase?: string;
  /**
   * Offer the member's save actions on each finished assistant answer of
   * `conversationId` whose turn ran an object query (a data tool answered a
   * `source` block): "Save question", "Save as my view", and the report and
   * dashboard widget DRAFT actions, which publish nothing. Also draws the
   * composer's "Saved questions" side panel (run again, delete). Off by
   * default: the host switches it on where the AI service serves the
   * saved-question and answer-artifact routes. Never drawn on a `readOnly`
   * transcript, with no `conversationId`, or on an answer with no `turnId`.
   */
  saveAnswers?: boolean;
  /**
   * The AI service base the save routes hang off
   * (`{base}/saved-questions`, `{base}/conversations/:id/turns/:turnId/artifact`).
   * Default `/api/v1/ai`.
   */
  answerSaveApiBase?: string;
  /**
   * The id of the conversation shown. It keys the question card's skip marks
   * in localStorage (`QUESTION_SKIP_STORAGE_PREFIX`), so a question the user
   * skipped stays skipped when the conversation is opened again on this
   * device. Without it a skip holds for the mounted view only. With
   * `rateAnswers`, it is also the conversation the ratings are sent for.
   */
  conversationId?: string;
  /**
   * Whether the assistant is currently generating a response. While it is
   * true a message the user sends is queued until the turn ends.
   */
  isLoading?: boolean;
  /** Current streaming/API error */
  error?: Error;
  /**
   * objectstack#33562 — the text a not-sent `error` gives back to the
   * composer, when the host, not the composer, holds what was not sent: e.g.
   * two messages the host joined into one while it waited to send them. Read
   * once per not-sent error and only into an empty box, like the composer's
   * own text, but restored whichever way it was sent: a suggestion chip the
   * host held comes back too, where the composer alone restores only typed
   * text. Absent = the text the composer last typed and submitted.
   * Not read after a Retry, Regenerate or Continue, which sent no message.
   */
  unsentText?: string;
  showTimestamp?: boolean;
  /**
   * Render avatars beside each message (assistant gets a bot glyph, the user
   * gets their initial / image). Defaults to false to preserve the previous
   * minimal layout for existing callers.
   */
  showAvatars?: boolean;
  userAvatarUrl?: string;
  userAvatarFallback?: string;
  assistantAvatarUrl?: string;
  assistantAvatarFallback?: string;
  /**
   * Hide the internal "clear conversation" strip. Hosts that surface a clear
   * / new-chat control in their own chrome (e.g. a floating panel header) set
   * this to avoid a redundant second header row.
   */
  hideClearBar?: boolean;
  maxHeight?: string;
  /** Kept for back-compat — markdown is now always rendered by streamdown. */
  enableMarkdown?: boolean;
  /** Enable the attachment action menu. */
  enableFileUpload?: boolean;
  /** Comma-separated list (or accept string) forwarded to the file picker. */
  acceptedFileTypes?: string;
  /** Max file size in bytes (default 10 MB). */
  maxFileSize?: number;
  /**
   * Optional suggestion chips rendered on the empty conversation state.
   * Clicking a chip submits the message immediately.
   */
  suggestions?: string[];
  /**
   * objectstack#37862 — the host's own empty conversation, drawn in place of
   * the built-in one (the icon, {@link ChatbotLabels.emptyTitle},
   * {@link ChatbotLabels.emptyDescription} and {@link suggestions}) while the
   * conversation has no message. It gets the two things a suggestion can do:
   * `send` sends the text as a message, as a built-in chip does; `fill` puts
   * the text in the composer and focuses it, sending nothing.
   */
  renderEmptyState?: (actions: {
    send: (text: string) => void;
    fill: (text: string) => void;
  }) => React.ReactNode;
  /**
   * Optional UI string overrides for localization. Each field falls back
   * to its English default, so existing callers keep working unchanged.
   */
  labels?: ChatbotLabels;
  /**
   * Available LLM models for the picker (sourced from
   * `GET /api/v1/ai/models` exposed by `@objectstack/service-ai`).
   */
  models?: ChatbotModelOption[];
  /** Currently selected model id (controlled). */
  selectedModelId?: string;
  /** Fired when the user picks a different model. */
  onModelChange?: (modelId: string) => void;
  /**
   * objectstack#33660 — the used share (0..1) of the environment's AI
   * allowance, as `GET /api/v1/ai/usage` answers it (`pool.fraction`). With it,
   * and a model that carries a `costMultiplier`, the model picker notes the
   * share left and what a costlier model does to it. Absent (usage not served,
   * unmetered, unknown) → the multipliers show alone.
   */
  allowanceUsedFraction?: number;
  /**
   * Optional banner rendered between the message-count strip and the
   * conversation. Used by shell-level UIs (e.g. Studio's assistant status
   * row) without forcing them to fork the whole component.
   */
  headerSlot?: React.ReactNode;
  /**
   * Optional overlay rendered absolute-positioned above the prompt input.
   * Intended for slash-command palettes / inline suggestion popups.
   */
  promptOverlaySlot?: React.ReactNode;
  /**
   * Optional row rendered IN FLOW at the top of the prompt area, directly
   * above the prompt input and inside the prompt's column. Unlike
   * {@link promptOverlaySlot} it takes layout space: the conversation above
   * shrinks to make room, so the row covers neither the input nor the last
   * message (objectui#12978 — the host's standing pending-drafts bar, which
   * used to float over the input's first line). Content that renders nothing
   * takes no space: the row is hidden while it is empty.
   */
  promptHeaderSlot?: React.ReactNode;
  /**
   * Fired on every keystroke in the prompt textarea (forwarded from the
   * AI Elements `PromptInputTextarea`). Lets callers drive a slash-command
   * palette without owning the textarea state.
   */
  onInputChange?: (value: string) => void;
  /**
   * When provided, tool parts in `approval-requested` state render Approve /
   * Deny buttons inside their body. The callback receives the tool's
   * `toolCallId` (use it to look up the AI SDK approval id if different).
   */
  onToolApprove?: (toolCallId: string, approved: boolean, reason?: string) => void;
  /** Label for the approve button (default "Approve"). */
  toolApproveLabel?: string;
  /** Label for the deny button (default "Deny"). */
  toolDenyLabel?: string;
  /** Reason text sent with a denial response (default "User denied the operation"). */
  toolDenyReason?: string;
  /**
   * Client-side overlay for HITL approval outcomes, keyed by `toolCallId`.
   * Driven by `useHitlInChat` (or any caller-owned map). When an entry is
   * present for a tool in `approval-requested` state, the inline buttons are
   * hidden and the configured message renders in their place — giving the
   * operator immediate feedback while the server processes the decision. An
   * `error` entry with `stillPending: true` keeps the buttons under its message.
   */
  toolDecisions?: Record<string, ToolDecisionState>;
  /**
   * cloud#1658 — open the record an `open_record` hand-off points at. A
   * record citation's chip calls it too (ADR-0160 D9), with the `anchor` of
   * the body section it cites when it names one; the host opens the record at
   * that section.
   */
  onOpenRecord?: (handoff: { objectName: string; recordId: string; label?: string; reason?: string; anchor?: string; quote?: string; siblingQuotes?: string[]; context?: string }) => void;
  /**
   * objectstack#31869 — open the list a `/list/OBJECT` link in an answer
   * names: the object, and optionally a view and the Filter panel conditions.
   * The host resolves the app and builds the list address from these values.
   * Absent → a list link keeps the default link-safety dialog.
   */
  onOpenList?: OpenListLink;
  /**
   * Open a Studio review route of the draft review card (a Console path such
   * as `/studio/<package>/data?changes=review`) inside the app, so the live
   * conversation stays. Absent → the card's links are ordinary anchors.
   */
  onOpenReviewLink?: (path: string) => void;
  /**
   * The anchor href for a review route — the router's basename joined to the
   * path — so a new tab or a copied link opens the same page. Absent → the
   * path itself.
   */
  reviewLinkHref?: (path: string) => string;
  /**
   * Publish one draft of the draft review card as the signed-in person,
   * pinned to the version the turn saved (the publish body's `draftVersion`),
   * and report the result (`DraftReviewCard`'s `onPublishDraft`). Absent → the
   * card offers no Publish; every draft is published in Studio.
   */
  onPublishDraft?: (draft: DraftReviewItemParsed) => Promise<DraftReviewPublishResult>;
  /** cloud#1658 — the record hand-off card's title. */
  recordHandoffTitleLabel?: string;
  /** cloud#1658 — the record hand-off card's action label. */
  recordHandoffOpenLabel?: string;
  /**
   * cloud#3565 — "打开完整表单" on a record-write card: the host opens the New
   * form prefilled with the card's values (create) or the record's edit form
   * (update). The pending write is cancelled first, and the card offers no
   * Confirm from then on, even when that cancel fails, so a record saved in the
   * form cannot be written a second time from the card. Absent → the button
   * is disabled.
   */
  onOpenRecordForm?: (write: RecordWrite) => void;
  /** cloud#3565 — the record-write card's title for a create, given the object's label (default "New {object}"). */
  recordWriteCreateTitle?: (objectLabel: string) => string;
  /** cloud#3565 — the record-write card's title for an update, given the object's label (default "Change {object}"). */
  recordWriteUpdateTitle?: (objectLabel: string) => string;
  /** cloud#3565 — the confirm button (default "Confirm"): writes the record as the user. */
  recordWriteConfirmLabel?: string;
  /** cloud#3565 — the open-form button (default "Open the full form"). */
  recordWriteOpenFormLabel?: string;
  /** cloud#3565 — the cancel button (default "Cancel"): nothing is written. */
  recordWriteCancelLabel?: string;
  /** cloud#3565 — the reason stored on a cancelled write (default "Cancelled from the card"). */
  recordWriteCancelReason?: string;
  /** cloud#3565 — the reason stored when the user opens the full form instead (default "Opened the full form instead"). */
  recordWriteOpenFormReason?: string;
  /** cloud#3565 — the label before the fields the server did not include (default "Not included"). */
  recordWriteDroppedLabel?: string;
  /**
   * Why the server left a field out, as a person reads it, from its stable
   * reason code; `undefined` for a code the host has no text for, which then
   * reads as the server's own `detail`, else the code (default: no text).
   */
  recordWriteDropReasonLabel?: (reason: string) => string | undefined;
  /**
   * What a file or image field on the record-write card reads for a file
   * nothing on the card names (default "Attached file") — a fresh attachment
   * the proposal holds only as an id. The raw id is never shown instead.
   */
  recordWriteUnnamedFileLabel?: string;
  /** cloud#3565 — the card's state while the decision is in flight (default "Writing…"). */
  recordWriteSubmittingLabel?: string;
  /** cloud#3565 — the card's state once the record was written (default "Written"). */
  recordWriteWrittenLabel?: string;
  /** cloud#3565 — the card's state once the write was cancelled (default "Cancelled"). */
  recordWriteCancelledLabel?: string;
  /** cloud#3565 — the sample-data cleanup card's title (default "Remove the sample data"). */
  sampleDataCleanupTitleLabel?: string;
  /**
   * cloud#3565 — the sample-data cleanup card's warning that the removal cannot
   * be undone (default "Removed rows cannot be recovered."). Always shown: there
   * is no recycle bin until objectstack#3146 lands.
   */
  sampleDataCleanupIrreversibleLabel?: string;
  /** cloud#3565 — the line for the recorded rows the card does not list (shown when `absent` > 0). */
  sampleDataCleanupAbsentLabel?: (count: number) => string;
  /** cloud#3565 — the line for the recorded rows kept because someone edited them (shown when `edited` > 0). */
  sampleDataCleanupEditedLabel?: (count: number) => string;
  /** objectstack#31025 — the package-removal card's title, given the package's label. */
  packageRemovalTitleLabel?: (packageLabel: string) => string;
  /** objectstack#31025 — an object's row count on the package-removal card. */
  packageRemovalRowsLabel?: (count: number) => string;
  /** objectstack#31025 — what a draft object (no table yet) shows in place of a count. */
  packageRemovalDraftLabel?: string;
  /** objectstack#31025 — what a published object whose rows could not be counted shows in place of a count. */
  packageRemovalRowsUnknownLabel?: string;
  /** objectstack#31025 — the display name of a metadata type in the other-items list (default: the type itself). */
  packageRemovalItemTypeLabel?: (type: string) => string;
  /** objectstack#31025 — the total-rows line. */
  packageRemovalTotalLabel?: (count: number) => string;
  /** objectstack#31025 — the line saying the total is short by the objects that could not be counted (shown when above 0). */
  packageRemovalUncountedLabel?: (count: number) => string;
  /** objectstack#31025 — the destructive line, shown only when the tables are dropped. */
  packageRemovalPermanentLabel?: string;
  /** objectstack#31025 — the line shown when the tables and their records are kept. */
  packageRemovalKeptLabel?: string;
  /** objectstack#31025 — the outcome once the package was removed. */
  packageRemovalRemovedLabel?: string;
  /** objectstack#31025 — the outcome when some items could not be removed, given how many. */
  packageRemovalPartialLabel?: (failed: number) => string;
  /**
   * cloud#1610 — a small chip above the composer naming what the conversation
   * is currently ABOUT (「正在讨论：仪表盘 sales_overview」), so the context the
   * host sends to the agent is visible to the user instead of invisible
   * grounding. Display-only; absent = no chip.
   */
  surfaceContextLabel?: string;
  /**
   * objectui#8219 — the tooltip (`title`) of the {@link surfaceContextLabel}
   * chip. Per objectui#7254, what the chip READS is the display label, and the
   * internal identity (e.g. `dashboard · customer_dashboard`) stays REACHABLE
   * here instead of being printed at the reader. Display-only; ignored when
   * there is no `surfaceContextLabel`; absent = no `title`, as before.
   */
  surfaceContextTitle?: string;
  /**
   * objectstack#37861 — a row drawn INSIDE the input's frame, on its top edge
   * at the start of the line (the right in a right-to-left language): the
   * host's context chip for what the next message carries, such as the
   * record a conversation is about with its own remove control. When given
   * it takes the place of the {@link surfaceContextLabel} chip there.
   * Absent = the frame draws that chip as before.
   */
  promptInputHeaderSlot?: React.ReactNode;
  /**
   * Controls how agent internals are exposed. `summary` keeps end-user chat
   * readable by grouping repeated tool calls and hiding raw args/results.
   * Use `debug` for developer/admin trace views.
   *
   * @default 'summary'
   */
  processVisibility?: ChatbotProcessVisibility;
  /**
   * Visual chrome for the chat surface. `card` keeps the embeddable bordered
   * panel; `plain` removes panel chrome for full-page chat workspaces.
   *
   * @default 'card'
   */
  surface?: ChatbotSurface;
}

/**
 * `decision` says which button the operator pressed, and on an approved
 * `success` `result` is what the dispatcher answered (cloud#3565 — the
 * record-write card draws "written" and the record's link from them; the
 * generic approval strip reads `message` alone, as before).
 *
 * `held`: the confirmation was accepted, but a host policy holds the write
 * for an approval outside the conversation, so nothing has been written yet
 * (the spec's `held` approve outcome). Both cards draw "waiting for
 * approval" for it, never success wording; `result` is what the host
 * answered about the hold.
 *
 * `expired`: the pending action lapsed before the decision reached it (nobody
 * decided it in time, or the proposer lost access; the server answered `409`
 * with `details.reason: 'pending_action_lapsed'`, objectstack#34255). Nothing
 * was written and nobody rejected it, so both cards draw "Expired", never the
 * rejection or the generic conflict error. `decision` is the button that was
 * pressed.
 */
export type ToolDecisionState =
  | {
      state: 'pending';
      message?: string;
      decision?: 'approved' | 'rejected';
      sentence?: ToolDecisionSentence;
    }
  | {
      state: 'success';
      message?: string;
      decision?: 'approved' | 'rejected';
      result?: unknown;
      sentence?: ToolDecisionSentence;
    }
  | { state: 'held'; message?: string; decision?: 'approved'; result?: unknown }
  | { state: 'expired'; message?: string; decision?: 'approved' | 'rejected' }
  | {
      state: 'error';
      message: string;
      decision?: 'approved' | 'rejected';
      /**
       * The server's `error.details.reason` for a refused decision, when it
       * sent one (e.g. `pending_action_session_required`). A card that knows
       * the reason draws its localized sentence in place of `message`.
       */
      reason?: string;
      sentence?: ToolDecisionSentence;
      /**
       * The press failed and the action still waits for a decision: the card
       * says what went wrong and keeps its buttons. Absent → nothing is left
       * to decide here (the approval is spent, or the refusal is final), and
       * the card draws no buttons.
       */
      stillPending?: true;
    };

/**
 * Which of the card's own sentences a decision draws, in the reader's language,
 * in place of `message` (objectstack#44828). `useHitlInChat` names one beside
 * every English `message` it writes itself; a `message` with no `sentence` is
 * somebody's own words (the server's, or a host's) and is drawn as it is.
 *
 * `reason` is what the person typed when they rejected; `status` the HTTP
 * status of a refusal that said nothing, or the status word the card does not
 * know.
 */
export type ToolDecisionSentence =
  | {
      say:
        | 'submitting'
        | 'approving'
        | 'rejecting'
        | 'executed'
        | 'executionFailed'
        | 'noPendingAction'
        | 'failed';
    }
  | { say: 'rejected'; reason?: string }
  | { say: 'approvalFailed' | 'rejectionFailed' | 'unexpectedStatus'; status: string };

export interface ChatbotModelOption {
  id: string;
  label?: string;
  provider?: string;
  /**
   * objectstack#33660 — how much one message on this model draws on the AI
   * allowance, against one on the environment's default model (1). The picker
   * draws it as `×N` beside the label; absent → nothing is drawn.
   */
  costMultiplier?: number;
  /**
   * objectstack#35578 — the display name of the model's tier alone ('Fast'),
   * `AiModelsResponseSchema`'s `tierLabel`. The closed picker shows it in place
   * of `label`; the open list keeps `label`. Absent → the closed picker shows
   * `label`, as before.
   */
  tierLabel?: string;
}

export interface TurnLiveness {
  /** Whole-turn duration in seconds (since the indicator mounted). */
  elapsedSeconds: number;
  /** Seconds since the last real byte arrived from the server. */
  quietSeconds: number;
  /** True while bytes have arrived recently — an *observed* live stream. */
  live: boolean;
}
