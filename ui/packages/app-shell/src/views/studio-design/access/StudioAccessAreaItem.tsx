// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A permission set or a position opened across packages, at
 * `/studio/~all/metadata/<type>/<name>` (objectstack#45242). The address names
 * no package, so the item's holder is read first:
 *
 *  - one package holds it: its page in that package's Access group, where a
 *    save is a draft;
 *  - several do: the reader picks one, never the page by order;
 *  - none does: there is no package to publish, so the type's own editor
 *    opens, and the page says before anything is saved that a save here takes
 *    effect at once.
 *
 * A new one (`/new`) asks for its package first and is made in that package's
 * Access group, as a draft: a create always names a package (ADR-0070 D3).
 *
 * A read that fails says so and offers to try again: which of the three it is
 * decides what a save does.
 */

import * as React from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@object-ui/components';
import { useCanAuthorMetadata } from '../../../hooks/useCanAuthorMetadata.js';
import { CATALOG_SCOPE_PARAM, useWalledCatalogReadOnly } from '../../metadata-admin/catalog-scope.js';
import { isDraftReadRefused } from '../../metadata-admin/draftVersionGuard.js';
import { PackageCreateAskDialog } from '../../metadata-admin/PackageCreateAsk.js';
import { CandidateButtons } from '../../metadata-admin/PermissionSetHolderPick.js';
import { holdersOfName, type PermissionSetHolder } from '../../metadata-admin/permission-set-holder.js';
import { t, translateMetadataType } from '../../metadata-admin/i18n.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { refusalSentence } from '../../setup/positions/positionWrites.js';
import { STUDIO_ACCESS_POSITIONS_TYPE, studioAccessAreaAddress, type StudioAccessItemType } from './studioAccessAddress.js';
import { useStudioAccessCopy } from './studioAccessCopy.js';

/** Above the editor of an item no package holds: what its save does, for a person who may save it. */
function StudioAccessNoPackageLine({ type }: { type: StudioAccessItemType }): React.ReactElement | null {
  const { c } = useStudioAccessCopy();
  const canAuthor = useCanAuthorMetadata();
  const walled = useWalledCatalogReadOnly(type);
  if (!canAuthor || walled) return null;
  return (
    <p
      role="note"
      className="shrink-0 border-b bg-warning-subtle px-4 py-2 text-sm text-warning-subtle-foreground sm:px-6"
      data-testid="studio-access-no-package"
    >
      {c(type === STUDIO_ACCESS_POSITIONS_TYPE ? 'pos.noPackage' : 'set.noPackage')}
    </p>
  );
}

/** A new permission set or position with no package named: asks which one, and opens that package's create dialog. */
export function StudioAccessAreaCreate({
  type,
  listPath,
}: {
  type: StudioAccessItemType;
  /** Where Cancel leaves: the list the create was opened from. */
  listPath: string;
}): React.ReactElement {
  const { locale } = useStudioAccessCopy();
  const navigate = useNavigate();
  const { search } = useLocation();
  return (
    <PackageCreateAskDialog
      open
      type={type}
      typeLabel={translateMetadataType(type, locale, type)}
      onAnswer={(packageId) => {
        const query = new URLSearchParams(search);
        query.delete(CATALOG_SCOPE_PARAM);
        navigate(packageId ? studioAccessAreaAddress(packageId, type, null, query) : listPath, { replace: true });
      }}
    />
  );
}

export function StudioAccessAreaItem({
  type,
  name,
  children,
}: {
  type: StudioAccessItemType;
  name: string;
  /** The type's own editor, for an item no package holds. */
  children: React.ReactNode;
}): React.ReactElement {
  const { c, locale } = useStudioAccessCopy();
  const client = useMetadataClient();
  const navigate = useNavigate();
  const { search, state } = useLocation();
  const [nonce, setNonce] = React.useState(0);
  const [read, setRead] = React.useState<{ holders: PermissionSetHolder[] } | { error: string } | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    setRead(null);
    // An item never published is in no list: its draft names its package. A person who may not read
    // drafts is told so by a 403 and is asked nothing more; any other failure leaves the holder unknown.
    const drafts = client.listDrafts({ type }).catch((error: unknown) => {
      if (isDraftReadRefused(error)) return [];
      throw error;
    });
    Promise.all([client.list<Record<string, unknown>>(type, {}), drafts]).then(
      ([items, pending]) => {
        if (cancelled) return;
        const drafted = pending.map((draft) => ({ name: draft.name, _packageId: draft.packageId }));
        setRead({ holders: holdersOfName([...(items ?? []), ...drafted], name) });
      },
      (error: unknown) => !cancelled && setRead({ error: refusalSentence(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [client, type, name, nonce]);

  if (read === null) {
    return (
      <div role="status" className="p-6 text-sm text-muted-foreground">
        {t('engine.studio.loading', locale)}
      </div>
    );
  }
  if ('error' in read) {
    return (
      <div className="space-y-2 p-6" role="alert" data-testid="studio-access-holder-error">
        <p className="text-sm text-destructive">{c('loadFailed', { reason: read.error })}</p>
        <Button size="sm" variant="outline" onClick={() => setNonce((n) => n + 1)}>
          {c('retry')}
        </Button>
      </div>
    );
  }
  const packages = read.holders.filter((holder): holder is string => holder !== null);
  // The name alone addresses the item no package holds, when there is one.
  if (packages.length === 0 || packages.length < read.holders.length) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <StudioAccessNoPackageLine type={type} />
        <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
      </div>
    );
  }
  if (packages.length === 1) return <Navigate to={studioAccessAreaAddress(packages[0], type, name, search)} replace state={state} />;
  return (
    <div className="space-y-2 p-6" role="group" data-testid="studio-access-holder-pick">
      <p className="text-sm">{c('set.severalPackages', { name })}</p>
      <CandidateButtons
        candidates={packages.map((packageId) => ({ kind: 'package' as const, packageId }))}
        locale={locale}
        busy={false}
        onPick={(picked) =>
          picked.kind === 'package' && navigate(studioAccessAreaAddress(picked.packageId, type, name, search), { state })
        }
      />
    </div>
  );
}
