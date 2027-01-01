/**
 * The page bar of the Console `ObjectView` (`./ObjectView.tsx`), 48px tall
 * (objectstack#35548, `PageHeader`'s list posture): the object's icon tile
 * (objectstack#35985) and its plural name with the managed-by badge on the left.
 * Inside Setup a system-kept object's description stands under the name
 * (objectstack#47492, `useDescriptionResident`).
 * Above a list it is the page's first row and carries no acts of its own
 * (objectstack#36113): the shell's button group ends it, as it ends every
 * console page, and the page's acts end the list's view bar under it
 * (`ObjectViewBarTrailing`). Where no view bar draws them it carries them on
 * the right — the schema-driven toolbar, the ⋮ menu and the create button,
 * or their folded face. The view switcher is not here: it leads the view bar.
 * Moved out of `ObjectViewInner`'s JSX (objectstack#25992, slice 10). Every
 * value is passed in as a prop.
 */

import { createContext, useCallback, useContext, useId, useLayoutEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ObjectIconTile,
  ActionBarHostMenuContext,
} from '@object-ui/components';
import { ArrowUpDown, ChevronDown, Download, Loader2, Upload, MoreVertical } from 'lucide-react';
import type { ListExportDoor } from '@object-ui/plugin-list';
import type { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import {
  FavoriteMenuItem,
  ObjectSettingsMenuItem,
  useObjectSettingsGate,
  useObjectSettingsPath,
} from '../layout/SidebarItemMenu.js';
import type { useObjectListFavorite } from '../layout/SidebarItemMenu.js';
import { PageHeader } from '../layout/PageHeader.js';
import { PageHeaderPhoneDescription } from '../layout/PageHeaderPhoneDescription.js';
import { useInSetupApp } from '../console/setupApp.js';
import { ManagedByBadge } from '../components/ManagedByBadge.js';
import { EnvironmentListToolbar } from '../environment/EnvironmentListToolbar.js';
import { ListHeaderActionBar } from './objectViewHeaderLaunchGate.js';
import { arrangedHeaderActions, readActionLayoutArm, type ActionBarSchema, type ActionLayoutArm } from '@object-ui/types';
import { DesignModeHeaderPins, useObjectPins } from '../layout/DesignModeHeaderPins.js';
import type { PinCandidate } from '../layout/designModeHeaderPinsModel.js';
import type { useObjectViewToolbarAffordances } from './objectViewToolbarAffordances.js';
import type { useObjectViewHeaderToolbar } from './objectViewHeaderToolbar.js';
import type { useObjectViewHeaderChrome } from './objectViewHeaderChrome.js';
import type { ConsoleObjectViewProps } from './ObjectView.js';
import { toolbarActionRoom, useViewBarFold } from './viewBarFold.js';
import { useListPageScope } from '@object-ui/plugin-grid';

/**
 * objectstack#35446 — the list header's width under which it takes
 * `PageHeader`'s compact form: the folded actions (New labelled, Import and
 * the rest in the 「⋯」 menu). The `md` breakpoint, read against the header's
 * own width, so a main area narrowed by the AI panel, a small window or the
 * record drawer gets it, and a full-width list does not. (Since
 * objectstack#35548 the list bar draws no description at any width: it waits
 * in the ⋮.)
 */
const LIST_HEADER_COMPACT_WIDTH = 768;

/** The buckets whose rows belong to the system: a platform service writes them, or an admin keeps them for it. */
const SYSTEM_KEPT_BUCKETS: ReadonlySet<unknown> = new Set(['system-data', 'engine-owned']);

/**
 * objectstack#47492 — does this list page show its object's description all
 * the time? Only a system-kept object inside the Setup app does: its name
 * alone (「Search Terms」, 「Knowledge Sync State」) does not tell an
 * administrator what the page is for. Every other list keeps the description
 * in ⋮ More (objectstack#35878). Where this answers true no ⋮ menu repeats it.
 */
export function useDescriptionResident(objectDef: ConsoleObjectViewProps['objects'][number]): boolean {
    const inSetup = useInSetupApp();
    return inSetup && !!objectDef.description && SYSTEM_KEPT_BUCKETS.has((objectDef as { managedBy?: unknown }).managedBy);
}

export interface ObjectViewPageBarProps {
    objectDef: ConsoleObjectViewProps['objects'][number];
    objectPluralLabel: ReturnType<typeof useObjectLabel>['objectPluralLabel'];
    objectDesc: ReturnType<typeof useObjectLabel>['objectDescription'];
    createButton: ReturnType<typeof useObjectViewHeaderChrome>['createButton'];
    importShown: ReturnType<typeof useObjectViewHeaderChrome>['importShown'];
    setShowImport: Dispatch<SetStateAction<boolean>>;
    importDisabled: ReturnType<typeof useObjectViewToolbarAffordances>['importDisabled'];
    t: ReturnType<typeof useObjectTranslation>['t'];
    listActions: ReturnType<typeof useObjectViewToolbarAffordances>['listActions'];
    isEnvironmentList: ReturnType<typeof useObjectViewToolbarAffordances>['isEnvironmentList'];
    headerToolbarActions: ReturnType<typeof useObjectViewHeaderToolbar>['headerToolbarActions'];
    environmentEntitlements: ReturnType<typeof useObjectViewToolbarAffordances>['environmentEntitlements'];
    toolbarBar: ReturnType<typeof useObjectViewHeaderToolbar>['toolbarBar'];
    listFavorite: ReturnType<typeof useObjectListFavorite>;
    foldedHeaderActions: ReturnType<typeof useObjectViewHeaderChrome>['foldedHeaderActions'];
}

/** The toolbar buttons an unarranged list draws beside its ⋯ menu: `action:bar`'s own default. */
const TOOLBAR_MAX_BUTTONS = 3;

/**
 * objectstack#36113 — how the page's acts sit at the view bar's end: the
 * list's export door (`ListView`'s `toolbarTrailing` state), and whether the
 * list is too narrow for 「Import / Export」, which then folds into ⋮ More.
 */
export interface ObjectViewBarEnd {
    exportDoor?: ListExportDoor;
    folded: boolean;
    /** objectstack#42808 — the acts crowd out the view's name: Import and Export fold too where they are pinned. */
    crowded?: boolean;
    /** objectstack#42808 — how many toolbar buttons the bar has room for beside its ⋯ menu; absent ⇒ no limit. */
    actionRoom?: number;
}

/**
 * objectstack#35878 — the page's own acts, after the list's search at the
 * right end of the view bar (or of the page bar where no view bar draws them):
 * the schema-driven toolbar, the create button, then ⋮ More, last at the right
 * edge (objectstack#35678). The ⋮ menu holds what is not used every time:
 * Object settings first, for an admin (objectstack#36487), then the object's
 * description, unless the page header holds it (`useDescriptionResident`), and
 * the favorites entry (objectui#12427).
 *
 * objectstack#36113 — at the view bar's end (`barEnd`), Import and the list's
 * export are one 「Import / Export」 menu before the rest, folded into ⋮ More
 * where the bar has no room for it; on the page bar Import stays in ⋮ More.
 */
export function ObjectViewPageBarActions({
    objectDef,
    objectDesc,
    createButton,
    importShown,
    setShowImport,
    importDisabled,
    t,
    listActions,
    isEnvironmentList,
    headerToolbarActions,
    environmentEntitlements,
    toolbarBar,
    listFavorite,
    barEnd,
}: ObjectViewPageBarProps & { barEnd?: ObjectViewBarEnd }) {
    // Not where the page header holds it already (objectstack#47492).
    const descriptionResident = useDescriptionResident(objectDef);
    const description = objectDef.description && !descriptionResident ? objectDesc(objectDef) : undefined;
    // objectstack#36487 — Object settings: this object in Studio, for the
    // principal the app bar's Studio entry is drawn for. The app is the one
    // the list's route names, as for the page's favorite.
    const { appName } = useParams();
    const objectSettingsPath = useObjectSettingsGate(
        useObjectSettingsPath({ appSegment: appName, objectName: objectDef?.name }),
    );
    // objectstack#36366 — the object's list scope arrangement
    // (`actionLayout.list`): `pinned` is the header's buttons, in order, the
    // page's Import and Export among them (`$import`, `$export`), and `more`
    // orders the toolbar's ⋯. Absent: the header's own choice, as before.
    // Under the design mode the arrangement staged there is drawn (`useObjectPins`).
    const objectPins = useObjectPins(objectDef);
    const listArm = isEnvironmentList ? undefined : readActionLayoutArm(objectPins.list);
    // A crowded bar draws no pin of theirs: both wait in ⋮ More (objectstack#42808).
    const importPinned = !!listArm?.pinned.includes('$import') && importShown && !barEnd?.crowded;
    const exportPinned = !!listArm?.pinned.includes('$export') && !!barEnd?.exportDoor && !barEnd.crowded;
    // A pinned Import or Export is a button of its own, out of the menus.
    const importInMenus = importShown && !importPinned;
    const exportDoor = exportPinned ? undefined : barEnd?.exportDoor;
    // 「Import / Export」 is drawn at the view bar's end while it fits; folded,
    // and on the page bar, its entries are ⋮ More's.
    const ioAtEnd = !!barEnd && !barEnd.folded && !barEnd.crowded && (importInMenus || !!exportDoor);
    const ioInMore = !ioAtEnd;
    // The ⋮ menu: Object settings, the description (no longer a resident
    // subtitle), Import and the favorites entry — the page's once-in-a-while
    // acts.
    const moreShown = !!objectSettingsPath || !!description || !!listFavorite || (ioInMore && (importInMenus || !!exportDoor));
    const drawsToolbar = !!listActions?.some((a: any) => a.locations?.includes('list'));
    // objectstack#40749 — one "more" menu per list header: where the page draws
    // the toolbar's `action:bar`, the ⋮ entries end that bar's ⋯ menu
    // (`ActionBarHostMenuContext`) and no ⋮ is drawn beside it. The
    // environment list's toolbar is its own component, not that bar, so it
    // keeps the ⋮; so does a page with no toolbar.
    const moreEntries = moreShown ? (
        <ObjectViewMoreMenuEntries
            objectSettingsPath={objectSettingsPath}
            description={description}
            importShown={ioInMore && importInMenus}
            setShowImport={setShowImport}
            importDisabled={importDisabled}
            exportDoor={ioInMore ? exportDoor : undefined}
            listFavorite={listFavorite}
            t={t}
        />
    ) : null;
    const moreInToolbar = !!moreEntries && drawsToolbar && !isEnvironmentList;
    const actionRoom = barEnd?.actionRoom ?? Infinity;
    return (
        <>
            {ioAtEnd && (
              <ObjectViewImportExportMenu
                importShown={importInMenus}
                setShowImport={setShowImport}
                importDisabled={importDisabled}
                exportDoor={exportDoor}
                t={t}
              />
            )}

            {listArm ? (
              <PinnedListHeaderActions
                arm={listArm}
                toolbarBar={drawsToolbar ? toolbarBar : undefined}
                actionRoom={actionRoom}
                hostMenu={moreInToolbar ? moreEntries : null}
                importButton={importPinned ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="shadow-none h-7 gap-1 px-2 text-sm font-normal"
                    onClick={() => setShowImport(true)}
                    disabled={importDisabled}
                    title={t('console.objectView.importTitle')}
                    data-testid="object-view-import-pinned"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{t('console.objectView.import')}</span>
                  </Button>
                ) : null}
                exportButton={exportPinned && barEnd?.exportDoor ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        className="shadow-none h-7 gap-1 px-2 text-sm font-normal"
                        data-testid="object-view-export-pinned"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>{t('list.export', { defaultValue: 'Export' })}</span>
                        <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className={barEnd.exportDoor.grantLink ? 'w-64' : 'w-56'}>
                      <ExportMenuItems exportDoor={barEnd.exportDoor} t={t} />
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              />
            ) : (
              /* Schema-driven toolbar actions */
              drawsToolbar && (
                isEnvironmentList ? (
                  <EnvironmentListToolbar
                    actions={headerToolbarActions}
                    entitlements={environmentEntitlements}
                  />
                ) : (
                <ActionBarHostMenuContext.Provider value={moreInToolbar ? moreEntries : null}>
                  <ListHeaderActionBar
                    schema={actionRoom < TOOLBAR_MAX_BUTTONS ? { ...toolbarBar, maxVisible: actionRoom } : toolbarBar}
                  />
                </ActionBarHostMenuContext.Provider>
                )
              )
            )}

            {/* Primary action (see `createButton`), then ⋮ More last. */}
            {createButton}

            {moreShown && !moreInToolbar && (
              <ObjectViewMoreMenu
                objectSettingsPath={objectSettingsPath}
                description={description}
                importShown={ioInMore && importInMenus}
                setShowImport={setShowImport}
                importDisabled={importDisabled}
                exportDoor={ioInMore ? exportDoor : undefined}
                listFavorite={listFavorite}
                t={t}
              />
            )}

            {/* objectstack#36366 — the design mode's 「Header buttons」, last. */}
            {!isEnvironmentList && (
              <DesignModeHeaderPins
                objectDef={objectDef}
                page="list"
                actions={(headerToolbarActions ?? []) as Record<string, unknown>[]}
                builtins={listPinBuiltins(importShown, !!barEnd?.exportDoor, t)}
              />
            )}
        </>
    );
}

/** The list page's built-ins this reader is offered to pin: its Import and its Export, where the page draws them. */
function listPinBuiltins(importShown: boolean, exportShown: boolean, t: ObjectViewPageBarProps['t']): PinCandidate[] {
    return [
        ...(importShown ? [{ id: '$import', label: String(t('console.objectView.import')) }] : []),
        ...(exportShown ? [{ id: '$export', label: String(t('list.export', { defaultValue: 'Export' })) }] : []),
    ];
}

/**
 * objectstack#36366 — the list header's pinned buttons, in `pinned` order:
 * each pinned action of the toolbar (`arrangedHeaderActions`), and the page's
 * pinned Import and Export where they are offered. Every other toolbar action
 * is in the toolbar's own ⋯ menu, drawn after them, the ones `more` names
 * first, in that order. A `$import` / `$export` is only ever pinned (the
 * schema refuses one in `more`); not pinned, it stays in the page's Import /
 * Export entries. A name naming nothing this reader is offered draws nothing.
 */
function PinnedListHeaderActions({
    arm,
    toolbarBar,
    actionRoom,
    hostMenu,
    importButton,
    exportButton,
}: {
    arm: ActionLayoutArm;
    toolbarBar?: ActionBarSchema;
    /** objectstack#42808 — pinned actions past this many wait in the ⋯ menu, the first ones there. */
    actionRoom: number;
    /** objectstack#40749 — the page's ⋮ entries, for the ⋯ that ends the row; `null` ⇒ the page draws its own ⋮. */
    hostMenu?: ReactNode;
    importButton: ReactNode;
    exportButton: ReactNode;
}) {
    let room = actionRoom;
    const arranged = arrangedHeaderActions<any>((toolbarBar?.actions ?? []) as any[], arm, 'list')
        .map((action) => (action?.component === 'action:menu' || room-- > 0 ? action : { ...action, component: 'action:menu' }));
    const byName = new Map<string, any>();
    for (const action of arranged) {
        if (action?.component !== 'action:menu' && typeof action?.name === 'string') byName.set(action.name, action);
    }
    const rest = arranged.filter((action) => action?.component === 'action:menu');
    // Runs of adjacent pinned actions share one bar, so a built-in pinned
    // between two actions sits between their buttons.
    const parts: ReactNode[] = [];
    let run: any[] = [];
    const flush = () => {
        if (run.length === 0 || !toolbarBar) return;
        parts.push(
            <ListHeaderActionBar
                key={`run-${parts.length}`}
                schema={{ ...toolbarBar, actions: run, maxVisible: run.length, mobileMaxVisible: run.length }}
            />,
        );
        run = [];
    };
    for (const pin of arm.pinned) {
        if (pin === '$import' || pin === '$export') {
            flush();
            const button = pin === '$import' ? importButton : exportButton;
            if (button) parts.push(<span key={pin} className="contents">{button}</span>);
            continue;
        }
        const action = byName.get(pin);
        if (action) run.push(action);
    }
    flush();
    // The ⋯ ends the row, and the page's ⋮ entries end it (objectstack#40749):
    // drawn for those entries alone when no toolbar action is left for it.
    if ((rest.length > 0 || hostMenu) && toolbarBar) {
        parts.push(
            <ActionBarHostMenuContext.Provider key="rest" value={hostMenu ?? null}>
                <ListHeaderActionBar schema={{ ...toolbarBar, actions: rest }} />
            </ActionBarHostMenuContext.Provider>,
        );
    }
    return <>{parts}</>;
}

export interface ObjectViewMoreMenuProps extends Pick<ObjectViewPageBarProps, 'importShown' | 'setShowImport' | 'importDisabled' | 'listFavorite' | 't'> {
    /**
     * objectstack#36487 — where Object settings goes, already passed by the
     * gate (`useObjectSettingsGate`): the menu's first entry. Absent ⇒ none.
     */
    objectSettingsPath?: string | null;
    /** The object's description, the first line after Object settings; absent ⇒ none. */
    description?: string;
    /** The list's export door, after Import (objectstack#36113: a narrow view bar); absent ⇒ none. */
    exportDoor?: ListExportDoor;
    /** Items before the rest (the phone's 「Select」, objectstack#35883). */
    leading?: ReactNode;
    /** The trigger's class: the page bar's 28 px, or the phone top row's 44 px. */
    triggerClassName?: string;
}

/**
 * The page's ⋮ More: Object settings (objectstack#36487), the object's
 * description, Import and the favorites entry (objectui#12427), at the right edge of the view bar from `sm` up and of
 * the phone's top row below it (objectstack#35883), where 「Select」 leads it.
 * From `sm` up Import, with the list's export after it, is here only while the
 * view bar has no room for 「Import / Export」 (objectstack#36113, objectstack#42808).
 */
export function ObjectViewMoreMenu({
    leading,
    triggerClassName = 'shadow-none h-7 w-7 px-0',
    t,
    ...entries
}: ObjectViewMoreMenuProps) {
    return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    variant="ghost"
                    className={triggerClassName}
                    aria-label={t('detail.moreActions', { defaultValue: 'More actions' })}
                    data-testid="object-view-more-actions"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <ObjectViewMoreMenuEntries leading={leading} t={t} {...entries} />
                </DropdownMenuContent>
              </DropdownMenu>
    );
}

