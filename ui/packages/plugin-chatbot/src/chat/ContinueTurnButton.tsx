/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
import type { ResumableTurn } from './resumableTurn';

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
