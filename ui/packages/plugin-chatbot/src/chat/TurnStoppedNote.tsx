/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The Stopped note under the last message of a turn the person stopped
 * (objectstack#40047). Drawn only on the server's word (see `stopTurn.ts`),
 * so it never claims a stop the server did not take. It says that what the
 * turn already wrote stays written: a stop ends the turn, it undoes nothing.
 */
import * as React from 'react';
import { cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { CircleStopIcon } from 'lucide-react';

export interface TurnStoppedNoteProps {
  className?: string;
}

/** "Stopped", with the note that changes already made are not undone. */
export function TurnStoppedNote({ className }: TurnStoppedNoteProps) {
  const { t } = useObjectTranslation();
  return (
    <div
      className={cn('flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground', className)}
      data-testid="turn-stopped"
    >
      <CircleStopIcon className="size-3.5" aria-hidden />
      <span className="font-medium" data-testid="turn-stopped-label">
        {t('chatbot.turnStopped.label', { defaultValue: 'Stopped' })}
      </span>
      <span data-testid="turn-stopped-note">
        {t('chatbot.turnStopped.note', { defaultValue: 'Changes already made are not undone.' })}
      </span>
    </div>
  );
}
