// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `<NotFoundState>` — the one face of the console's "not found" states: an
 * unknown object, an unknown route, an unknown record and an unknown app.
 *
 * Each state keeps its own title and its own cause sentence (which object, a
 * URL that matches no view, a record that is gone or withheld, an app the
 * server did not return), and every one of them offers a way out: the state
 * names its own way back (the record's list, the browser history, a retry) and
 * `<BackToHomeButton>` takes the reader to Home. A state that strands its
 * reader on a dead end is the defect this component exists to prevent, so
 * `actions` is required.
 *
 * Home is the target of every other Home affordance in the chrome
 * (`useHomePath()`'s policy, `resolveDeclaredHomePath`), so a deployment that
 * declares a landing app returns there. It is read from `@object-ui/react`'s
 * metadata context rather than through `useHomePath()`: that hook's module
 * loads the console metadata provider, and with it the metadata client
 * factory, into every view that draws a not-found state. A screen that already
 * holds `useHomePath()` passes it as `to`.
 *
 * A page opened because it was the last one open in its app
 * (objectstack#46560) draws none of this: `RememberedPageFallback` opens the
 * app's landing instead.
 *
 * The button names where it goes. A phone's Home is still its app list, so
 * there it reads 「Back to home」. From 768 px up the platform home page is
 * retired (objectstack#36732) and Home is an app's start page, so there it
 * reads 「Back to app start page」, the app pill's words for the same place
 * (`layout.appSwitcher.backToHome`, objectstack#37163).
 *
 * @module
 */

import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { Button, Empty, EmptyDescription, EmptyTitle, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useMetadata } from '@object-ui/react';
import { HOME_LAUNCHER_PATH, resolveDeclaredHomePath, type DeclaredHomeApp } from '../utils/homePath.js';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';
import { RememberedPageFallback } from './RememberedPageFallback.js';

export interface NotFoundStateProps {
  /** What was not found, e.g. "Record not found". */
  title: ReactNode;
  /** Why: the state's own cause, in one or two sentences. */
  description: ReactNode;
  /** The ways out, the state's own first. At least one; `<BackToHomeButton>` is always available. */
  actions: ReactNode;
  /** An icon drawn above the title. */
  icon?: LucideIcon;
  /** `data-testid` of the state. */
  testId?: string;
  /** Classes for the centring wrapper (its height differs by where the state is drawn). */
  className?: string;
  /** Whether the page drew what is missing now since it was opened (`RememberedPageFallback`). */
  shown?: boolean;
}

export function NotFoundState({ title, description, actions, icon: Icon, testId, className, shown }: NotFoundStateProps) {
  return (
    <RememberedPageFallback shown={shown}>
      <div className={cn('flex h-full w-full items-center justify-center p-4', className)}>
        <Empty data-testid={testId}>
          {Icon ? (
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Icon className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
            </div>
          ) : null}
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{actions}</div>
        </Empty>
      </div>
    </RememberedPageFallback>
  );
}

/**
 * The way home: navigates to the console's Home, the declared landing app where
 * there is one. 「Back to home」 on a phone, 「Back to app start page」 from 768 px
 * up (module doc).
 */
export function BackToHomeButton({
  testId,
  variant = 'outline',
  to,
}: {
  testId?: string;
  variant?: 'default' | 'outline';
  /** The Home path, when the caller already holds `useHomePath()`; read from the metadata context otherwise. */
  to?: string;
}) {
  const navigate = useNavigate();
  const { apps } = useMetadata();
  const homePath = to ?? resolveDeclaredHomePath(apps as DeclaredHomeApp[] | undefined) ?? HOME_LAUNCHER_PATH;
  const { t } = useObjectTranslation();
  const phone = usePhoneViewport();
  return (
    <Button variant={variant} onClick={() => navigate(homePath)} data-testid={testId}>
      {phone
        ? t('empty.appAccessDeniedHome', { defaultValue: 'Back to home' })
        : t('layout.appSwitcher.backToHome', { defaultValue: 'Back to app start page' })}
    </Button>
  );
}