/**
 * objectstack#40749 — the ⋮ menu's entries, without a trigger of their own:
 * drawn by `ObjectViewMoreMenu`, or handed to the toolbar's `action:bar`
 * (`ActionBarHostMenuContext`) to end its one ⋯ menu where the page draws a
 * toolbar, so a list page shows one "more" menu, not two.
 */
export function ObjectViewMoreMenuEntries({
    objectSettingsPath,
    description,
    importShown,
    setShowImport,
    importDisabled,
    exportDoor,
    listFavorite,
    leading,
    t,
}: Omit<ObjectViewMoreMenuProps, 'triggerClassName'>) {
    const afterSettings = !!description || importShown || !!exportDoor || !!listFavorite;
    const rest = !!objectSettingsPath || afterSettings;
    return (
                <>
                  {leading}
                  {leading && rest && <DropdownMenuSeparator />}
                  {/* objectstack#36487 — first: the object's own settings
                      lead the menu of the page that lists it. */}
                  {objectSettingsPath && (
                    <>
                      <ObjectSettingsMenuItem path={objectSettingsPath} testId="object-view-object-settings" />
                      {afterSettings && <DropdownMenuSeparator />}
                    </>
                  )}
                  {description && (
                    <>
                      <DropdownMenuLabel
                        className="text-xs font-normal leading-5 text-muted-foreground whitespace-normal"
                        data-testid="object-view-description"
                      >
                        {description}
                      </DropdownMenuLabel>
                      {(importShown || exportDoor || listFavorite) && <DropdownMenuSeparator />}
                    </>
                  )}
                  {/* [#5142] `objectCanImport && importVisible` — the object-level
                      verdict, then the toolbar-scope `visibleWhen` layer on top of
                      it. Greyed, not gone, is the `disabledWhen` case. */}
                  {importShown && (
                    <DropdownMenuItem
                      onSelect={() => setShowImport(true)}
                      disabled={importDisabled}
                      title={t('console.objectView.importTitle')}
                      data-testid="object-view-import-button"
                    >
                      <Upload className="h-4 w-4" />
                      <span>{t('console.objectView.import')}</span>
                    </DropdownMenuItem>
                  )}
                  {exportDoor && <ExportMenuItems exportDoor={exportDoor} t={t} />}
                  {listFavorite && (
                    <FavoriteMenuItem
                      isFavorite={listFavorite.isFavorite}
                      onToggle={listFavorite.toggle}
                      elsewhere={listFavorite.elsewhere}
                      testId="object-view-favorite"
                    />
                  )}
                </>
    );
}

