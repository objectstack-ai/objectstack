// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * <RetentionShortenDialog> — the question the Data Retention page asks before
 * it saves a shorter period (objectstack#47390): one line per object, with the
 * period before and after and what the next cleanup does to the records that
 * are already older. Cancel leaves the edits on the page, unsaved.
 */

import { ArrowRight } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  buttonVariants,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { periodText, type RetentionPage, type ShortenedWindow } from './retentionWindows';

export function RetentionShortenDialog({
  shortened,
  page,
  onConfirm,
  onCancel,
}: {
  /** The windows the save shortens; `null` while nothing is asked. */
  shortened: readonly ShortenedWindow[] | null;
  page: Pick<RetentionPage, 'objectName' | 'fieldName'>;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t, language } = useObjectTranslation();

  const effectOf = ({ object, change }: ShortenedWindow): string => {
    if (!change) return t('console.settingsView.retentionEffectUnknown');
    const values = { period: periodText(change.after, language), date: page.fieldName(object, change.window.from) };
    return change.window.outcome === 'archive'
      ? t('console.settingsView.retentionEffectArchive', values)
      : t('console.settingsView.retentionEffectErase', values);
  };

  return (
    <AlertDialog open={shortened !== null} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <AlertDialogContent data-testid="settings-retention-shorten">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('console.settingsView.retentionShortenTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{t('console.settingsView.retentionShortenBody')}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-[50vh] space-y-3 overflow-y-auto text-sm">
          {(shortened ?? []).map((item) => (
            <li
              key={`${item.object}:${item.change?.window.from ?? ''}`}
              data-retention-object={item.object}
              className="rounded-md border p-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium">{page.objectName(item.object)}</span>
                {item.change ? (
                  <span className="inline-flex items-center gap-1 text-muted-foreground" data-testid="settings-retention-change">
                    <span>{periodText(item.change.before, language)}</span>
                    <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
                    <span>{periodText(item.change.after, language)}</span>
                  </span>
                ) : null}
              </div>
              <p className="mt-1">{effectOf(item)}</p>
              {item.change?.window.conditional ? (
                <p className="mt-1 text-muted-foreground">{t('console.settingsView.retentionConditional')}</p>
              ) : null}
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('actionConfirm.cancel')}</AlertDialogCancel>
          <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} onClick={onConfirm}>
            {t('console.settingsView.retentionShortenConfirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
