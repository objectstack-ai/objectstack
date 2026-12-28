// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 「Customize home」, at the top right of the workbench home from the
 * desktop-home width up (objectstack#46560): the way to the workbench's package
 * in Studio, where the home page and the home's menu both are.
 *
 * Drawn for whoever may save a customization of the workbench: the design
 * mode's own condition (`SidebarAppMenu`), a package Studio lists, and no
 * organization wall in front of a read-only one.
 *
 * @module
 */

import { Link } from 'react-router-dom';
import { SlidersHorizontal } from 'lucide-react';
import { Button } from '@object-ui/components';
import { useAuth } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { useStudioEntryGate } from '../../hooks/useStudioDesignGate.js';
import { postureHasOrgWall, useTenancyPosture } from '../../hooks/useTenancyPosture.js';
import { appStudioDesignPath } from '../../utils/appRoute.js';

export function CustomizeHomeButton({ workbench }: { workbench: unknown }) {
  const { t } = useObjectTranslation();
  const { user } = useAuth();
  const posture = useTenancyPosture();
  const entry = useStudioEntryGate(appStudioDesignPath(workbench as Parameters<typeof appStudioDesignPath>[0], true));
  if (!entry) return null;
  if (entry.posture === 'view' && postureHasOrgWall(posture) && user?.isPlatformAdmin !== true) return null;
  return (
    <Button asChild variant="outline" size="sm" className="shrink-0">
      <Link to={entry.path} data-testid="workbench-customize-home">
        <SlidersHorizontal aria-hidden />
        {t('workbench.customizeHome', { defaultValue: 'Customize home' })}
      </Link>
    </Button>
  );
}