/**
 * The list's export entries, one per format, then the last export's failure —
 * what the 视图设置 footer offers too, through the same door
 * (`ListExportDoor`).
 */
function ExportMenuItems({ exportDoor, t }: { exportDoor: ListExportDoor; t: ObjectViewPageBarProps['t'] }) {
    const reasonId = useId();
    // objectstack#44901 — this reader lacks only the export grant and may give
    // it: Export stands disabled, its reason in view and the link beneath it.
    if (exportDoor.grantLink) {
        return (
            <>
                <DropdownMenuItem disabled aria-describedby={reasonId} data-testid="object-view-export-grant-entry">
                    <Download className="h-4 w-4" />
                    <span>{t('list.export', { defaultValue: 'Export' })}</span>
                </DropdownMenuItem>
                <DropdownMenuLabel
                    id={reasonId}
                    className="py-0 text-xs font-normal leading-xs-prose text-muted-foreground whitespace-normal"
                    data-testid="object-view-export-grant-reason"
                >
                    {t('list.exportGrantNeeded')}
                </DropdownMenuLabel>
                <DropdownMenuItem asChild className="text-xs text-primary">
                    <a
                        href={exportDoor.grantLink.href}
                        onClick={exportDoor.grantLink.onClick}
                        aria-describedby={reasonId}
                        data-testid="object-view-export-grant-link"
                    >
                        {t('list.openPermissionSets')}
                    </a>
                </DropdownMenuItem>
            </>
        );
    }
    return (
        <>
            {exportDoor.formats.map((format) => (
                <DropdownMenuItem
                    key={format}
                    disabled={exportDoor.busy}
                    onSelect={() => exportDoor.run(format)}
                    data-testid={`object-view-export-${format}`}
                >
                    {exportDoor.busy
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : <Download className="h-4 w-4" />}
                    <span>{t('list.exportAs', { format: format.toUpperCase(), defaultValue: 'Export as {{format}}' })}</span>
                </DropdownMenuItem>
            ))}
            {exportDoor.error && (
                <DropdownMenuLabel role="alert" className="text-xs font-normal text-destructive whitespace-normal" data-testid="object-view-export-error">
                    {exportDoor.error}
                </DropdownMenuLabel>
            )}
        </>
    );
}

