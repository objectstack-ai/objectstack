// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 「Customize home」, at the top right of the workbench home from the
 * desktop-home width up (objectstack#46560): straight to the page this home is
 * drawn from, in Studio's page editor. The home's menu is the workbench app's
 * own, in the same package there.
 *
 * Drawn for whoever may save a customization of the workbench: the design
 * mode's own condition (`SidebarAppMenu`), a package Studio lists, and no
 * organization wall in front of a read-only one.
 *
 * It sits at the corner the shell's floating 「Ask AI」 is pinned to, so the
 * shell's own button group is drawn beside it and the floating one goes away
 * (objectstack#48306). Nobody else's header changes.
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
import { appStudioSurfacePath } from '../../utils/appRoute.js';
import { HeaderAssistantGroup } from '../../views/setup/HeaderAssistantGroup.js';

export function CustomizeHomeButton({ workbench, pageName }: { workbench: unknown; pageName: string }) {
  const { t } = useObjectTranslation();
  const { user } = useAuth();
  const posture = useTenancyPosture();
  const entry = useStudioEntryGate(
    appStudioSurfacePath(workbench as Parameters<typeof appStudioSurfacePath>[0], true, { type: 'page', name: pageName }),
  );
  if (!entry) return null;
  if (entry.posture === 'view' && postureHasOrgWall(posture) && user?.isPlatformAdmin !== true) return null;
  return (
    // Wraps where the page is narrower than the buttons: the assistant and the
    // sidebar both open on a small desktop window.
    <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
      <Button asChild variant="outline" size="sm" className="shrink-0">
        <Link to={entry.path} data-testid="workbench-customize-home">
          <SlidersHorizontal aria-hidden />
          {t('workbench.customizeHome', { defaultValue: 'Customize home' })}
        </Link>
      </Button>
      <HeaderAssistantGroup className="shrink-0" />
    </div>
  );
}
