// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `<I18nNamespaceGate>` — the frame for a surface whose strings are a lazy,
 * pack-shaped `@object-ui/i18n` namespace (`createPackNamespace()` in
 * `packages/i18n/src/namespaces/packNamespace.ts`).
 *
 * The caller reads the namespace's own hook (`useOrganizationNamespace()`,
 * …) and hands its answer in as `namespace`. This frame renders its children
 * only once that answer is `ready` for the instance's language, so a visitor
 * sees a copy-free load skeleton, never an English sentence in a translated
 * console nor a raw key. A language switch shows the skeleton again until that
 * language's catalogue has arrived.
 *
 * A catalogue that cannot be fetched is said once, in the console's own error
 * words (resident pack keys, which need no fetch), with a Try again that asks
 * for it again — never a skeleton that waits forever, and never a retry loop.
 *
 * `name` is the namespace's name; the two waiting faces carry
 * `<name>-namespace-loading` and `<name>-namespace-failed` as their test ids.
 * Nested frames on the same namespace are harmless: the inner one answers
 * `ready` on the same render as the outer.
 *
 * It names no product and no namespace (ADR-0060): which surfaces render under
 * it, and for which namespace, is `PACK_NAMESPACE_FRAMES` in
 * `ui/scripts/check-i18n-call-site-keys.mjs`.
 */

import type { ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button, Empty, EmptyTitle, Skeleton, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';

/** What a pack-shaped namespace's hook answers (`PackNamespaceState`). */
export interface I18nNamespaceLoad {
  status: 'ready' | 'loading' | 'failed';
  retry: () => void;
}

export interface I18nNamespaceGateProps {
  /** The namespace's name, used in the waiting faces' test ids. */
  name: string;
  /** The namespace hook's answer for this render. */
  namespace: I18nNamespaceLoad;
  /** Extra classes for the loading skeleton's container (its width). */
  className?: string;
  children: ReactNode;
}

export function I18nNamespaceGate({ name, namespace, className, children }: I18nNamespaceGateProps) {
  if (namespace.status === 'ready') return <>{children}</>;
  if (namespace.status === 'failed') return <I18nNamespaceFailed name={name} onRetry={namespace.retry} />;
  return (
    <div
      className={cn('flex w-full flex-col gap-4 p-4 sm:p-6', className)}
      data-testid={`${name}-namespace-loading`}
      aria-busy="true"
    >
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

function I18nNamespaceFailed({ name, onRetry }: { name: string; onRetry: () => void }) {
  const { t } = useObjectTranslation();
  return (
    <div className="flex w-full items-center justify-center p-8" data-testid={`${name}-namespace-failed`}>
      <Empty>
        <EmptyTitle>{t('console.errors.somethingWentWrong')}</EmptyTitle>
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-4 gap-2">
          <RotateCcw className="h-4 w-4" />
          {t('console.errors.tryAgain')}
        </Button>
      </Empty>
    </div>
  );
}
