/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The conversation window (`ConversationWindowSchema`, `@objectstack/spec/ai`):
 * from which message on the assistant sees the conversation directly. The chat
 * draws one line above that message.
 *
 * A conversation has ONE window, and the newest turn that ran decides it, so it
 * is held for the conversation, never on a message. Two sources say it: a turn's
 * stream (the `data-conversation-window` part and the turn end) and the host's
 * read of the conversation ({@link ConversationRead}). The store can be behind
 * the stream, most of all after a Stop, so {@link windowInForce} keeps what the
 * stream said until a read holds that turn's end, and {@link markWindowStart}
 * puts the window on one message.
 */
import * as React from 'react';
import { cn } from '@object-ui/components';
import { useSafeTranslate } from '@object-ui/i18n';
import type { ConversationWindow, TurnEndParsed } from '@objectstack/spec/ai';
import {
  CONVERSATION_WINDOW_PART_TYPE,
  ConversationWindowSchema,
  TURN_END_PART_TYPE,
  TurnEndSchema,
} from '@objectstack/spec/ai';
import { extractTurnEnd } from '../mapMessages';
import type { ChatbotEnhancedMessage } from './types';

/**
 * The host's last read of the conversation, `GET /api/v1/ai/conversations/:id`.
 * Pass what that route answered; the create, update and list routes leave the
 * window out, and their answers say nothing about it.
 */
export interface ConversationRead {
  /** The answer's `conversationWindow`, as it came. It is parsed here on its own, so a bad one costs the line only. */
  conversationWindow?: unknown;
  /**
   * The answer's stored rows. Their `turnEnd` says which turns the store holds
   * to the end: after a turn streamed here said its window, a read without that
   * turn's end does not replace it. They also find the drawn message when the
   * window names a row by the store's id and the thread still holds the message
   * under the id this client gave it.
   */
  messages?: ReadonlyArray<{ id?: string; role?: string; turnId?: string | null; turnEnd?: unknown }>;
  /** `Date.now()` when the read was SENT: a read sent before a turn said its window is older than that turn. */
  readAt: number;
}

/** The turn a chat request runs. */
export interface SentTurn {
  turnId: string | null;
  /** The turn end the thread ended on as it was sent. A resume runs that same turn on, and gives it a new end. */
  lastEnd?: TurnEndParsed;
}

/** What the turns streamed in this chat last said about the window. */
export interface StreamedWindow {
  window: ConversationWindow | undefined;
  /** When they said it, on the clock of {@link ConversationRead.readAt}. */
  at: number;
  /** The last request said its window and has sent no turn end yet. */
  open: boolean;
  /** The turn that said it, then the turns sent since, which said nothing. */
  turns: readonly SentTurn[];
}

