// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The design mode's bar (objectstack#36362): 「Design mode」 at its left
 * (objectstack#36758: the word its door in the app menu reads),
 * 「Cancel」 and 「Save」 at its right, and nothing else (no app name, no
 * explanation). `ConsoleLayout` draws it in the app shell's
 * top slot, across the whole window, while the mode is on (`designMode.tsx`).
 *
 * Two things join it only while they hold (objectstack#39369): while a change
 * is staged, that a reload drops it (the mode keeps nothing across one); and
 * after a save that stopped, the save's result list, every item it held with
 * its outcome (saved, not saved and why, held, not sent), opened under the bar from
 * a button that stays until the list is put away. And while the mode was
 * entered from a Studio list (objectstack#39375), a × back to that list after
 * 「Save」, which asks first while anything is staged (`DesignModeStudioReturn`).
 *
 * A held item (objectstack#41934: unfinished, so its commit sent nothing) is
 * listed with the line its commit gave, what it still needs and that the
 * change is kept, drawn muted as a not-sent one is: only a refusal is drawn
 * as an error.
 *
 * 「Cancel」 asks first while anything is staged (objectstack#43645); with
 * nothing staged it leaves the mode at once. What a save asks while it is
 * under way ({@link DesignModeValue.question}) is drawn here too.
 */

import * as React from 'react';
import { CircleAlert, PencilRuler } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import type { DesignModeItemResult, DesignModeValue } from './designMode.js';
import { DesignModeStudioReturn } from './DesignModeStudioReturn.js';
import { useDiscardQuestion } from '../chrome/DiscardQuestion.js';

export function DesignModeBar({ mode }: { mode: DesignModeValue }) {
  const { t } = useObjectTranslation();
  const title = t('designMode.title', { defaultValue: 'Design mode' });
  const discard = useDiscardQuestion();
  const cancel = () => {
    if (!mode.dirty) {
      mode.cancel();
      return;
    }
    discard.ask({
      lost: [t('designMode.leaveUnsaved', { defaultValue: 'Leave Design mode? Your unsaved changes will be lost.' })],
      onDiscard: mode.cancel,
    });
  };
  return (
    <div
      role="region"
      aria-label={title}
      data-testid="design-mode-bar"
      // Fills the shell's top slot edge to edge: the slot pads its content.
      className="-mx-2 flex h-full min-w-0 flex-1 items-center gap-2 bg-primary px-3 text-primary-foreground sm:-mx-4 sm:px-4"
    >
      <PencilRuler className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="truncate text-sm font-semibold">{title}</span>
      {mode.dirty && (
        <span className={cn('hidden min-w-0 truncate md:inline', mode.notes.length > 0 ? 'text-sm' : 'text-xs text-primary-foreground/80')} data-testid="design-mode-not-kept">
          {mode.notes.length > 0
            ? mode.notes.join(' ')
            : t('designMode.notKept', { defaultValue: 'Unsaved changes are not kept if the page reloads.' })}
        </span>
      )}
      <div className="ms-auto flex shrink-0 items-center gap-2">
        {mode.results && <SaveResults results={mode.results} onDismiss={mode.dismissResults} />}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 border-primary-foreground/40 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
          disabled={mode.saving}
          onClick={cancel}
          data-testid="design-mode-cancel"
        >
          {t('common.cancel', { defaultValue: 'Cancel' })}
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="h-8"
          disabled={!mode.dirty || mode.saving}
          onClick={() => void mode.save()}
          data-testid="design-mode-save"
        >
          {t('common.save', { defaultValue: 'Save' })}
        </Button>
        <DesignModeStudioReturn mode={mode} />
      </div>
      {discard.dialog}
      {mode.question}
    </div>
  );
}

/** The last save's result list: open when a save hands it over, reopened from its button. */
function SaveResults({ results, onDismiss }: { results: readonly DesignModeItemResult[]; onDismiss: () => void }) {
  const { t } = useObjectTranslation();
  const [open, setOpen] = React.useState(true);
  // Each stopped save hands over a new list (the mode's state, set once per
  // save), which opens again.
  const [shown, setShown] = React.useState(results);
  if (shown !== results) {
    setShown(results);
    setOpen(true);
  }
  const outcomeText = (result: DesignModeItemResult): string => {
    switch (result.outcome) {
      case 'saved':
        return t('designMode.results.saved', { defaultValue: 'Saved' });
      case 'failed':
        return t('designMode.results.failed', { reason: result.reason ?? '', defaultValue: 'Not saved: {{reason}}' });
      case 'held':
        // The commit's own line, already in the viewer's language.
        return result.reason ?? '';
      default:
        return result.reason
          ? t('designMode.results.waited', { name: result.reason, defaultValue: 'Not sent: it points at {{name}}, which was not saved.' })
          : t('designMode.results.notSent', { defaultValue: 'Not sent: still staged for the next save.' });
    }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 gap-1 border-primary-foreground/40 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
          data-testid="design-mode-results-toggle"
        >
          <CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />
          {t('designMode.results.summary', { defaultValue: 'Not everything was saved' })}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0" data-testid="design-mode-results">
        <h3 className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">
          {t('designMode.results.title', { defaultValue: 'Last save' })}
        </h3>
        <ul className="max-h-72 overflow-y-auto py-1">
          {results.map((result) => (
            <li
              key={result.key}
              className="px-3 py-1.5 text-sm"
              data-testid={`design-mode-result-${result.key}`}
              data-outcome={result.outcome}
            >
              <div className="truncate font-medium">{result.label}</div>
              <div className={result.outcome === 'failed' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
                {outcomeText(result)}
              </div>
            </li>
          ))}
        </ul>
        <div className="flex justify-end border-t p-2">
          <Button type="button" variant="ghost" size="sm" onClick={onDismiss} data-testid="design-mode-results-dismiss">
            {t('designMode.results.dismiss', { defaultValue: 'Dismiss' })}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
