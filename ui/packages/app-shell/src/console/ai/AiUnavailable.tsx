// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AiUnavailable — what `/ai` shows where no AI assistant answers.
 *
 * Two hosts render it. `RequireAiSurface` (`ConsoleShell.tsx`) renders it at
 * the route itself when the runtime serves this person no agent: the
 * Community Edition shape, or a person without an AI seat. The route used to redirect home there, so a stale bookmark
 * or an external link to `/ai` landed on Home with no word of why
 * (objectstack#26614). `AiChatPage` renders it inside its own frame when the
 * catalog resolves empty after the gate let it through: a transient `/agents`
 * failure, or an external AI server that lists nothing.
 *
 * `hasError` tells "no assistant answers this account" apart from "couldn't
 * reach the AI service"; only the latter offers a retry. The first names both
 * reasons it can have, no access for this person or no AI on the system: the
 * catalog is filtered per person and answers the same empty list for either,
 * and the sentence used to claim the second to a person whose colleagues were
 * using the assistant (objectstack#44698). Either way there is a
 * way home, so the route never dead-ends. Where AI is simply not enabled,
 * Studio is the other way to build, so a session that may author is offered
 * the new-package flow beside it (Setup → Packages with New Package open,
 * which lands in Studio on the new package): the same entry, under the same label
 * and on the same terms, as Home's "New blank app" chip (an admin, on a
 * runtime that offers authoring, holding the authoring capability).
 */

import { Link } from 'react-router-dom';
import { useWorkspaceAdminStatus } from '@object-ui/auth';
import { Button, Empty, EmptyDescription, EmptyTitle } from '@object-ui/components';
import { useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import { usePhoneViewport } from '../../hooks/usePhoneViewport.js';
import { isAiStudioEnabled } from '../../runtime-config.js';
import { useNewPackageDoor } from '../../hooks/useNewPackageDoorPath.js';
import { openInPlaceClick } from '../../hooks/newPackageDialogContext.js';

export function AiUnavailable({
  hasError,
  onRetry,
  onHome,
  t,
}: {
  hasError: boolean;
  /** Re-reads the agent catalog; offered only with `hasError`. */
  onRetry?: () => void;
  onHome: () => void;
  t: (key: string, options?: Record<string, unknown>) => string;
}) {
  const { isAdmin } = useWorkspaceAdminStatus();
  const canAuthorMetadata = useCanAuthorMetadata();
  // objectstack#36908 — New Package in Setup, or the "All metadata" area for an
  // author who may not open Setup → Packages.
  const newPackageDoor = useNewPackageDoor();
  const offerStudio = !hasError && isAdmin && isAiStudioEnabled() && canAuthorMetadata;
  // The way home names where it goes: a phone's Home is its app list; from
  // 768 px up the home page is retired (objectstack#36732) and `onHome` opens
  // an app's start page, named in the app pill's words (objectstack#37163).
  // The error sentence that points at that button says the same on each side.
  const phone = usePhoneViewport();
  return (
    <div className="flex flex-1 items-center justify-center p-6" data-testid="ai-unavailable">
      <Empty>
        <EmptyTitle>
          {t('console.ai.unavailableTitle', { defaultValue: 'AI assistant unavailable' })}
        </EmptyTitle>
        <EmptyDescription>
          {hasError
            ? phone
              ? t('console.ai.unavailableError', {
                  defaultValue:
                    "Couldn't reach the AI service. It may be temporarily offline — try again, or head back home.",
                })
              : t('console.ai.unavailableErrorDesktop', {
                  defaultValue:
                    "Couldn't reach the AI service. It may be temporarily offline — try again, or go back to the app start page.",
                })
            : t('console.ai.unavailableDescription', {
                defaultValue:
                  "This account can't use the AI assistant: an administrator hasn't given it access, or AI isn't enabled on this system. Everything else works as usual.",
              })}
        </EmptyDescription>
        <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row">
          {hasError && onRetry && (
            <Button variant="outline" onClick={onRetry} data-testid="ai-unavailable-retry">
              {t('console.ai.unavailableRetry', { defaultValue: 'Try again' })}
            </Button>
          )}
          {offerStudio && (
            <Button variant="outline" asChild>
              <Link
                to={newPackageDoor.to}
                onClick={newPackageDoor.open ? openInPlaceClick(newPackageDoor.open) : undefined}
                data-testid="ai-unavailable-studio"
              >
                {t('home.build.inStudio', { defaultValue: 'New blank app' })}
              </Link>
            </Button>
          )}
          <Button onClick={onHome} data-testid="ai-unavailable-home">
            {phone
              ? t('console.ai.unavailableHome', { defaultValue: 'Back to home' })
              : t('layout.appSwitcher.backToHome', { defaultValue: 'Back to app start page' })}
          </Button>
        </div>
      </Empty>
    </div>
  );
}