/** The window, or `undefined` for none and for one the schema refuses. */
function parseWindow(value: unknown): ConversationWindow | undefined {
  const parsed = ConversationWindowSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/**
 * What the turns say after one more streamed data part. A window part replaces
 * the earlier window. A turn end that is not `stopped` says the turn ran: with
 * no window part before it the turn cut nothing, and the earlier window goes
 * away. A `stopped` turn end says nothing ran, and a turn end the schema
 * refuses says nothing: both leave the window as it was.
 */
export function afterStreamedPart(
  said: StreamedWindow | null,
  part: { type: string; data?: unknown },
  now: number,
  turn: SentTurn,
): StreamedWindow | null {
  if (part.type === CONVERSATION_WINDOW_PART_TYPE) {
    return { window: parseWindow(part.data), at: now, open: true, turns: [turn] };
  }
  if (part.type !== TURN_END_PART_TYPE) return said;
  const end = TurnEndSchema.safeParse(part.data);
  if (!end.success) return said;
  if (said?.open) return { ...said, at: now, open: false };
  return end.data.stopped ? said : { window: undefined, at: now, open: false, turns: [turn] };
}

/** Holds {@link StreamedWindow} for one chat. */
export function useStreamedWindow(): {
  said: StreamedWindow | null;
  /** Call as each request is sent, with its turn: the turn before it has said what it will say. */
  recordSent: (turn: SentTurn) => void;
  /** Pass as `useChat({ onData })`, which hears the live stream only, never a restored message. */
  onData: (part: { type: string; data?: unknown }) => void;
} {
  const [said, setSaid] = React.useState<StreamedWindow | null>(null);
  const sentRef = React.useRef<SentTurn>({ turnId: null });
  const recordSent = React.useCallback((turn: SentTurn) => {
    sentRef.current = turn;
    setSaid((prev) => prev && { ...prev, open: false, turns: [...prev.turns, turn] });
  }, []);
  const onData = React.useCallback((part: { type: string; data?: unknown }) => {
    const now = Date.now();
    const turn = sentRef.current;
    setSaid((prev) => afterStreamedPart(prev, part, now, turn));
  }, []);
  return { said, recordSent, onData };
}

/**
 * Whether a read holds a turn to its end: one of the turn's rows carries the
 * end, and it is not the one the turn had before this request ran it on. A row
 * alone says less, because the person's message is stored when the turn starts,
 * and the answer is no sign either, because a stopped turn often stores none.
 * The end is read as a reload reads it, through `extractTurnEnd`.
 */
function holdsTurnEnd(rows: ConversationRead['messages'], { turnId, lastEnd }: SentTurn): boolean {
  if (!turnId) return false;
  const ends = (rows ?? [])
    .filter((row) => row.turnId === turnId && row.turnEnd)
    .map((row) => ({ type: TURN_END_PART_TYPE, data: row.turnEnd }));
  const end = extractTurnEnd(ends);
  return end !== undefined && JSON.stringify(end) !== JSON.stringify(lastEnd);
}

/**
 * The window that counts now. What a turn streamed here said stands until the
 * conversation was read since and that read holds the end of that turn, or of
 * one sent after it; then the read decides. A read that never does (its rows
 * name no turn, or carry no turn end) leaves the stream's word, the newest one
 * there is, until the next turn says it anew or the chat is mounted again.
 */
export function windowInForce(
  said: StreamedWindow | null,
  read: ConversationRead | undefined,
): { window: ConversationWindow | undefined; rows?: ConversationRead['messages'] } {
  if (said && (!read || read.readAt < said.at || !said.turns.some((turn) => holdsTurnEnd(read.messages, turn)))) {
    return { window: said.window };
  }
  return { window: parseWindow(read?.conversationWindow), rows: read?.messages };
}

/**
 * Put the window's start on the one message it names, or on none. The id is a
 * message's own id, or the id of a stored row the message was folded from
 * (`rowIds`, by message id). A turn is known by one more pair of names: the id
 * this client gave the person's message IS the turn's id, and the store gives
 * its rows ids of their own beside it.
 */
export function markWindowStart<M extends Pick<ChatbotEnhancedMessage, 'id' | 'role' | 'turnId' | 'windowStart'>>(
  messages: M[],
  { window, rows }: ReturnType<typeof windowInForce>,
  rowIds: ReadonlyMap<string, readonly string[]>,
): M[] {
  if (!window) return messages;
  const id = window.firstMessageId;
  let at = messages.findIndex((m) => m.id === id || rowIds.get(m.id)?.includes(id));
  if (at < 0) at = messages.findIndex((m) => m.role === 'user' && m.turnId === id);
  if (at < 0) {
    const row = rows?.find((r) => r.id === id);
    if (row?.turnId) {
      at = messages.findIndex((m) => m.turnId === row.turnId && (m.role === 'user') === (row.role === 'user'));
    }
  }
  return at < 0 ? messages : messages.map((m, i) => (i === at ? { ...m, windowStart: true } : m));
}

/** Split `rowIds` off messages on their way into the chat store, which sends every key it holds with each turn. */
export function takeRowIds<M extends { id: string }>(
  messages: readonly M[],
): { messages: M[]; rowIds: ReadonlyMap<string, readonly string[]> } {
  const rowIds = new Map<string, readonly string[]>();
  const kept = messages.map((message) => {
    if (!('rowIds' in message)) return message;
    const { rowIds: ids, ...rest } = message as M & { rowIds?: unknown };
    if (Array.isArray(ids)) rowIds.set(message.id, ids.filter((id): id is string => typeof id === 'string'));
    return rest as unknown as M;
  });
  return { messages: kept, rowIds };
}

/**
 * The line above the first message the assistant sees directly. A separator's
 * content is not read out, so the sentence is its name as well.
 */
export function ConversationWindowLine({ className }: { className?: string }) {
  const tt = useSafeTranslate();
  const text = tt(
    'chatbot.conversationWindow.start',
    'The assistant sees the conversation from here on, and looks up earlier parts when needed',
  );
  return (
    <div
      role="separator"
      aria-label={text}
      data-testid="conversation-window-start"
      className={cn('flex w-full items-center gap-3 text-xs text-muted-foreground', className)}
    >
      <span className="h-px min-w-4 flex-1 bg-border" />
      <span className="max-w-[80%] text-balance text-center">{text}</span>
      <span className="h-px min-w-4 flex-1 bg-border" />
    </div>
  );
}
