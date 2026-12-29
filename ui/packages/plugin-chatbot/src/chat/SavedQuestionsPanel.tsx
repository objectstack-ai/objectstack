/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The member's saved questions, in a side panel the composer opens: each one
 * can be run again (the stored query, as the caller, under their current
 * permissions; the fresh result is drawn under it) or deleted. The list is
 * read each time the panel opens, so a question saved from an answer a moment
 * ago is in it.
 *
 * @module
 */

import * as React from 'react';
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { SchemaRendererContext, type ApiFetch } from '@object-ui/react';
import { BookmarkCheck, Loader2, Play, Trash2 } from 'lucide-react';
import { SavedRunResult } from './SavedRunResult';
import {
  DEFAULT_ANSWER_SAVE_BASE,
  deleteSavedQuestion,
  listSavedQuestions,
  runSavedQuestion,
  type AiSavedQuestion,
  type AnswerSaveError,
  type RunAiSavedQuestionResponse,
} from './answerSave';

/** The run refusal of a question saved without a query (409). */
const NO_QUERY_REFUSAL = 'saved_question_has_no_query';

export interface SavedQuestionsPanelProps {
  /** The AI service base the saved-question routes hang off. Default `/api/v1/ai`. */
  apiBase?: string;
}

type RunState =
  | { state: 'running' }
  | { state: 'done'; result: RunAiSavedQuestionResponse }
  | { state: 'failed'; error: AnswerSaveError };

type ListState =
  | { state: 'loading' }
  | { state: 'loaded'; questions: AiSavedQuestion[] }
  | { state: 'failed' };

export function SavedQuestionsPanel({ apiBase = DEFAULT_ANSWER_SAVE_BASE }: SavedQuestionsPanelProps) {
  const { t } = useObjectTranslation();
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  const doFetch: ApiFetch = apiFetch ?? fetch;
  // The latest transport, read by the list read below without re-running it
  // when a host hands a new function each render.
  const fetchRef = React.useRef(doFetch);
  React.useEffect(() => {
    fetchRef.current = doFetch;
  }, [doFetch]);

  const [open, setOpen] = React.useState(false);
  const [list, setList] = React.useState<ListState>({ state: 'loading' });
  const [runs, setRuns] = React.useState<Record<string, RunState>>({});
  const [deleting, setDeleting] = React.useState<string | null>(null);
  const [deleteFailed, setDeleteFailed] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    setList({ state: 'loading' });
    setRuns({});
    setDeleteFailed(null);
    listSavedQuestions(fetchRef.current, apiBase)
      .then((questions) => {
        if (live) setList({ state: 'loaded', questions });
      })
      .catch(() => {
        if (live) setList({ state: 'failed' });
      });
    return () => {
      live = false;
    };
  }, [open, apiBase]);

  const run = async (id: string) => {
    setRuns((prev) => ({ ...prev, [id]: { state: 'running' } }));
    try {
      const result = await runSavedQuestion(fetchRef.current, apiBase, id);
      setRuns((prev) => ({ ...prev, [id]: { state: 'done', result } }));
    } catch (error) {
      setRuns((prev) => ({ ...prev, [id]: { state: 'failed', error: error as AnswerSaveError } }));
    }
  };

  const remove = async (id: string) => {
    setDeleting(id);
    setDeleteFailed(null);
    try {
      await deleteSavedQuestion(fetchRef.current, apiBase, id);
      setList((prev) =>
        prev.state === 'loaded' ? { state: 'loaded', questions: prev.questions.filter((q) => q.id !== id) } : prev,
      );
    } catch {
      setDeleteFailed(id);
    } finally {
      setDeleting(null);
    }
  };

  const title = t('chatbot.savedQuestions.title', { defaultValue: 'Saved questions' });
  const runLabel = t('chatbot.savedQuestions.run', { defaultValue: 'Run' });
  const deleteLabel = t('chatbot.savedQuestions.delete', { defaultValue: 'Delete' });

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 shrink-0 px-2 text-muted-foreground"
          aria-label={title}
          title={title}
          data-testid="saved-questions-open"
        >
          <BookmarkCheck className="size-4" />
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="flex w-full flex-col gap-4 sm:max-w-md" data-testid="saved-questions-panel">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {t('chatbot.savedQuestions.description', {
              defaultValue: 'Questions you saved from answers. Run one to see a fresh result.',
            })}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {list.state === 'loading' ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t('chatbot.savedQuestions.loading', { defaultValue: 'Loading saved questions…' })}
            </p>
          ) : list.state === 'failed' ? (
            <p role="alert" className="text-sm text-destructive">
              {t('chatbot.savedQuestions.loadFailed', { defaultValue: 'Saved questions could not be loaded.' })}
            </p>
          ) : list.questions.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="saved-questions-empty">
              {t('chatbot.savedQuestions.empty', {
                defaultValue: 'No saved questions yet. Save one from an answer.',
              })}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {list.questions.map((question) => {
                const runState = runs[question.id];
                return (
                  <li
                    key={question.id}
                    data-saved-question={question.id}
                    className="flex flex-col gap-2 rounded-md border p-3 text-sm"
                  >
                    <p className="break-words font-medium text-foreground">{question.question}</p>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`${runLabel}: ${question.question}`}
                        data-saved-question-run
                        disabled={runState?.state === 'running'}
                        onClick={() => void run(question.id)}
                      >
                        {runState?.state === 'running' ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Play className="size-3.5" />
                        )}
                        {runLabel}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`${deleteLabel}: ${question.question}`}
                        data-saved-question-delete
                        disabled={deleting === question.id}
                        onClick={() => void remove(question.id)}
                      >
                        <Trash2 className="size-3.5" />
                        {deleteLabel}
                      </Button>
                    </div>
                    {deleteFailed === question.id ? (
                      <p role="alert" className="text-xs text-destructive">
                        {t('chatbot.savedQuestions.deleteFailed', {
                          defaultValue: 'The question could not be deleted. Try again.',
                        })}
                      </p>
                    ) : null}
                    {runState?.state === 'failed' ? (
                      <p
                        role="alert"
                        data-saved-question-refusal={runState.error.reason ?? ''}
                        className="text-xs text-destructive"
                      >
                        {runState.error.reason === NO_QUERY_REFUSAL
                          ? t('chatbot.savedQuestions.noQuery', {
                              defaultValue: 'This question was saved without a query, so it cannot be run again.',
                            })
                          : runState.error.serverMessage ??
                            t('chatbot.savedQuestions.runFailed', {
                              defaultValue: 'The question could not be run again. Try again.',
                            })}
                      </p>
                    ) : null}
                    {runState?.state === 'done' ? (
                      <div data-saved-question-result className="overflow-x-auto rounded-md bg-muted/30">
                        <SavedRunResult result={runState.result.result} />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
