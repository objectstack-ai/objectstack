/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The member's rating of one assistant answer: a thumbs up / thumbs down pair
 * on the answer's action bar, and the form a thumb opens, with an optional
 * note. A thumbs-down shows the consent line before anything is sent; the
 * rating leaves only from the form's Send button. The form reads the stored
 * rating once, shows it pressed, and lets the member change or remove it.
 *
 * Mount it keyed by conversation and turn: the stored rating is read once per
 * mount.
 *
 * Render-prop shaped because the thumbs sit inside the answer's hover bar
 * while the form sits under it, and the bar stays visible once the answer is
 * rated or the form is open.
 *
 * @module
 */

import * as React from 'react';
import { Button, Textarea, cn } from '@object-ui/components';
import { useSafeTranslate } from '@object-ui/i18n';
import { SchemaRendererContext, type ApiFetch } from '@object-ui/react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { MessageAction } from '../elements/message';
import {
  ANSWER_FEEDBACK_NOTE_MAX,
  DEFAULT_ANSWER_FEEDBACK_BASE,
  deleteAnswerFeedback,
  getAnswerFeedback,
  setAnswerFeedback,
  type AiAnswerFeedback,
} from './answerFeedback';

type Rating = AiAnswerFeedback['rating'];

export interface AnswerRatingParts {
  /** The two thumbs, for the answer's action bar. */
  thumbs: React.ReactNode;
  /** The note form, drawn under the bar while a thumb is being sent. */
  form: React.ReactNode;
  /** True once the answer is rated or the form is open: the bar stays shown. */
  keepVisible: boolean;
}

export interface AnswerRatingProps {
  conversationId: string;
  turnId: string;
  /** The AI service base the rating routes hang off. Default `/api/v1/ai`. */
  apiBase?: string;
  children: (parts: AnswerRatingParts) => React.ReactNode;
}

export function AnswerRating({
  conversationId,
  turnId,
  apiBase = DEFAULT_ANSWER_FEEDBACK_BASE,
  children,
}: AnswerRatingProps) {
  const tt = useSafeTranslate();
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  const doFetch: ApiFetch = apiFetch ?? fetch;
  // The latest transport, read by the requests below without re-running the
  // stored-rating read when a host hands a new function each render.
  const fetchRef = React.useRef(doFetch);
  React.useEffect(() => {
    fetchRef.current = doFetch;
  }, [doFetch]);

  const [stored, setStored] = React.useState<AiAnswerFeedback | null>(null);
  const [draft, setDraft] = React.useState<Rating | null>(null);
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const noteId = React.useId();

  React.useEffect(() => {
    let live = true;
    getAnswerFeedback(fetchRef.current, apiBase, conversationId, turnId)
      .then((feedback) => {
        if (live) setStored(feedback);
      })
      .catch(() => {
        // An unreadable rating draws the answer unrated; a send still works.
      });
    return () => {
      live = false;
    };
  }, [apiBase, conversationId, turnId]);

  const open = (rating: Rating) => {
    setFailed(false);
    setDraft(rating);
    setNote(stored?.rating === rating ? stored.note ?? '' : '');
  };
  const close = () => {
    setDraft(null);
    setFailed(false);
  };

  const run = async (op: () => Promise<AiAnswerFeedback | null>) => {
    setBusy(true);
    setFailed(false);
    try {
      setStored(await op());
      setDraft(null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const send = () => {
    if (!draft) return;
    const trimmed = note.trim();
    void run(() =>
      setAnswerFeedback(fetchRef.current, apiBase, conversationId, turnId, {
        rating: draft,
        note: trimmed ? trimmed : null,
      }),
    );
  };
  const remove = () => {
    void run(async () => {
      await deleteAnswerFeedback(fetchRef.current, apiBase, conversationId, turnId);
      return null;
    });
  };

  const upLabel = tt('chatbot.answerFeedback.rateUp', 'Good answer');
  const downLabel = tt('chatbot.answerFeedback.rateDown', 'Bad answer');
  const shown: Rating | null = draft ?? stored?.rating ?? null;

  const thumbs = (
    <span role="group" aria-label={tt('chatbot.answerFeedback.groupLabel', 'Rate this answer')} className="inline-flex">
      <MessageAction
        label={upLabel}
        tooltip={upLabel}
        aria-pressed={shown === 'up'}
        data-answer-rating="up"
        onClick={() => open('up')}
        className={cn(shown === 'up' && 'text-foreground')}
      >
        <ThumbsUp className={cn('size-3.5', shown === 'up' && 'fill-current')} />
      </MessageAction>
      <MessageAction
        label={downLabel}
        tooltip={downLabel}
        aria-pressed={shown === 'down'}
        data-answer-rating="down"
        onClick={() => open('down')}
        className={cn(shown === 'down' && 'text-foreground')}
      >
        <ThumbsDown className={cn('size-3.5', shown === 'down' && 'fill-current')} />
      </MessageAction>
    </span>
  );

  const form = draft ? (
    <div
      data-answer-rating-form={draft}
      className="mt-1 flex w-full max-w-md flex-col gap-2 rounded-md border bg-muted/30 p-2 text-sm"
    >
      {draft === 'down' ? (
        <p data-answer-rating-consent className="text-xs text-muted-foreground">
          {tt(
            'chatbot.answerFeedback.consent',
            "A thumbs-down shares this question and your note with your organization's administrators",
          )}
        </p>
      ) : null}
      <label htmlFor={noteId} className="sr-only">
        {tt('chatbot.answerFeedback.noteLabel', 'Note (optional)')}
      </label>
      <Textarea
        id={noteId}
        value={note}
        maxLength={ANSWER_FEEDBACK_NOTE_MAX}
        rows={2}
        placeholder={tt('chatbot.answerFeedback.notePlaceholder', 'Add a note (optional)')}
        onChange={(event) => setNote(event.target.value)}
        disabled={busy}
        className="min-h-0 resize-none text-sm"
      />
      {failed ? (
        <p role="alert" className="text-xs text-destructive">
          {tt('chatbot.answerFeedback.saveFailed', 'Your rating could not be saved. Try again.')}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={send} disabled={busy}>
          {tt('chatbot.answerFeedback.send', 'Send')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={close} disabled={busy}>
          {tt('chatbot.answerFeedback.cancel', 'Cancel')}
        </Button>
        {stored ? (
          <Button type="button" size="sm" variant="ghost" onClick={remove} disabled={busy} className="ms-auto">
            {tt('chatbot.answerFeedback.remove', 'Remove rating')}
          </Button>
        ) : null}
      </div>
    </div>
  ) : null;

  return <>{children({ thumbs, form, keepVisible: Boolean(draft || stored) })}</>;
}
