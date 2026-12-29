/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39881 — the listing's installed state for a package this hosted
 * environment holds as an unmanaged copy (ADR-0131 D6).
 *
 * A copy is the environment's own base under another id, so the probe answers
 * it apart from a managed installation (`getCloudInstallState`). The page then
 * draws no install mode picker and no install button: the install door refuses
 * a second copy of the same package, so an install offered here could only
 * fail. It says the package is installed as a copy, naming the copy's base,
 * and offers the copy's app when the environment serves one: the app that
 * wears the base's id as its `_packageId` (the ADR-0048 route key).
 */

import { useNavigate } from 'react-router-dom';
import { Badge, Button } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { CheckCircle2 } from 'lucide-react';
import { useServedAppLabel } from '../../hooks/useServedAppLabel.js';
import { appRouteSegment, filterActiveApps } from '../../utils/index.js';
import type { CloudUnmanagedCopyInfo } from './marketplaceApi.js';

type ServedAppLike = Record<string, unknown> & { name?: unknown; _packageId?: unknown };

/** The served app of the copy's base, or `null` when the environment serves none. */
export function copyAppOf(copy: CloudUnmanagedCopyInfo, apps: readonly unknown[] | null | undefined): ServedAppLike | null {
  const listed = filterActiveApps((apps ?? []).filter((a): a is ServedAppLike => !!a && typeof a === 'object'));
  return listed.find((a) => a._packageId === copy.packageId) ?? null;
}

/** The header badge: installed as a copy, naming the copy's base. */
export function UnmanagedCopyBadge({ copy }: { copy: CloudUnmanagedCopyInfo }) {
  const { t } = useObjectTranslation();
  return (
    <Badge variant="default" className="bg-green-600 hover:bg-green-600 gap-1" data-testid="marketplace-installed-as-copy">
      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
      {t('marketplace.detail.installedAsCopy', { base: copy.packageId })}
    </Badge>
  );
}

/** The primary control: the copy's app to open, or an Installed status when no app of it is served (the badge names the base). */
export function UnmanagedCopyAction({ copy, apps }: { copy: CloudUnmanagedCopyInfo; apps: readonly unknown[] | null | undefined }) {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  const { appLabel } = useServedAppLabel();
  const app = copyAppOf(copy, apps);
  const segment = app ? appRouteSegment(app) : null;
  if (app && segment) {
    return (
      <Button size="lg" onClick={() => navigate(`/apps/${segment}`)} data-testid="marketplace-copy-open-app">
        {t('marketplace.install.openApp', {
          name: appLabel({ ...app, name: String(app.name ?? segment) }),
        })}
      </Button>
    );
  }
  return (
    <span
      role="status"
      data-testid="marketplace-copy-status"
      className="inline-flex h-11 items-center gap-1.5 rounded-md border px-4 text-sm font-medium text-muted-foreground"
    >
      <CheckCircle2 className="h-4 w-4 text-green-600" aria-hidden="true" />
      {t('marketplace.action.installed', { defaultValue: 'Installed' })}
    </span>
  );
}
