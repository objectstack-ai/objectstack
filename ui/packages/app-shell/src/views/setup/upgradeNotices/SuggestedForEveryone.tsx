// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → upgrade notices: the permission sets installed apps suggest giving
 * to every member, still waiting for an administrator (objectstack#42698,
 * ADR-0090 D5/D9). An app suggests, it never grants: until someone accepts,
 * members do not have the set, so the page an administrator opens after an
 * install or a publish says it is waiting.
 *
 * The section only announces. A suggestion is accepted or declined on the
 * everyone position's page, which also shows what the set grants; the one
 * button leads there. The words are that page's own (`positionsCopy.ts`), so
 * the two places say one thing.
 *
 * It draws nothing when none is waiting. A read the server refused says the
 * server's sentence and offers to read again.
 */

import * as React from 'react';
import { Link } from 'react-router-dom';
import { EVERYONE_POSITION } from '@objectstack/spec/identity';
import { Alert, AlertDescription, Button } from '@object-ui/components';
import type { SuggestedBinding } from '../../../services/suggestedBindingsApi.js';
import { SETUP_POSITIONS_TYPE } from '../accessDirectory.js';
import { ACCESS_DIRECTORY_PATH } from '../accessDirectoryRef.js';
import { usePositionsCopy } from '../positions/positionsCopy.js';
import { useUpgradeNoticesCopy } from './upgradeNoticesCopy.js';

/** Where a suggestion is decided: the everyone position's permission sets. */
export const EVERYONE_SETS_PATH = `${ACCESS_DIRECTORY_PATH}/${SETUP_POSITIONS_TYPE}/${EVERYONE_POSITION}/sets`;

export function SuggestedForEveryone(props: {
  /** The suggestions waiting for a decision. */
  waiting: readonly SuggestedBinding[];
  appName: (packageId: string) => string;
  setLabel: (name: string) => string;
  positionLabel: (name: string) => string;
}): React.ReactElement | null {
  const { c } = useUpgradeNoticesCopy();
  const { c: say } = usePositionsCopy();
  if (props.waiting.length === 0) return null;
  return (
    <section className="space-y-2" data-testid="upgrade-notices-suggestions">
      <h2 className="text-sm font-semibold">{say('suggest.pending')}</h2>
      <div className="rounded-md border">
        <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2">
          <p className="min-w-0 truncate text-xs font-medium text-muted-foreground">
            {c('subject.position', { position: props.positionLabel(EVERYONE_POSITION) })}
          </p>
          <Button asChild size="sm" className="shrink-0">
            <Link to={EVERYONE_SETS_PATH} data-testid="upgrade-notices-suggestions-open">
              {c('suggestions.open')}
            </Link>
          </Button>
        </div>
        <ul className="divide-y">
          {props.waiting.map((row) => (
            <li
              key={row.id}
              className="space-y-0.5 px-3 py-2.5"
              data-testid="upgrade-notices-suggestion"
              data-set={row.permission_set_name}
              data-package={row.package_id}
            >
              <p className="text-sm font-medium">{props.setLabel(row.permission_set_name)}</p>
              <p className="text-xs text-muted-foreground">{say('suggest.note', { app: props.appName(row.package_id) })}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** The suggestions could not be read: the server's sentence, and another try. */
export function SuggestionsRefused(props: { sentence: string; onRetry: () => void }): React.ReactElement {
  const { c } = useUpgradeNoticesCopy();
  const { c: say } = usePositionsCopy();
  return (
    <Alert data-testid="upgrade-notices-suggestions-refused">
      <AlertDescription className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span>{say('suggest.unavailable', { reason: props.sentence })}</span>
        <Button size="sm" variant="outline" className="shrink-0" onClick={props.onRetry}>
          {c('retry')}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
