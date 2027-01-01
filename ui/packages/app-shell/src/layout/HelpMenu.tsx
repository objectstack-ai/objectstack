// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * HelpMenu — the console's 「?」 menu, drawn once and placed by its hosts
 * (objectstack#36111): the top bar (`AppHeader`), the page's top-right button
 * group (`ShellPageActions`), the Studio list's header and, on a phone, the
 * end of the app's menu on the app's home (objectstack#47584). One component,
 * so the hosts cannot drift, and the top bar's removal deletes a reference,
 * not a copy.
 *
 * Two triggers: the 「?」 icon button, and (`trigger="row"`) a row of the app's
 * menu, which names itself because a phone shows no tooltip.
 *
 * An aggregated menu rather than a bare external link:
 *  1. 「This app's docs」 — only inside an app whose package ships `doc`
 *     metadata (ADR-0046), read lazily on the first open (names and labels
 *     only; the list response omits `content`);
 *  2. 「All documentation」 — the in-product docs hub;
 *  3. 「Keyboard shortcuts」 — inside an app, the dialog the `?` key opens
 *     (C2/C3: the `?shortcuts=1` URL param); not in the phone's row, which has
 *     no keyboard to use them with;
 *  4. 「Online documentation」 — the public docs site;
 *  5. 「About」 — the ObjectStack version and the console's own build
 *     (objectui#12970, objectstack#35280);
 *  6. the platform stage — the product name and its Preview / Beta chip,
 *     while the platform is pre-GA (objectstack#39902; it rode the account
 *     menu before).
 */

import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  NeutralIconTile,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  cn,
} from '@object-ui/components';
import { BookOpen, ExternalLink, HelpCircle, Info, Keyboard, Layers } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { useAdapter } from '../providers/AdapterProvider.js';
import { useUrlOverlay } from '../hooks/useUrlOverlay.js';
import { KEYBOARD_SHORTCUTS_PARAM } from '../urlParams.js';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { AboutDialog } from './AboutDialog.js';
import { getConsoleBuild } from '../buildIdentity.js';
import { getPlatformStage, getProductName } from '../runtime-config.js';
import { PreviewBadge } from './PreviewBadge.js';

export interface HelpMenuProps {
  /** Inside an app: draws 「Keyboard shortcuts」. */
  inApp: boolean;
  /** The current app's package id, which owns the app's docs; absent outside an app. */
  appPackageId?: string;
  /**
   * `icon` (default): the 「?」 button of a bar. `row`: a row of the phone's app
   * menu, drawn like the menu's own; needs a `SidebarProvider` above it.
   */
  trigger?: 'icon' | 'row';
  /** The icon trigger's classes: each host sizes and hides it for its own bar. */
  triggerClassName?: string;
  /** The trigger's `data-testid`, for a host that addresses it. */
  triggerTestId?: string;
}

type HelpDoc = { name: string; label?: string; _packageId?: string };

export function HelpMenu({ inApp, appPackageId, trigger = 'icon', triggerClassName, triggerTestId }: HelpMenuProps) {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  // objectui#13231 — the menu navigates from a button, which no page's link
  // guard sees, so a departure asks first while a page holds unsaved edits.
  const leaveTo = (to: string) => confirmUnsavedLeave(() => navigate(to));
  const { openOverlay: openShortcuts } = useUrlOverlay(KEYBOARD_SHORTCUTS_PARAM);
  // Ephemeral, so component state, not a URL param — nobody shares a link to it.
  const [aboutOpen, setAboutOpen] = useState(false);
  const dataSource = useAdapter();
  const stage = getPlatformStage();
  const showsStage = stage === 'preview' || stage === 'beta';

  // `null` = not yet loaded, `[]` = loaded-but-empty.
  const [helpDocs, setHelpDocs] = useState<HelpDoc[] | null>(null);
  const loadHelpDocs = useCallback(async () => {
    if (helpDocs !== null) return; // fetch at most once per mount
    try {
      const client: any = dataSource?.getClient?.();
      if (!client?.meta?.getItems) {
        setHelpDocs([]);
        return;
      }
      const result: any = await client.meta.getItems('doc');
      // `meta.getItems` answers the `{ type, items: [...] }` envelope (or a
      // bare array from the ADR-0037 preview path) — the two shapes
      // `MetadataProvider`'s `extractItems` accepts. A `value` arm used to
      // trail them; measured zero producers emit `value` at THIS seam
      // (objectui#6917), so it is gone (AGENTS.md #0.1).
      const items: any[] = Array.isArray(result)
        ? result
        : Array.isArray(result?.items)
          ? result.items
          : [];
      setHelpDocs(
        items
          .map((it) => ({ name: it?.name, label: it?.label, _packageId: it?._packageId }))
          .filter((d) => d.name),
      );
    } catch {
      // Soft-degrade: docs are an optional feature — a failed fetch just
      // means the menu shows the static entries (All docs / Online docs).
      setHelpDocs([]);
    }
  }, [helpDocs, dataSource]);

  // Docs owned by the current app, matched by package id (the precise owner
  // link; ADR-0048). Empty outside an app, for an app that ships no docs, or
  // before the lazy read has run.
  const appDocs = appPackageId ? (helpDocs ?? []).filter((d) => d._packageId === appPackageId) : [];

  const row = trigger === 'row';
  const helpLabel = t('sidebar.helpTooltip', { defaultValue: 'Help & Documentation' });

  const menu = (
    <DropdownMenu onOpenChange={(open) => { if (open) void loadHelpDocs(); }}>
      <DropdownMenuTrigger asChild>
        {row ? (
          <SidebarMenuButton className="min-h-11 gap-3 rounded-xl" data-testid={triggerTestId}>
            <NeutralIconTile glyph={HelpCircle} size="md" className="-mx-0.5" />
            <span className="truncate">{helpLabel}</span>
          </SidebarMenuButton>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            className={triggerClassName}
            aria-label={helpLabel}
            data-testid={triggerTestId}
          >
            <HelpCircle className="h-4 w-4" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={row ? 'start' : 'end'}
        side={row ? 'top' : 'bottom'}
        className={cn('min-w-56 rounded-lg', row && '[&_[role=menuitem]]:min-h-11')}
        sideOffset={4}
      >
        {appDocs.length > 0 && appPackageId ? (
          <DropdownMenuItem
            className="cursor-pointer"
            onClick={() =>
              leaveTo(
                appDocs.length === 1
                  ? `/apps/${appPackageId}/docs/${appDocs[0].name}`
                  : `/apps/${appPackageId}/docs`,
              )
            }
          >
            <BookOpen className="me-2 h-4 w-4" />
            {t('help.appDocs', { defaultValue: "This app's docs" })}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem className="cursor-pointer" onClick={() => leaveTo('/docs')}>
          <Layers className="me-2 h-4 w-4" />
          {t('help.allDocs', { defaultValue: 'All documentation' })}
        </DropdownMenuItem>
        {inApp && !row ? (
          <DropdownMenuItem
            className="cursor-pointer"
            data-testid="action:keyboard-shortcuts:open"
            onClick={openShortcuts}
          >
            <Keyboard className="me-2 h-4 w-4" />
            {t('help.keyboardShortcuts', { defaultValue: 'Keyboard shortcuts' })}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="cursor-pointer">
          <a href="https://docs.objectstack.ai" target="_blank" rel="noopener noreferrer">
            <ExternalLink className="me-2 h-4 w-4" />
            {t('help.onlineDocs', { defaultValue: 'Online documentation' })}
          </a>
        </DropdownMenuItem>
        {/* About — names the ObjectStack version and the console's own
            build, on every variant (objectui#12970). */}
        <DropdownMenuItem
          className="cursor-pointer"
          data-testid="action:about:open"
          onClick={() => setAboutOpen(true)}
        >
          <Info className="me-2 h-4 w-4" />
          {t('help.about', { defaultValue: 'About' })}
        </DropdownMenuItem>
        {showsStage && (
          <>
            <DropdownMenuSeparator />
            <div
              className="flex items-center justify-between gap-2 px-2 py-1.5 text-xs text-muted-foreground"
              data-testid="help-menu-stage"
            >
              <span className="truncate">{getProductName()}</span>
              <PreviewBadge />
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      {row ? (
        <SidebarMenu>
          <SidebarMenuItem>{menu}</SidebarMenuItem>
        </SidebarMenu>
      ) : (
        menu
      )}
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} build={getConsoleBuild()} />
    </>
  );
}
