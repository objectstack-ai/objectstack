// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A refused install (`installRefusal.ts`, objectstack#47392): what happened,
 * what an administrator can do, and the server's own text behind a disclosure.
 *
 * {@link InstallRefusalText} is the text alone, for a page's own result box;
 * {@link VersionUnfitNote} is the package page's note for a version this system
 * refused before anyone pressed Install (`installCheck.ts`).
 */

import { AlertTriangle } from 'lucide-react';
import { Badge } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import type { InstallRefusal } from './installRefusal.js';
import { platformUnmetText, readPlatformUnmet } from './platformRelease.js';
import { ServerTextDisclosure } from './ServerTextDisclosure.js';

export function InstallRefusalText({ refusal, tone = 'destructive' }: { refusal: InstallRefusal; tone?: 'destructive' | 'warning' }) {
  const { t } = useObjectTranslation();
  return (
    <div className="min-w-0 space-y-1 whitespace-normal" data-testid="install-refusal">
      <p className="font-medium">{refusal.title}</p>
      <p className="whitespace-pre-wrap break-words">{refusal.text}</p>
      <ServerTextDisclosure
        text={refusal.detail}
        label={t('marketplace.install.refused.details')}
        tone={tone}
        testIdPrefix="install-refusal"
      />
    </div>
  );
}

/** The mark beside the version badge. */
export function VersionUnfitBadge() {
  const { t } = useObjectTranslation();
  return (
    <Badge
      variant="outline"
      className="gap-1 border-warning/40 bg-warning-subtle text-warning-subtle-foreground"
      data-testid="version-unfit-badge"
    >
      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
      {t('marketplace.install.refused.unfitBadge')}
    </Badge>
  );
}

export function VersionUnfitNote({ refusal }: { refusal: InstallRefusal }) {
  return (
    <div
      role="status"
      data-testid="version-unfit"
      className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm leading-sm-prose text-warning-subtle-foreground"
    >
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
      <InstallRefusalText refusal={refusal} tone="warning" />
    </div>
  );
}

/** An installed app that runs on a release it does not declare (objectstack#47767); nothing when the listing names none. */
export function PlatformUnmetNote({ platformUnmet }: { platformUnmet: unknown }) {
  const { t } = useObjectTranslation();
  const unmet = readPlatformUnmet(platformUnmet);
  if (!unmet) return null;
  return (
    <div
      role="status"
      data-testid="platform-unmet"
      className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm leading-sm-prose text-warning-subtle-foreground"
    >
      <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 whitespace-pre-wrap break-words">{platformUnmetText(t, unmet, { running: true })}</p>
    </div>
  );
}
