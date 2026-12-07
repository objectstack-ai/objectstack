// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39472 — where a read-only package's app is customized.
 *
 * The generic item page shows an app of a read-only (code or installed)
 * package read-only: its header says the type is 可定制 Customizable, and the
 * page saves nothing. The app's menu and page layout are customized in the
 * console's design mode (`layout/designMode.tsx`), whose saves go to the
 * package's customization package as Studio's edits do. So under Studio's
 * area, on such an app, the page says where, and links there: the app opens
 * in its design mode (`designModeSelectArrival`, the arrival a Studio list's
 * click on a dashboard rides), and the address names the Studio page the
 * person came from (`?studio=`), which the bar's × goes back to.
 *
 * No link where the mode would refuse or never draw: no served app of that
 * name (an inactive or unpublished one), a phone (the mode is never on
 * there), or a customization door walled off for this caller.
 *
 * @module
 */

import * as React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { PencilRuler } from 'lucide-react';
import { useMetadata } from '@object-ui/react';
import { usePhoneViewport } from '../../hooks/usePhoneViewport.js';
import { designModeSelectArrival } from '../../layout/designModeSelectArrival.js';
import { appAddressSegment } from '../../utils/appRoute.js';
import { useCustomizeDoorWalled } from '../studio-design/customizeOverride.js';
import { withStudioReturn } from '../studio-design/studioAddress.js';
import { appHomePath } from '../studio-design/studioAppEdit.js';
import { t } from './i18n.js';

/** Where the link goes: the app's address and the arrival that enters its design mode. */
export interface AppDesignModeTarget {
  to: string;
  state: Record<string, unknown>;
}

type ServedApp = { name?: unknown; _packageId?: unknown; active?: unknown } & Record<string, unknown>;

/**
 * The design-mode target of the app `appName`, or `null` where none is
 * offered. `enabled` false (not an app, or a page that can write it) is
 * always `null`.
 */
export function useAppDesignModeTarget(appName: string | undefined, enabled: boolean): AppDesignModeTarget | null {
  const { apps } = useMetadata();
  const phone = usePhoneViewport();
  const walled = useCustomizeDoorWalled();
  const { pathname, search } = useLocation();
  return React.useMemo(() => {
    if (!enabled || !appName || phone || walled) return null;
    const served = (apps ?? []) as readonly ServedApp[];
    const app = served.find((a) => a && a.name === appName && a.active !== false);
    const segment = app ? appAddressSegment(served, app) : undefined;
    if (!segment) return null;
    return {
      to: withStudioReturn(appHomePath(segment), `${pathname}${search}`),
      state: designModeSelectArrival({ type: 'app', name: appName }),
    };
  }, [enabled, appName, phone, walled, apps, pathname, search]);
}

/** The banner: why the page saves nothing, and the link to the design mode. */
export function AppDesignModeBanner({ target, locale }: { target: AppDesignModeTarget; locale: string }) {
  return (
    <div
      data-testid="app-design-mode-banner"
      className="text-xs text-sky-900 border border-sky-300/70 bg-sky-50/70 rounded-md px-3 py-2.5 dark:text-sky-200 dark:border-sky-700/40 dark:bg-sky-950/20 flex items-start gap-2"
    >
      <PencilRuler className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
      <span className="flex-1">{t('engine.edit.appDesignModeHint', locale)}</span>
      <Link
        to={target.to}
        state={target.state}
        data-testid="app-design-mode-link"
        className="shrink-0 font-medium underline underline-offset-2 hover:no-underline"
      >
        {t('engine.edit.appDesignModeOpen', locale)}
      </Link>
    </div>
  );
}
