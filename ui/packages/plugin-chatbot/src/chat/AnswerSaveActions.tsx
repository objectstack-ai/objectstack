/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Keep one assistant answer: a Save button on the answer's action bar opens a
 * row of save actions under it. "Save question" stores the question with the
 * query the answer ran; "Save as my view" stores the answer's records as the
 * member's own list view; "Save as report draft" and "Add as dashboard widget
 * draft" stage metadata drafts and publish nothing. Every action names the
 * answer's turn and the tool call whose query it keeps; the server builds the
 * result from its stored turn, never from what the chat drew.
 *
 * The two draft actions are offered until the server refuses them with
 * `report_authoring_requires_manage_metadata`; the refusal is shown, and the
 * host hides them from then on (`canAuthorDrafts`).
 *
 * Render-prop shaped, like `AnswerRating`: the Save button sits inside the
 * answer's hover bar while the action row sits under it.
 *
 * @module
 */

import * as React from 'react';
import { Button, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { SchemaRendererContext, type ApiFetch } from '@object-ui/react';
import { Bookmark } from 'lucide-react';
import { MessageAction } from '../elements/message';
import {
  DEFAULT_ANSWER_SAVE_BASE,
  REPORT_AUTHORING_REFUSAL,
  createAnswerArtifact,
  createSavedQuestion,
  isRefusal,
  type AnswerSaveError,
  type CreateAiAnswerArtifactResponse,
} from './answerSave';

/** What a save action keeps the answer as. */
export type AnswerSaveKind = 'question' | 'view' | 'report' | 'widget';

export interface AnswerSaveParts {
  /** The Save button, for the answer's action bar. */
  trigger: React.ReactNode;
  /** The action row and its outcome, drawn under the bar while open. */
  panel: React.ReactNode;
  /** True while the row is open: the bar stays shown. */
  keepVisible: boolean;
}

export interface AnswerSaveActionsProps {
  conversationId: string;
  turnId: string;
  /** The tool call of the turn whose query is kept. */
  toolCallId: string;
  /** The AI service base the save routes hang off. Default `/api/v1/ai`. */
  apiBase?: string;
  /** Offer the report and dashboard widget draft actions. */
  canAuthorDrafts: boolean;
  /** Called once the server refuses draft authoring to the caller. */
  onAuthoringRefused?: () => void;
  children: (parts: AnswerSaveParts) => React.ReactNode;
}

type Outcome =
  | { kind: AnswerSaveKind; ok: true; artifact?: CreateAiAnswerArtifactResponse }
  | { kind: AnswerSaveKind; ok: false; error: AnswerSaveError };

export function AnswerSaveActions({
  conversationId,
  turnId,
  toolCallId,
  apiBase = DEFAULT_ANSWER_SAVE_BASE,
  canAuthorDrafts,
  onAuthoringRefused,
  children,
}: AnswerSaveActionsProps) {
  const { t } = useObjectTranslation();
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  const doFetch: ApiFetch = apiFetch ?? fetch;

  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState<AnswerSaveKind | null>(null);
  const [outcome, setOutcome] = React.useState<Outcome | null>(null);

  const save = async (kind: AnswerSaveKind) => {
    setBusy(kind);
    setOutcome(null);
    try {
      if (kind === 'question') {
        await createSavedQuestion(doFetch, apiBase, { conversationId, turnId, toolCallId });
        setOutcome({ kind, ok: true });
      } else {
        const artifact = await createAnswerArtifact(doFetch, apiBase, conversationId, turnId, {
          kind,
          toolCallId,
        });
        setOutcome({ kind, ok: true, artifact });
      }
    } catch (error) {
      setOutcome({ kind, ok: false, error: error as AnswerSaveError });
      if (isRefusal(error, REPORT_AUTHORING_REFUSAL)) onAuthoringRefused?.();
    } finally {
      setBusy(null);
    }
  };

  const openLabel = t('chatbot.answerSave.open', { defaultValue: 'Save this answer' });
  const trigger = (
    <MessageAction
      label={openLabel}
      tooltip={openLabel}
      aria-expanded={open}
      data-answer-save-trigger
      onClick={() => setOpen((v) => !v)}
      className={cn(open && 'text-foreground')}
    >
      <Bookmark className={cn('size-3.5', open && 'fill-current')} />
    </MessageAction>
  );

  const actions: Array<{ kind: AnswerSaveKind; label: string }> = [
    { kind: 'question', label: t('chatbot.answerSave.saveQuestion', { defaultValue: 'Save question' }) },
    { kind: 'view', label: t('chatbot.answerSave.saveView', { defaultValue: 'Save as my view' }) },
  ];
  if (canAuthorDrafts) {
    actions.push(
      { kind: 'report', label: t('chatbot.answerSave.saveReport', { defaultValue: 'Save as report draft' }) },
      {
        kind: 'widget',
        label: t('chatbot.answerSave.saveWidget', { defaultValue: 'Add as dashboard widget draft' }),
      },
    );
  }

  const panel = open ? (
    <div
      role="group"
      aria-label={openLabel}
      data-answer-save-panel
      className="mt-1 flex w-full max-w-md flex-col gap-2 rounded-md border bg-muted/30 p-2 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        {actions.map(({ kind, label }) => (
          <Button
            key={kind}
            type="button"
            size="sm"
            variant="outline"
            data-answer-save={kind}
            disabled={busy !== null}
            onClick={() => void save(kind)}
          >
            {label}
          </Button>
        ))}
      </div>
      {canAuthorDrafts ? (
        <p data-answer-save-drafts-note className="text-xs text-muted-foreground">
          {t('chatbot.answerSave.draftsNote', {
            defaultValue: 'Report and dashboard widget results are saved as drafts. Nothing is published from the chat.',
          })}
        </p>
      ) : null}
      {outcome ? <OutcomeLine outcome={outcome} /> : null}
    </div>
  ) : null;

  return <>{children({ trigger, panel, keepVisible: open })}</>;
}

