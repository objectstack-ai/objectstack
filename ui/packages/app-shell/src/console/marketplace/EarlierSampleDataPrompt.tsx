// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39798 — the install's question about sample rows an earlier
 * install of the package left behind (maintainer ruling 7591829901 D1,
 * 「安装前询问」).
 *
 * An uninstall keeps every record, so installing the app again — typically in
 * another language — used to load a second copy of its sample data beside the
 * first. The local install asks the runtime first (`earlierSampleData: 'ask'`);
 * when such rows are found the runtime loads NONE of its own and answers their
 * count and languages, and this dialog asks the installer, naming the count
 * and, when some of them would stay whatever is chosen because records people
 * added depend on them (objectstack#43160), how many:
 *
 *   - keep them and load the new sample data beside them (the reseed door);
 *   - delete those records and load the new sample data (the purge door, then
 *     the reseed door) — the button names the count it deletes. Not offered
 *     when every one of them would stay: it would delete nothing and then do
 *     what the first answer does;
 *   - no sample data (nothing is called).
 *
 * Nothing is deleted or loaded until a button is pressed. Closing the dialog
 * is the third answer. The earlier rows are still there, so the listing does
 * not mark the install not-loaded; the package page's own sample-data load
 * stays available.
 */

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { Database, Loader2 } from 'lucide-react';
import { keptSampleTexts } from './keptSampleTexts.js';
import type { EarlierSampleData, LocalSampleDataNotLoaded } from './marketplaceApi.js';

/** The installer's answer. */
export type EarlierSampleDataChoice = 'keep' | 'clear' | 'none';

/** The language tags as names in the reader's language; a tag no name is known for stays a tag. */
export function languageNames(tags: readonly string[], language: string): string {
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([language], { type: 'language' });
  } catch {
    names = null;
  }
  return tags
    .map((tag) => {
      try {
        return names?.of(tag) ?? tag;
      } catch {
        return tag;
      }
    })
    .join(', ');
}

export function EarlierSampleDataPrompt({
  open,
  name,
  earlier,
  busy,
  onChoose,
}: {
  open: boolean;
  /** The package's display name. */
  name: string;
  earlier: EarlierSampleData | null;
  /** The choice being carried out, if any: the buttons wait for it. */
  busy: EarlierSampleDataChoice | null;
  onChoose: (choice: EarlierSampleDataChoice) => void;
}) {
  const { t, language } = useObjectTranslation();
  // objectstack#43160 — `clears` is what the purge door would delete; `kept`
  // rows stay, and they are here too.
  const clears = earlier?.count ?? 0;
  const kept = earlier?.kept?.count ?? 0;
  const count = clears + kept;
  const languages = earlier && earlier.locales.length > 0 ? languageNames(earlier.locales, language) : null;
  const spinner = (choice: EarlierSampleDataChoice) =>
    busy === choice ? <Loader2 className="h-4 w-4 me-2 animate-spin" aria-hidden="true" /> : null;
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next && busy === null) onChoose('none'); }}>
      <AlertDialogContent data-testid="earlier-sample-data-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('marketplace.earlierSampleData.title')}</AlertDialogTitle>
          <AlertDialogDescription data-testid="earlier-sample-data-count">
            {languages
              ? t('marketplace.earlierSampleData.bodyInLanguages', { count, name, languages })
              : t('marketplace.earlierSampleData.body', { count, name })}
            {keptSampleTexts(t, earlier?.kept).map((text) => <span key={text} className="mt-2 block">{text}</span>)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col gap-2">
          <Button
            data-testid="earlier-sample-data-keep"
            className="h-auto min-h-10 whitespace-normal text-center"
            disabled={busy !== null}
            onClick={() => onChoose('keep')}
          >
            {spinner('keep')}
            {t('marketplace.earlierSampleData.keep')}
          </Button>
          {clears > 0 || kept === 0 ? (
            <Button
              variant="destructive"
              data-testid="earlier-sample-data-clear"
              className="h-auto min-h-10 whitespace-normal text-center"
              disabled={busy !== null}
              onClick={() => onChoose('clear')}
            >
              {spinner('clear')}
              {t('marketplace.earlierSampleData.clear', { count: clears })}
            </Button>
          ) : null}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="earlier-sample-data-none" className="h-auto min-h-10 whitespace-normal" disabled={busy !== null}>
            {t('marketplace.earlierSampleData.none')}
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * objectstack#39798 D2 — an installed package whose sample data was
 * deliberately not loaded (a restart restored it into an empty database, or an
 * install held its load over an earlier install's rows): said on the page,
 * with the one-click load — the reseed door, which loads in the organization's
 * language.
 */
export function SampleDataNotLoadedNotice({
  notLoaded,
  busy,
  onLoad,
}: {
  notLoaded: LocalSampleDataNotLoaded;
  busy: boolean;
  onLoad: () => void;
}) {
  const { t } = useObjectTranslation();
  return (
    <div
      role="status"
      data-testid="sample-data-not-loaded"
      className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm"
    >
      <Database className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
      <div className="flex-1">
        {notLoaded.reason === 'restored'
          ? t('marketplace.earlierSampleData.notLoadedRestored')
          : t('marketplace.earlierSampleData.notLoadedHeld')}
      </div>
      <Button size="sm" variant="outline" disabled={busy} onClick={onLoad} data-testid="sample-data-not-loaded-load">
        {busy ? <Loader2 className="h-4 w-4 me-2 animate-spin" aria-hidden="true" /> : null}
        {t('marketplace.earlierSampleData.load')}
      </Button>
    </div>
  );
}
