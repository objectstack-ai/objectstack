// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Persisted / cached conversation history → the messages `<ChatbotEnhanced>`
 * renders. Split out of `AiChatPage.tsx` move-only (objectstack#37730).
 */

import {
  detectRecordHandoff,
  detectRecordWrite,
  detectAnswerSource,
  detectSampleDataCleanup,
  detectPackageRemoval,
  storedAnswerData,
  type ChatbotEnhancedToolInvocation,
  // The ENHANCED message shape — the one `<ChatbotEnhanced>` renders and the
  // one this file actually produces (`toolInvocations`, `charts`).
  //
  // `ChatbotEnhancedMessage` is the plugin's one name for its RUNTIME
  // chat-message contract, not an alias of anything. The plugin root publishes
  // no `ChatMessage` at all, so the bare name means only the `@object-ui/types`
  // AUTHORING contract (objectui#6349, batch 5). The `as ChatMessage` below is
  // a local rename only; this file never imports the authoring type.
  // History: the barrel once DECLARED a second, minimal `ChatMessage` of its
  // own (id/role/content/timestamp/avatar only) and the natural name resolved
  // to it, which is how this file once could not read `toolInvocations` off
  // its own function's return (objectui#4040; retired in objectui#4383 / PR
  // #4400). Pinned in the plugin's `chat-message-contract.test.ts`.
  type ChatbotEnhancedMessage as ChatMessage,
} from '@object-ui/plugin-chatbot';
import {
  detectPendingApproval,
  extractFileAttachments,
  extractLocalAttachments,
  extractModelNote,
  extractTables,
  isModelNotePart,
  TABLE_PART_TYPE,
} from '@object-ui/plugin-chatbot/core';
import type { HydratedUIMessage, HydratedUIMessagePart } from '../../hooks/useChatConversation.js';

function partString(part: HydratedUIMessagePart, key: string): string | undefined {
  const value = part[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * The AI SDK approval envelope as the server persisted it on a tool part.
 *
 * `HydratedUIMessagePart` is an open record, so the envelope is REACHABLE here
 * but unverified. This narrows it to the declared shape and drops what does not
 * match rather than asserting a cast: `id` is the envelope's only required
 * member, so a value without a usable one is not an envelope at all.
 */
function partApproval(
  part: HydratedUIMessagePart,
): NonNullable<ChatbotEnhancedToolInvocation['approval']> | undefined {
  const raw = part.approval;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const envelope = raw as Record<string, unknown>;
  const id = envelope.id;
  if (typeof id !== 'string' || id.length === 0) return undefined;
  return {
    id,
    ...(typeof envelope.approved === 'boolean' ? { approved: envelope.approved } : {}),
    ...(typeof envelope.reason === 'string' ? { reason: envelope.reason } : {}),
    ...(typeof envelope.isAutomatic === 'boolean' ? { isAutomatic: envelope.isAutomatic } : {}),
    ...(typeof envelope.signature === 'string' ? { signature: envelope.signature } : {}),
  };
}

function partToolState(part: HydratedUIMessagePart): ChatbotEnhancedToolInvocation['state'] | undefined {
  const state = partString(part, 'state');
  switch (state) {
    // Hydrated history is never a live stream: the turn that drove these
    // tools has ENDED, so a dangling mid-stream state means the terminal
    // state was never snapshotted server-side — promote to Completed or a
    // reloaded conversation shows every tool "Running" forever (the
    // same incident mapMessages fixed for the floating-chat path).
    case 'input-streaming':
    case 'input-available':
      return 'output-available';
    case 'approval-requested':
    case 'approval-responded':
    case 'output-available':
    case 'output-error':
    case 'output-denied':
      return state;
    default:
      // No state at all: server-side conversations persist ModelMessage
      // `tool-call` content entries, which carry no UI state — contentToParts
      // passes them through as `tool-call` parts verbatim. In hydrated
      // history that turn has ended too, so stateless ≡ completed; returning
      // undefined here leaves the invocation state-less and the chip renders
      // "Running" forever (the live-verified gap left by the first fix).
      return 'output-available';
  }
}

/** Exported for tests — maps persisted/cached history to renderable messages. */
export function hydratedMessagesToChatMessages(messages: HydratedUIMessage[]): ChatMessage[] {
  return tablesOnTurnAnswer(citationsOnTurnAnswer(mapHydratedMessages(messages)));
}

/**
 * A turn is stored as several assistant rows (each tool round, then the
 * answer), and the `cite_records` result rides the row that called it. The
 * chips belong under the turn's answer, as on the live stream, where the part
 * arrives at the turn's end: a turn's citations move to its last assistant
 * message, unless that message carries its own.
 */
function citationsOnTurnAnswer(mapped: ChatMessage[]): ChatMessage[] {
  const out = mapped.map((m) => ({ ...m }));
  let carried: ChatMessage['recordCitations'] | undefined;
  for (let i = 0; i < out.length; i++) {
    const m = out[i] as ChatMessage & { recordCitations?: ChatMessage['recordCitations'] };
    if (m.role === 'user') {
      carried = undefined;
      continue;
    }
    if (m.role !== 'assistant') continue;
    if (m.recordCitations) carried = m.recordCitations;
    const next = out.slice(i + 1).find((n) => n.role === 'assistant' || n.role === 'user');
    const lastOfTurn = !next || next.role === 'user';
    if (!lastOfTurn && m.recordCitations) {
      delete m.recordCitations;
    } else if (lastOfTurn && !m.recordCitations && carried) {
      m.recordCitations = carried;
    }
  }
  return out;
}

/**
 * objectstack#43425 — the turn's live result tables, all under its answer. The
 * live stream draws them after the turn's last text; a turn stored as several
 * assistant messages has each on the round that called the tool. They move to
 * the turn's last assistant message, read together as one message's parts, so
 * rounds that show the same records are one table (`extractTables`).
 *
 * A round whose tables moved also lets go of the `table` its result carries:
 * `useObjectChat` maps the restored messages again, and the reader would find
 * the table there a second time.
 */
function tablesOnTurnAnswer(mapped: ChatMessage[]): ChatMessage[] {
  const out = [...mapped];
  let turn: number[] = [];
  const closeTurn = () => {
    const answer = turn.pop();
    const rounds = turn.filter((i) => out[i].tables);
    turn = [];
    if (answer === undefined || rounds.length === 0) return;
    const read = [...rounds, answer].flatMap((i) => out[i].tables ?? []);
    out[answer] = { ...out[answer], tables: extractTables(read.map((data) => ({ type: TABLE_PART_TYPE, data }))) };
    for (const i of rounds) {
      const { tables: _moved, ...round } = out[i];
      out[i] = {
        ...round,
        toolInvocations: round.toolInvocations?.map((tool) =>
          extractTables([{ type: `tool-${tool.toolName}`, output: tool.result }])
            ? { ...tool, result: withoutTable(tool.result) }
            : tool,
        ),
      };
    }
  };
  out.forEach((message, i) => {
    if (message.role === 'user') closeTurn();
    else if (message.role === 'assistant') turn.push(i);
  });
  closeTurn();
  return out;
}

/** A tool result without its `table` key, in the form it was stored in: an object, its JSON, or that JSON in a text output. */
function withoutTable(result: unknown): unknown {
  if (typeof result === 'string') return JSON.stringify(withoutTable(JSON.parse(result)));
  const { table: _moved, ...rest } = result as Record<string, unknown>;
  return rest.type === 'text' && 'value' in rest ? { ...rest, value: withoutTable(rest.value) } : rest;
}

function mapHydratedMessages(messages: HydratedUIMessage[]): ChatMessage[] {
  return messages.map((message) => {
    const toolInvocations: ChatbotEnhancedToolInvocation[] = [];
    // objectstack#39249 — a text part marked as the model note is sent to the
    // agent, never drawn: it is not the message's content.
    const content = message.parts
      .filter((part) => part.type === 'text' && !isModelNotePart(part))
      .map((part) => part.text ?? '')
      .join('');
    // objectstack#39249 — what a user turn carries besides its words, lifted
    // as the live mapper lifts it, so a reloaded bubble draws its files and
    // the restored turn is sent to the agent again as it was first sent.
    const attachments = message.role === 'user' ? extractFileAttachments(message.parts) : [];
    const localAttachments = message.role === 'user' ? extractLocalAttachments(message.parts) : [];
    const modelNote = message.role === 'user' ? extractModelNote(message.parts) : undefined;

    if (message.role === 'assistant') {
      for (const part of message.parts) {
        if (!part.type.startsWith('tool-')) continue;
        const toolName = partString(part, 'toolName') ?? part.type.slice('tool-'.length);
        const toolCallId = partString(part, 'toolCallId') ?? `${message.id}-${toolName}`;
        const state = partToolState(part);
        // The tool RESULT (merged onto the call part by toUIMessages from the
        // separate `tool` row) carries the structured envelopes the cards read.
        // Each is lifted here as the live floating-chat mapper
        // (extractToolInvocations) lifts it, so a card survives a reload or a
        // cache restore.
        const result =
          (part as { output?: unknown }).output ?? (part as { result?: unknown }).result;
        const recordHandoff = detectRecordHandoff(result);
        // cloud#3565 — the record-write card rides the pending approval the
        // id below is lifted from; it must survive a reload like the rest.
        const recordWrite = detectRecordWrite(result);
        // objectstack#31868 — the data tools' `source` block, drawn as the
        // turn's "How this was computed" block; lifted here as the live mapper
        // lifts it, so the block survives a reload or a cache restore.
        const answerSource = detectAnswerSource(result);
        const sampleDataCleanup = detectSampleDataCleanup(result);
        const packageRemoval = detectPackageRemoval(result);
        // objectui#8442 — the two halves of an actionable approval, dropped
        // here until now, and they arrive from DIFFERENT places:
        //   * the AI SDK's `approval` envelope rides the persisted PART (the
        //     SDK's tool-part union requires it alongside the three approval
        //     states this mapper already carries through);
        //   * the ObjectStack `pendingActionId` rides the tool RESULT and is
        //     never persisted as a part key, so it is derived with the same
        //     detector the live mapper uses — one parse, so the hydrated path
        //     cannot disagree with the live one about the same envelope.
        // Without the id, `useHitlInChat` never indexes the invocation and the
        // operator's Approve / Reject has nothing to call.
        const approval = partApproval(part);
        // objectui#9232 — the envelope still decides wherever it has anything
        // to say; the part key is only consulted when it does not. That order
        // is what keeps this a single contract rather than two dialects: on the
        // SERVER path the id exists only inside the result, so `??` never
        // reaches its right-hand side and this line behaves exactly as
        // objectui#8442 left it. The fallback exists for the CACHE path, where
        // `output` holds one envelope and a turn carrying both another envelope
        // and a pending approval has to put that envelope there — leaving the part key as
        // the only place the id can ride. `sanitizeChatMessagesForCache` is the
        // only writer of that key.
        const pendingActionId =
          detectPendingApproval(result)?.pendingActionId ?? partString(part, 'pendingActionId');
        toolInvocations.push({
          toolCallId,
          toolName,
          ...(state ? { state } : {}),
          ...(result !== undefined ? { result } : {}),
          ...(approval ? { approval } : {}),
          ...(pendingActionId ? { pendingActionId } : {}),
          ...(recordHandoff ? { recordHandoff } : {}),
          ...(recordWrite ? { recordWrite } : {}),
          ...(answerSource ? { answerSource } : {}),
          ...(sampleDataCleanup ? { sampleDataCleanup } : {}),
          ...(packageRemoval ? { packageRemoval } : {}),
          ...(part.errorText ? { errorText: String(part.errorText) } : {}),
        });
      }
    }

    // objectstack#25908 — the answer's charts, read off the `data-chart`
    // parts the cache wrote or the `visualize_data` results the server
    // persisted, each at the offset into `content` where its part sat. The
    // live stream's chart part is never stored, so this is the only way a
    // chart survives a reload.
    // objectstack#37487 — with every other kept data part
    // (`STORED_ANSWER_DATA_PARTS`): the persisted, already-verified
    // `data-record-citations` list, drawn again as chips, never re-verified.
    // objectstack#38609 — and the turn end the server stored with the turn's
    // last answer, so Continue is offered again after a reload.
    // objectstack#40047 — a turn stopped before any round was stored keeps
    // its end on the person's own message: read there too, so the turn is
    // labelled Stopped after a reload. Continue is drawn only under an answer.
    // objectstack#40182 — and the answer's live result tables: their QUERIES
    // only, so each table reads its rows afresh, as the viewer, when drawn.
    // objectstack#43425 — off the cache's `data-table` parts, or the
    // `query_records` results the server persisted.
    const { charts, recordCitations, turnEnd, tables } =
      message.role === 'assistant'
        ? storedAnswerData(message.parts)
        : message.role === 'user'
          ? { turnEnd: storedAnswerData(message.parts).turnEnd }
          : {};

    return {
      id: message.id,
      role: message.role,
      content,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(localAttachments.length > 0 ? { localAttachments } : {}),
      ...(modelNote ? { modelNote } : {}),
      ...(toolInvocations.length > 0 ? { toolInvocations } : {}),
      ...(charts ? { charts } : {}),
      ...(recordCitations ? { recordCitations } : {}),
      ...(tables ? { tables } : {}),
      ...(turnEnd ? { turnEnd } : {}),
      // The turn the server stamped, which the answer's rating addresses.
      ...(message.turnId !== undefined ? { turnId: message.turnId } : {}),
      // The other stored rows folded into it, any of which the window may name.
      ...(message.rowIds ? { rowIds: message.rowIds } : {}),
    };
  });
}

export function firstUserMessageText(messages: HydratedUIMessage[]): string | undefined {
  const message = messages.find((item) => item.role === 'user');
  const text = message?.parts
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('')
    .trim();
  return text || undefined;
}
