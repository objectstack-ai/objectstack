/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The Continue control under the conversation's last answer, drawn from the
 * answer's turn end (`TurnEndSchema` in `@objectstack/spec/ai`).
 *
 * The server alone decides whether a stopped turn may be carried on; the chat
 * reads its verdict and offers the control only where it says so. Pressing it
 * hands the turn id to the host, which sends a chat request with
 * `resume: { turnId }` and no new user message, so no user bubble appears and
 * the rest of the answer streams into the same turn.
 */
import * as React from 'react';
import { Button, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { ArrowRightIcon } from 'lucide-react';
import type { ChatbotEnhancedMessage } from './types';

/** The answer that draws Continue, and the turn a resume names. */
export interface ResumableTurn {
  messageId: string;
  turnId: string;
  resumesLeft: number;
}

/**
 * The answer Continue sits under, or `undefined` when none may be carried on.
 *
 * Only the conversation's last message qualifies, and only when it is an
 * answer that has finished streaming and whose turn end says the server would
 * accept a resume with resumes left. A message sent after the answer makes it
 * no longer the last one, so the control goes away with it.
 */
export function resumableTurnOf(messages: readonly ChatbotEnhancedMessage[]): ResumableTurn | undefined {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant' || last.streaming) return undefined;
  const end = last.turnEnd;
  if (!end || !end.resumable || end.resumesLeft < 1) return undefined;
  return { messageId: last.id, turnId: end.turnId, resumesLeft: end.resumesLeft };
}

export interface ContinueTurnButtonProps {
  turn: ResumableTurn;
  /** Sends the resume for `turn.turnId`. */
  onResumeTurn: (turnId: string) => void;
  className?: string;
}

/** Carry the stopped turn on from where it stopped, with how many resumes are left. */
export function ContinueTurnButton({ turn, onResumeTurn, className }: ContinueTurnButtonProps) {
  const { t } = useObjectTranslation();
  const count = turn.resumesLeft;
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)} data-testid="continue-turn">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 gap-1.5"
        title={t('chatbot.continueTurn.hint', { defaultValue: 'Pick up where this answer stopped, keeping what it already read' })}
        onClick={() => onResumeTurn(turn.turnId)}
        data-testid="continue-turn-button"
      >
        {t('chatbot.continueTurn.label', { defaultValue: 'Continue' })}
        <ArrowRightIcon className="size-3.5" aria-hidden />
      </Button>
      <span className="text-xs text-muted-foreground" data-testid="continue-turn-left">
        {t('chatbot.continueTurn.left', { count, defaultValue: count === 1 ? '{{count}} more time' : '{{count}} more times' })}
      </span>
    </div>
  );
}
