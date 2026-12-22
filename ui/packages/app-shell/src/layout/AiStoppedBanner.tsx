// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AiStoppedBanner — "AI has stopped", on every page, for every member who has
 * AI, while the organization's AI credits are used up (objectstack#43224, the
 * console half of cloud#5835).
 *
 * The server decides all of it: `GET /api/v1/ai/usage` carries `credits.banner`
 * while AI is stopped and leaves it out otherwise, already worded for this
 * reader (what an administrator can do, or whom a member asks). ⛔ Nothing here
 * derives "stopped" from the balance, writes the sentence or asks for the
 * viewer's role.
 *
 * The reading is the one the chat header draws (`useAiUsage`), and it is asked
 * for only once a surface on the page has seen an agent in the catalog
 * (`useAiServed`), so a runtime without AI gets no request from this banner.
 */
import { TriangleAlert } from 'lucide-react';
import { Button, cn } from '@object-ui/components';
import { useAuth } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { resolveAiApiBase } from '../hooks/aiApiBase.js';
import { useAiServed, useReportAiServed } from '../hooks/aiServedSignal.js';
import { useAiUsage } from '../hooks/useAiUsage.js';
import { cloudConsoleUrl } from '../console/marketplace/marketplaceApi.js';
import { getUpgradeUrl } from '../runtime-config.js';
import { aiUsageCopyFor } from './aiUsageReading.js';

export function AiStoppedBanner({ className }: { className?: string }) {
  const { language } = useObjectTranslation();
  const { isAuthenticated } = useAuth();
  // A session that ended takes its catalog answer with it.
  useReportAiServed(isAuthenticated ? undefined : false);
  const served = useAiServed();
  const { usage } = useAiUsage({ apiBase: resolveAiApiBase(), enabled: isAuthenticated && served });

  const banner = usage?.credits?.banner;
  if (!banner) return null;
  const { action } = banner;
  // The server's own link, else the control plane's declared upgrade address,
  // else its origin; none of them leaves nowhere to send anyone, so no button.
  const href = action ? (action.url ?? getUpgradeUrl() ?? cloudConsoleUrl()) : '';

  return (
    <div
      role="status"
      data-testid="ai-stopped-banner"
      data-audience={banner.audience}
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warning/40 bg-warning-subtle px-4 py-2 text-sm text-warning-subtle-foreground',
        className,
      )}
    >
      {/* The sentence keeps a readable measure: on a phone the button takes the
          next line instead of squeezing it. */}
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p className="min-w-0 flex-1">{aiUsageCopyFor(banner.messages, language)}</p>
      </div>
      {action && href ? (
        <Button asChild size="sm" variant="outline" className="h-8 shrink-0 text-foreground max-sm:ml-7">
          <a href={href} target="_blank" rel="noopener noreferrer" data-testid="ai-stopped-action">
            {aiUsageCopyFor(action.labels, language)}
          </a>
        </Button>
      ) : null}
    </div>
  );
}

AiStoppedBanner.displayName = 'AiStoppedBanner';