/**
 * objectstack#36113 — 「Import / Export」 at the view bar's end: Import, then
 * one entry per export format. Named for what it holds: only 「Import」 or only
 * 「Export」 when the reader is offered one of the two.
 */
export function ObjectViewImportExportMenu({
    importShown,
    setShowImport,
    importDisabled,
    exportDoor,
    t,
}: Pick<ObjectViewMoreMenuProps, 'importShown' | 'setShowImport' | 'importDisabled' | 'exportDoor' | 't'>) {
    const label = importShown && exportDoor
        ? t('console.objectView.importExport', { defaultValue: 'Import / Export' })
        : importShown
            ? t('console.objectView.import', { defaultValue: 'Import' })
            : t('list.export', { defaultValue: 'Export' });
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button
                    size="sm"
                    variant="outline"
                    // 28px and 14px, like every control of the list's bars
                    // (objectstack#35548).
                    className="shadow-none h-7 gap-1 px-2 text-sm font-normal"
                    data-testid="object-view-import-export"
                >
                    <ArrowUpDown className="h-3.5 w-3.5" />
                    <span>{label}</span>
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className={exportDoor?.grantLink ? 'w-64' : 'w-56'}>
                {/* [#5142] the same verdict pair as the page bar's Import. */}
                {importShown && (
                    <DropdownMenuItem
                        onSelect={() => setShowImport(true)}
                        disabled={importDisabled}
                        title={t('console.objectView.importTitle')}
                        data-testid="object-view-import-button"
                    >
                        <Upload className="h-4 w-4" />
                        <span>{t('console.objectView.import')}</span>
                    </DropdownMenuItem>
                )}
                {importShown && exportDoor && <DropdownMenuSeparator />}
                {exportDoor && <ExportMenuItems exportDoor={exportDoor} t={t} />}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

export function ObjectViewPageHeader({ hosted = false, comments, ...props }: ObjectViewPageBarProps & {
    /**
     * objectstack#36113 — the list's view bar carries the page's acts
     * (`ListViewBarHostContext`): this bar is the page's first row, the
     * object's icon and name, and draws none of them.
     */
    hosted?: boolean;
    /**
     * objectstack#39085 — the comments icon that opens the page's comments
     * column, first in the shell's button group; drawn whether or not the
     * view bar hosts the page's acts.
     */
    comments?: ReactNode;
}) {
    const { objectDef, objectPluralLabel, objectDesc, foldedHeaderActions } = props;
    const actionProps = props;
    const pluralLabel = objectPluralLabel(objectDef);
    // objectstack#35554 — this page column is a list page's scope
    // (`useListPageScope`, `@object-ui/plugin-grid`): the list in it draws no
    // row-end controls. A selection changes nothing up here: the list floats
    // its own selection bar at its bottom (objectstack#35678).
    const [pageColumn, setPageColumn] = useState<HTMLElement | null>(null);
    const headerRootRef = useCallback((el: HTMLDivElement | null) => {
        setPageColumn(el?.parentElement ?? null);
    }, []);
    useListPageScope(pageColumn);
    const residentDescription = useDescriptionResident(objectDef) ? objectDesc(objectDef) : undefined;
    return (
             <>
             {/* The phone's page bar names the page up to 767 px, so this row, when
                 the view bar carries the page's buttons, starts above it
                 (objectstack#46632). Below, the managed-by chip an app builder
                 sees goes with the row. */}
             <div className={hosted ? 'hidden md:block' : 'hidden sm:block'} ref={headerRootRef}>
             <PageHeader
                 posture="list"
                 // The object's plural: the page lists its records (objectui#11696).
                 // The view is named in the view bar below, by its switcher.
                 title={pluralLabel}
                 // A system-kept object's description, in Setup only
                 // (objectstack#47492): the line Setup's posture keeps for it.
                 subtitle={residentDescription}
                 // The kind chip, in the header's own slot after the title
                 // (objectui#12606).
                 badge={<ManagedByBadge object={objectDef as any} />}
                 // The object's tile, in the colour the menu draws it in
                 // (objectstack#35985).
                 iconTile={<ObjectIconTile icon={(objectDef as any)?.icon} color={(objectDef as any)?.color} />}
                 actions={hosted ? undefined : <ObjectViewPageBarActions {...actionProps} />}
                 foldedActions={hosted ? undefined : foldedHeaderActions}
                 compactBelow={hosted ? undefined : LIST_HEADER_COMPACT_WIDTH}
                 comments={comments}
             />
             </div>
             {/* The same line where this row is not drawn: the phone's top row
                 names the page, and the text follows it (objectstack#47492). */}
             {residentDescription && (
               <div
                 className={cn('shrink-0 px-4 pb-1', hosted ? 'md:hidden' : 'sm:hidden')}
                 data-testid="object-view-phone-description"
               >
                 <PageHeaderPhoneDescription>{residentDescription}</PageHeaderPhoneDescription>
               </div>
             )}
             </>
    );
}

/**
 * objectstack#35878 — told when the list's view bar draws the page's acts
 * (`ObjectViewBarTrailing` is mounted): the page bar then draws none of its
 * own, only the object's icon and name (objectstack#36113: the object's row,
 * then the view bar, then the condition row). Provided by the page column;
 * absent ⇒ nothing listens and the page bar keeps its acts.
 */
export const ListViewBarHostContext = createContext<((hosted: boolean) => void) | null>(null);

/** The page column's marker: the scope a view bar's selection slot speaks for. */
export const OBJECT_VIEW_PAGE_COLUMN_ATTR = 'data-object-view-page-column';

/**
 * The view bar's right end, added in both faces: the bar ends 8px in, and the
 * last control there is ⋮, a 28px box around a 16px icon, so 2px more puts
 * that icon's edge 16px in, where the footer's padding ends (objectstack#35663).
 */
export const VIEW_BAR_END_INSET = 'sm:pe-0.5';

/**
 * objectstack#36113 — the list's width under which 「Import / Export」 always
 * folds into ⋮ More (a wider bar folds it when its acts crowd out the view's
 * name, `./viewBarFold.ts`): `56rem`, where the 视图设置 trigger drops its label too
 * (`ListView`'s `@[56rem]/list`).
 */
export const VIEW_BAR_IO_FOLD_WIDTH = 896;

/** The list's own box: `ListView`'s root, the `list` query container. */
const LIST_CONTAINER_SELECTOR = '[class~="@container/list"]';

/** Is `el` narrower than `width`? `false` until it is laid out. */
function useNarrowerThan(el: HTMLElement | null, width: number): boolean {
    const [narrow, setNarrow] = useState(false);
    useLayoutEffect(() => {
        if (!el) return undefined;
        // A box not laid out (zero wide) is not narrow: nothing is measured.
        const read = () => {
            const measured = el.getBoundingClientRect().width;
            setNarrow(measured > 0 && measured < width);
        };
        read();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(read);
        observer.observe(el);
        return () => observer.disconnect();
    }, [el, width]);
    return narrow;
}

/**
 * objectstack#35878 — the right end of the view bar: the list's own tools (its
 * search), then the page's acts (`ObjectViewPageBarActions`: create, then ⋮
 * More at the edge, objectstack#35678). A selection changes nothing here: the
 * list floats its own selection bar at its bottom (objectstack#35678). The
 * page column is registered as a list page's scope (`useListPageScope`), so
 * its list draws no row-end controls. The page's acts are drawn from `sm` up;
 * a phone keeps its floating create button.
 *
 * objectstack#36113 — the bar is the page's second row: the object's row above
 * it ends with the shell's button group (`PageHeader`). Its end reads
 * 「search · Import / Export · New Account · ⋮」; while the list is narrower
 * than `VIEW_BAR_IO_FOLD_WIDTH`, 「Import / Export」 folds into ⋮ More (the
 * search's keyword hides first below `48rem`, in `ListView`'s own bar).
 *
 * objectstack#42808 — and at any width at which the open view's name would
 * not be readable beside the acts, 「Import / Export」 and then the toolbar's
 * buttons fold into that menu (`useViewBarFold`).
 */
export function ObjectViewBarTrailing({ tools, exportDoor, ...props }: ObjectViewPageBarProps & { tools: ReactNode; exportDoor?: ListExportDoor }) {
    const setHosted = useContext(ListViewBarHostContext);
    useLayoutEffect(() => {
        if (!setHosted) return undefined;
        setHosted(true);
        return () => setHosted(false);
    }, [setHosted]);
    const [pageColumn, setPageColumn] = useState<HTMLElement | null>(null);
    const [list, setList] = useState<HTMLElement | null>(null);
    const [end, setEnd] = useState<HTMLElement | null>(null);
    const rootRef = useCallback((el: HTMLDivElement | null) => {
        setEnd(el);
        setPageColumn(el?.closest<HTMLElement>(`[${OBJECT_VIEW_PAGE_COLUMN_ATTR}]`) ?? null);
        // The list's own box, the `@container/list` its bar's container
        // queries read, so this fold and theirs read one width.
        setList(el?.closest<HTMLElement>(LIST_CONTAINER_SELECTOR) ?? null);
    }, []);
    useListPageScope(pageColumn);
    const narrow = useNarrowerThan(list, VIEW_BAR_IO_FOLD_WIDTH);
    const { objectDef, isEnvironmentList, listActions, toolbarBar, importShown, t } = props;
    const objectPins = useObjectPins(objectDef);
    const pinned = isEnvironmentList ? undefined : readActionLayoutArm(objectPins.list)?.pinned;
    const actions = listActions?.length ? toolbarBar.actions ?? [] : [];
    // The environment list's toolbar is its own component and folds nothing. A
    // `?runAction=` deep link runs from the button that carries it: moving it to
    // the menu would mount it, and run it, a second time, so it folds once spent.
    const buttons = isEnvironmentList || actions.some((a) => (a as { autoTrigger?: unknown }).autoTrigger === true)
        ? 0
        : pinned ? pinned.length : Math.min(TOOLBAR_MAX_BUTTONS, actions.length);
    const fold = useViewBarFold(list, end, {
        buttons,
        acts: JSON.stringify([
            t('console.objectView.importExport', { defaultValue: 'Import / Export' }),
            importShown,
            !!exportDoor,
            pinned,
            actions.map((a) => [a.name, a.label, a.component]),
        ]),
    });
    return (
        <div
            ref={rootRef}
            className={cn(VIEW_BAR_END_INSET, 'flex shrink-0 items-center gap-0.5')}
            data-testid="list-view-bar-end"
        >
            <div className="flex items-center gap-0.5" data-testid="list-view-bar-tools">
                {tools}
                <span className="hidden items-center gap-1 ps-1 sm:flex" data-testid="list-view-bar-actions">
                    <ObjectViewPageBarActions {...props} barEnd={{ exportDoor, folded: narrow, crowded: fold > 0, actionRoom: toolbarActionRoom(fold, buttons) }} />
                </span>
            </div>
        </div>
    );
}
