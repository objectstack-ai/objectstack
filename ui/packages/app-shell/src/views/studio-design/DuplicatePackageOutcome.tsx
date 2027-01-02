// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a duplicate did, in the Duplicate dialog once the server has answered
 * (objectstack#43598): the copy exists, what it does not carry over, which of
 * its webhooks (objectstack#43631), its flows (objectstack#43947) and its jobs
 * (objectstack#44525) are switched off, which of those jobs still write to the
 * original's objects, which unique rules its records already break
 * (objectstack#47640), what was not copied, and the way to the copy.
 *
 * Drawn for every answer, a partial one too: the server writes the copy's
 * package before its items, so whatever failed, there is a package to open.
 * A request the server refused wrote none, and is the form's to show.
 */

import * as React from 'react';
import type { DuplicatePackageResponse } from '@objectstack/spec/api';
import { Button } from '@object-ui/components';
import { pickLocalized } from '@object-ui/i18n';
import { t, tFormat, translateMetadataType } from '../metadata-admin/i18n.js';
import { studioMenuGroupLabel } from './studioMenuGroupLabel.js';

type NoteCode = NonNullable<DuplicatePackageResponse['notes']>[number]['code'];

/** The copied items the answer notes under `code`, each by the title a reader knows it by, as one list. */
function notedItems(answer: DuplicatePackageResponse, code: NoteCode, locale: string): string {
  return (answer.notes ?? [])
    .filter((note) => note.code === code)
    .map((note) => pickLocalized(note.label, locale) || note.name)
    .join(t('engine.studio.packageMenu.duplicateListSeparator', locale));
}

/** The copied jobs that would write the original's records once switched on, each with the object, as one list. */
function sharingJobs(answer: DuplicatePackageResponse, locale: string): string {
  return (answer.notes ?? [])
    .flatMap(({ name, label, sharedObject }) => (sharedObject ? [tFormat('engine.studio.packageMenu.duplicateJobInto', locale, {
      job: pickLocalized(label, locale) || name,
      object: pickLocalized(sharedObject.label, locale) || sharedObject.name,
    })] : []))
    .join(t('engine.studio.packageMenu.duplicateListSeparator', locale));
}

/** The unique rules of the copy that do not hold, each by its object and, for a rule on one field, the field, as one list. */
function brokenUniqueRules(answer: DuplicatePackageResponse, locale: string): string {
  return (answer.notes ?? [])
    .flatMap(({ name, label, uniqueRule }) => {
      if (!uniqueRule) return [];
      const object = pickLocalized(label, locale) || name;
      const field = pickLocalized(uniqueRule.label, locale) || uniqueRule.field;
      return [field ? tFormat('engine.studio.packageMenu.duplicateUniqueField', locale, { object, field }) : object];
    })
    .join(t('engine.studio.packageMenu.duplicateListSeparator', locale));
}

/** Where the copy lists its webhooks, in the words of the Studio menu: the menu has no entry of their own for them. */
function webhookPlace(locale: string): string {
  return `${t('engine.studio.menu.advanced', locale)} › ${t('engine.studio.menu.allTypes', locale)}`;
}

/** Where the copy lists its flows, as the Studio menu names it: the group, then the type. */
function flowPlace(locale: string): string {
  return `${studioMenuGroupLabel('automation', locale)} › ${translateMetadataType('flow', locale)}`;
}

/** Where the copy lists its jobs: the menu's Advanced fold, then the group, then the type. */
function jobPlace(locale: string): string {
  return [t('engine.studio.menu.advanced', locale), studioMenuGroupLabel('automation', locale), translateMetadataType('job', locale)].join(' › ');
}

export function DuplicatePackageOutcome({
  answer,
  name,
  onOpen,
  onClose,
  locale,
}: {
  answer: DuplicatePackageResponse;
  /** The name the person gave the copy. */
  name: string;
  onOpen: () => void;
  onClose: () => void;
  locale: string;
}): React.ReactElement {
  const forms = notedItems(answer, 'form_public_link_removed', locale);
  const webhooks = notedItems(answer, 'webhook_switched_off', locale);
  const flows = notedItems(answer, 'flow_switched_off', locale);
  const jobs = notedItems(answer, 'job_switched_off', locale);
  const shared = sharingJobs(answer, locale);
  const unique = brokenUniqueRules(answer, locale);
  const headline =
    answer.failedCount > 0
      ? tFormat('engine.studio.packageMenu.duplicatePartial', locale, { name, count: answer.failedCount })
      : answer.copiedCount === 0
        ? tFormat('engine.studio.packageMenu.duplicateEmpty', locale, { name })
        : tFormat('engine.studio.packageMenu.duplicateDone', locale, { name });
  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="studio-package-menu-duplicate-outcome">
      <p role="status" data-testid="studio-package-menu-duplicate-headline">
        {headline}
      </p>
      {answer.failed.length > 0 && (
        <ul className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2 text-xs" data-testid="studio-package-menu-duplicate-failed">
          {answer.failed.map((item, i) => (
            <li key={`${item.type}/${item.name}/${i}`} className="break-words">
              <span className="font-mono">{`${item.type}/${item.name}`}</span>
              <span className="block text-muted-foreground">{item.error}</span>
            </li>
          ))}
        </ul>
      )}
      {forms && (
        <p className="text-muted-foreground" data-testid="studio-package-menu-duplicate-links">
          {tFormat('engine.studio.packageMenu.duplicateLinksRemoved', locale, { forms })}
        </p>
      )}
      {webhooks && (
        <p className="text-muted-foreground" data-testid="studio-package-menu-duplicate-webhooks">
          {tFormat('engine.studio.packageMenu.duplicateWebhooksOff', locale, { webhooks, place: webhookPlace(locale) })}
        </p>
      )}
      {flows && (
        <p className="text-muted-foreground" data-testid="studio-package-menu-duplicate-flows">
          {tFormat('engine.studio.packageMenu.duplicateFlowsOff', locale, { flows, place: flowPlace(locale) })}
        </p>
      )}
      {jobs && (
        <p className="text-muted-foreground" data-testid="studio-package-menu-duplicate-jobs">
          {tFormat('engine.studio.packageMenu.duplicateJobsOff', locale, { jobs, place: jobPlace(locale) })}
        </p>
      )}
      {shared && (
        <p className="text-muted-foreground" data-testid="studio-package-menu-duplicate-jobs-shared">
          {tFormat('engine.studio.packageMenu.duplicateJobsShared', locale, { jobs: shared })}
        </p>
      )}
      {unique && (
        <p className="text-muted-foreground" data-testid="studio-package-menu-duplicate-unique">
          {tFormat('engine.studio.packageMenu.duplicateUniqueNotInForce', locale, { rules: unique })}
        </p>
      )}
      <div className="flex items-center gap-1.5">
        <Button size="sm" autoFocus onClick={onOpen} data-testid="studio-package-menu-duplicate-open">
          {t('engine.studio.packageMenu.duplicateOpen', locale)}
        </Button>
        <Button size="sm" variant="outline" onClick={onClose}>
          {t('engine.studio.packageMenu.duplicateClose', locale)}
        </Button>
      </div>
    </div>
  );
}
