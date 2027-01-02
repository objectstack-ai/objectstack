// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D5] What an author sees when a Save puts their edit together with
 * what went live meanwhile (`liveMerge.ts`): a question about what both
 * changed, before anything is written, and a line on what came in.
 */

import * as React from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@object-ui/components';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { differingPlaces } from './differingPlaces.js';
import { designerLocaleOf, t, tFormat, translateMetadataType } from './i18n.js';
import type { AskClash, ClashAnswer, LiveClashQuestion } from './liveMerge.js';

/** As many places as a person reads through; the rest are counted. */
const SHOWN = 8;
const LONGEST = 80;

function valueText(value: unknown, locale: string): string {
  if (value === undefined || value === null || value === '') return t('engine.liveMerge.nothing', locale);
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text;
}

/** The question about a clash, while there is one. Closing it goes on editing. */
export function LiveClashDialog({ question, onAnswer, locale }: {
  question: LiveClashQuestion | null;
  onAnswer: (answer: ClashAnswer) => void;
  locale: string;
}): React.ReactElement {
  const places = question ? differingPlaces(question.type, question.ours, question.theirs, locale) : [];
  return (
    <AlertDialog open={question !== null} onOpenChange={(open) => !open && onAnswer('cancel')}>
      <AlertDialogContent data-testid="live-clash-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('engine.liveMerge.title', locale)}</AlertDialogTitle>
          <AlertDialogDescription>
            {tFormat('engine.liveMerge.description', locale, {
              type: question ? translateMetadataType(question.type, locale) : '',
              name: question?.name ?? '',
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-64 space-y-2 overflow-auto text-sm" data-testid="live-clash-places">
          {places.slice(0, SHOWN).map(({ where, a, b }) => (
            <li key={where} className="border-s-2 border-warning ps-2">
              <p className="font-medium">{where}</p>
              <p className="break-words text-muted-foreground">{tFormat('engine.liveMerge.yours', locale, { value: valueText(a, locale) })}</p>
              <p className="break-words text-muted-foreground">{tFormat('engine.liveMerge.theirs', locale, { value: valueText(b, locale) })}</p>
            </li>
          ))}
          {places.length > SHOWN && <li className="ps-2 text-muted-foreground">{tFormat('engine.liveMerge.more', locale, { count: places.length - SHOWN })}</li>}
        </ul>
        <AlertDialogFooter>
          <Button variant="ghost" data-testid="live-clash-cancel" onClick={() => onAnswer('cancel')}>
            {t('engine.draftConflict.keepEditing', locale)}
          </Button>
          <Button variant="outline" data-testid="live-clash-theirs" onClick={() => onAnswer('theirs')}>
            {t('engine.liveMerge.takeTheirs', locale)}
          </Button>
          <Button data-testid="live-clash-ours" onClick={() => onAnswer('ours')}>
            {t('engine.liveMerge.keepMine', locale)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Asks about a clash: `ask` answers which side to take, `dialog` is what the
 * caller renders. Leaving the page goes on editing.
 */
export function useLiveClash(locale: string): { ask: AskClash; dialog: React.ReactElement } {
  const [question, setQuestion] = React.useState<LiveClashQuestion | null>(null);
  const answerRef = React.useRef<((answer: ClashAnswer) => void) | null>(null);
  const answer = React.useCallback((choice: ClashAnswer) => {
    answerRef.current?.(choice);
    answerRef.current = null;
    setQuestion(null);
  }, []);
  const ask = React.useCallback<AskClash>((asked) => {
    answerRef.current?.('cancel');
    setQuestion(asked);
    return new Promise<ClashAnswer>((resolve) => {
      answerRef.current = resolve;
    });
  }, []);
  React.useEffect(() => () => {
    answerRef.current?.('cancel');
    answerRef.current = null;
  }, []);
  return { ask, dialog: <LiveClashDialog question={question} onAnswer={answer} locale={locale} /> };
}

/** Loads the words of this file for a page that is not Studio's, and says in which locale they are. */
export async function loadDialogWords(language: string): Promise<string> {
  const locale = designerLocaleOf(language);
  // A catalogue that fails to load leaves the built-in English words.
  await loadStudioCatalogue(locale).catch(() => undefined);
  return locale;
}

/** Says what a Save put into `edit` of what went live meanwhile; `refused`, that the server refused it with that in. */
export function sayWhatCameIn(type: string, edit: Record<string, unknown>, saved: Record<string, unknown>, locale: string, refused = false): void {
  const places = differingPlaces(type, edit, saved, locale);
  if (places.length === 0) return;
  const said = places.slice(0, SHOWN).map(({ where, a, b }) =>
    a === undefined ? tFormat('engine.liveMerge.added', locale, { where }) : b === undefined ? tFormat('engine.liveMerge.removed', locale, { where }) : where,
  );
  if (places.length > SHOWN) said.push(tFormat('engine.liveMerge.more', locale, { count: places.length - SHOWN }));
  toast.info(t(refused ? 'engine.liveMerge.refused' : 'engine.liveMerge.cameIn', locale), { description: said.join(t('engine.liveMerge.separator', locale)) });
}
