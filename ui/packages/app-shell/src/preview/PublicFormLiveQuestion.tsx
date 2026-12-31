// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The question asked before a publish opens a public form (objectstack#47493):
 * which forms, at which address, that anyone who has the address can submit
 * without signing in, and where to switch a form off. Every console door that
 * publishes a draft form awaits {@link PublicFormLiveQuestionControl.confirm}
 * first; `publicFormGoLive.ts` decides which forms are asked about.
 *
 * Cancel, Escape and closing the dialog answer `false`, and the door then
 * publishes nothing: a batch is one publish, so none of its other changes go
 * live either.
 */

import * as React from 'react';
import { useHref } from 'react-router-dom';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@object-ui/components';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import { formsGoingLive, type DraftToPublish, type FormGoingLive, type FormLayersClient } from './publicFormGoLive.js';

export interface PublicFormLiveQuestionControl {
  /**
   * Whether `drafts` may be published: `true` at once when none of them opens
   * a public form, else the person's answer.
   */
  readonly confirm: (client: FormLayersClient, drafts: readonly DraftToPublish[]) => Promise<boolean>;
  /** Render this anywhere in the caller: it draws in a portal. */
  readonly dialog: React.ReactElement;
}

interface OpenQuestion {
  readonly forms: readonly FormGoingLive[];
  /** The publish is this one form, so the title names it. */
  readonly single: boolean;
}

export function usePublicFormLiveQuestion(): PublicFormLiveQuestionControl {
  const { t, language } = useObjectTranslation();
  const [open, setOpen] = React.useState(false);
  // Kept after the answer, so the closing dialog does not blank its text.
  const [question, setQuestion] = React.useState<OpenQuestion | null>(null);
  const answerRef = React.useRef<((yes: boolean) => void) | null>(null);

  const answer = React.useCallback((yes: boolean) => {
    const resolve = answerRef.current;
    answerRef.current = null;
    setOpen(false);
    resolve?.(yes);
  }, []);

  // A door that leaves the page with the question open publishes nothing.
  React.useEffect(() => () => answerRef.current?.(false), []);

  const confirm = React.useCallback(async (client: FormLayersClient, drafts: readonly DraftToPublish[]) => {
    const forms = await formsGoingLive(client, drafts);
    if (forms.length === 0) return true;
    return new Promise<boolean>((resolve) => {
      answerRef.current?.(false);
      answerRef.current = resolve;
      setQuestion({ forms, single: drafts.length === 1 });
      setOpen(true);
    });
  }, []);

  // A form with no label is named as its list names it: without the object prefix.
  const shownName = (form: FormGoingLive) =>
    pickLocalized(form.label, language).trim() || form.name.slice(form.name.lastIndexOf('.') + 1) || form.name;
  const opening = question?.forms.filter((f) => f.slug !== null) ?? [];
  const unread = question?.forms.filter((f) => f.slug === null) ?? [];

  const dialog = (
    <AlertDialog open={open} onOpenChange={(next) => (next ? undefined : answer(false))}>
      <AlertDialogContent data-testid="public-form-live-question">
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">
            {question?.single
              ? t('preview.publicForms.titleOne', { name: shownName(question.forms[0]), defaultValue: 'Publish “{{name}}”?' })
              : t('preview.publicForms.title', { defaultValue: 'Publish and open to the public?' })}
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-start">
              {opening.length > 0 && (
                <>
                  <p>
                    {t('preview.publicForms.opens', {
                      defaultValue:
                        'Once published, it is live at once: anyone who has the address can submit it, without signing in.',
                    })}
                  </p>
                  <ul className="max-h-48 space-y-2 overflow-y-auto" data-testid="public-form-live-question-forms">
                    {opening.map((form) => (
                      <li key={`${form.name}:${form.slug}`} className="min-w-0">
                        {!question?.single && <span className="block break-words font-medium text-foreground">{shownName(form)}</span>}
                        <FormAddress slug={form.slug as string} />
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {unread.length > 0 && (
                <p data-testid="public-form-live-question-unread">
                  {t('preview.publicForms.unread', {
                    names: unread.map(shownName).join(', '),
                    defaultValue:
                      'Could not check: {{names}}. If it is a public form, anyone who has its address can submit it once it is published.',
                  })}
                </p>
              )}
              <p>
                {t('preview.publicForms.switchOff', {
                  defaultValue: 'You can switch a form off at any time in Setup → Public forms.',
                })}
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="public-form-live-question-cancel">
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </AlertDialogCancel>
          <AlertDialogAction data-testid="public-form-live-question-publish" onClick={() => answer(true)}>
            {t('preview.publicForms.publish', { defaultValue: 'Publish and go live' })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { confirm, dialog };
}

/** The address a visitor opens. Its own component, so a caller drawn outside a router pays for one only with the question open. */
function FormAddress({ slug }: { slug: string }) {
  const route = useHref('/f');
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return (
    <span className="block break-all font-mono text-xs text-foreground" dir="ltr" data-testid="public-form-live-question-address">
      {`${origin}${route}/${slug}`}
    </span>
  );
}