function draftNames(artifact: CreateAiAnswerArtifactResponse | undefined): string {
  if (!artifact || artifact.kind === 'view') return '';
  return artifact.drafts.map((draft) => draft.name).join(', ');
}

function OutcomeLine({ outcome }: { outcome: Outcome }) {
  const { t } = useObjectTranslation();
  if (!outcome.ok) {
    const { error } = outcome;
    const text =
      error.reason === REPORT_AUTHORING_REFUSAL
        ? t('chatbot.answerSave.refusedManageMetadata', {
            defaultValue: 'Saving report and dashboard drafts needs permission to manage metadata.',
          })
        : error.serverMessage ??
          t('chatbot.answerSave.failed', { defaultValue: 'This answer could not be saved. Try again.' });
    return (
      <p role="alert" data-answer-save-refusal={error.reason ?? ''} className="text-xs text-destructive">
        {text}
      </p>
    );
  }
  const { artifact } = outcome;
  let text: string;
  switch (outcome.kind) {
    case 'question':
      text = t('chatbot.answerSave.savedQuestion', {
        defaultValue: 'Question saved. Find it under Saved questions.',
      });
      break;
    case 'view':
      text = t('chatbot.answerSave.savedView', {
        label: artifact?.kind === 'view' ? artifact.view.label : '',
        defaultValue: 'Saved as your view "{{label}}".',
      });
      break;
    case 'report':
      text = t('chatbot.answerSave.savedReport', {
        names: draftNames(artifact),
        defaultValue: 'Report draft saved ({{names}}). It is not published.',
      });
      break;
    case 'widget':
      text = t('chatbot.answerSave.savedWidget', {
        names: draftNames(artifact),
        defaultValue: 'Dashboard widget draft saved ({{names}}). It is not published.',
      });
      break;
  }
  return (
    <p role="status" data-answer-save-done={outcome.kind} className="text-xs text-muted-foreground">
      {text}
    </p>
  );
}
