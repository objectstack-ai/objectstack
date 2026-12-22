// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The address of an AI-service type — an agent, a tool record or a skill —
 * opened on a deployment that serves no AI (objectstack#42404).
 *
 * The menu, the palette and the type directory do not list those types there
 * (`withoutAiServiceTypes`); a typed or bookmarked address still arrives, and
 * it gets one sentence saying the deployment has no AI service instead of the
 * list, the form or its test and background panels. Every other type, and every
 * type on a deployment that serves AI, renders `children` unchanged.
 *
 * Until the deployment's answer is in (`settled`), an AI-service type's page
 * renders nothing: neither the notice nor the page flashes before the answer,
 * and the page's own AI requests are not sent on a deployment that has none.
 * The answer is cached for the page load, so this wait is paid once.
 *
 * objectstack#43258 — one component for every type, deciding inside: a list
 * page that moves from an ordinary type to an AI one, or back, stays the same
 * page, as it does between two ordinary types.
 */

import * as React from 'react';
import { Empty, EmptyDescription, EmptyTitle } from '@object-ui/components';
import { isAiServiceType, useAiServiceState } from '../../hooks/useAiService.js';
import { t, useMetadataLocale } from './i18n.js';

export interface AiServiceTypeGateProps {
  /** The served, singular metadata type of the address. */
  type: string | null | undefined;
  children: React.ReactNode;
}

/** The notice alone, for a host that has already decided to show it. */
export function AiServiceAbsentNotice() {
  const locale = useMetadataLocale();
  return (
    <div className="flex h-full items-center justify-center p-8" data-testid="ai-service-absent">
      <Empty>
        <EmptyTitle>{t('engine.aiService.absent.title', locale)}</EmptyTitle>
        <EmptyDescription>{t('engine.aiService.absent.body', locale)}</EmptyDescription>
      </Empty>
    </div>
  );
}

export function AiServiceTypeGate({ type, children }: AiServiceTypeGateProps) {
  // A non-AI type asks the deployment nothing (`enabled: false`).
  const gated = isAiServiceType(type);
  const { absent, settled } = useAiServiceState({ enabled: gated });
  if (gated && !settled) return null;
  if (gated && absent) return <AiServiceAbsentNotice />;
  return <>{children}</>;
}
