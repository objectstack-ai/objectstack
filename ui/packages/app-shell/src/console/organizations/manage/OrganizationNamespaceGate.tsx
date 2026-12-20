// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The frame for the organization management pages' own strings
 * (objectstack#42238).
 *
 * The `organization.*` keys these pages read (tabs, members, invitations,
 * settings, the invitation page, the not-found state) are not in the
 * console's eager language pack: they are `@object-ui/i18n`'s lazy
 * `organization` namespace, fetched when a page here mounts (the namespace
 * module's header says why, and which `organization.*` keys stayed in the
 * packs). This frame renders its children only once the namespace answers
 * `ready` for the instance's language, so a visitor sees a copy-free load
 * skeleton, never an English sentence in a translated console nor a raw key.
 * A language switch shows the skeleton again until that language's catalogue
 * has arrived.
 *
 * A catalogue that cannot be fetched is said once, in the console's own error
 * words (resident pack keys, which need no fetch), with a Try again that asks
 * for it again — never a skeleton that waits forever, and never a retry loop.
 *
 * ⛔ Every page in this directory renders its body under this frame — each is
 * exported from app-shell on its own (`DefaultOrganizationLayout`,
 * `DefaultMembersPage`, `DefaultInvitationsPage`, `DefaultSettingsPage`,
 * `DefaultAcceptInvitationPage`), so each carries its own frame; nested, the
 * inner one answers `ready` on the same render. `PACK_NAMESPACE_FRAMES` in
 * `ui/scripts/check-i18n-call-site-keys.mjs` refuses a read of a key only the
 * namespace defines anywhere outside this directory, and
 * `__tests__/organizationNamespaceGate-42238.test.tsx` holds every page to the
 * frame.
 */

import type { ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button, Empty, EmptyTitle, Skeleton } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useOrganizationNamespace } from '@object-ui/i18n/namespaces/organization';

export function OrganizationNamespaceGate({ children }: { children: ReactNode }) {
  const namespace = useOrganizationNamespace();
  if (namespace.status === 'ready') return <>{children}</>;
  if (namespace.status === 'failed') return <OrganizationNamespaceFailed onRetry={namespace.retry} />;
  return (
    <div
      className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 sm:p-6"
      data-testid="organization-namespace-loading"
      aria-busy="true"
    >
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

function OrganizationNamespaceFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useObjectTranslation();
  return (
    <div className="flex w-full items-center justify-center p-8" data-testid="organization-namespace-failed">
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
