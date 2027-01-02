// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * WorkbenchHomePage — the workbench's home (`workbench:home`), the component
 * its 首页 / Home menu entry mounts. Drawn inside the app shell like any app
 * page, so it keeps the shell's sidebar, header and tokens.
 *
 * The arrangement is a served page, `workbench_home`, which the workbench
 * package registers (`@objectstack/platform-objects/pages`): its regions hold
 * the home's blocks by type, in order, and this component draws them through
 * the workbench's block registry (`workbenchHomeBlocks.tsx`). The default
 * page draws, top to bottom: the greeting and the line summing up what is
 * waiting; the ask-AI slot; the app Dock below the desktop-home width (one
 * untitled row of product apps, then 「All apps」; on a phone a four-by-two grid,
 * objectstack#39886, with the workbench's menu entries under it,
 * objectstack#46639; a desktop lists the apps in the
 * home's left menu, objectstack#46560); then one column, the full width of the page: 「Today」
 * (approvals, notifications), 「Recent」 on a phone
 * (objectstack#39948), the 「Add app」 start wizard (objectstack#39874), the
 * builder's pending drafts, the activity feed, on a desktop with 「Recent」 on
 * its right (objectstack#46560), and the connect-an-AI-assistant card.
 *
 * The blocks share one reading, taken here: what the retired home read, and
 * for a page that names `workbench:tasks` (the default does not), the open
 * tasks assigned to the person (`sys_task`, `useWorkbenchTasks`) once, which
 * fills the task card, the ask slot's overdue chip and the
 * greeting's task count (objectstack#39873).
 *
 * Each block may carry the page component's `visibleWhen`; the home draws it
 * only where the predicate holds, so an enterprise's `.custom` override of
 * `workbench_home` (ADR-0146) can reorder, hide and gate the blocks per
 * position (objectstack#39891).
 *
 * The page is read by name, in parallel with the launcher's `/me/apps` read
 * the home already holds for. An environment that does not serve it draws the
 * page-not-found state, as any app page that does not resolve does: the
 * arrangement has one copy, the served one.
 *
 * @module
 */

import { Fragment, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Empty, EmptyDescription, EmptyTitle } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useWorkspaceAdminStatus } from '@object-ui/auth';
import { SchemaRenderer, toPredicateInput, useCondition } from '@object-ui/react';
import { FileText } from 'lucide-react';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { useHomeInbox } from '../../hooks/useHomeInbox.js';
import { useInfoRequestedOfMe } from '../../hooks/useInfoRequestedOfMe.js';
import { useInboxBell } from '../../hooks/useInboxBell.js';
import { useLauncherApps } from '../../hooks/useLauncherApps.js';
import { readItemPreferLocal, useReadItemsByName } from '../../hooks/useObjectPresence.js';
import { useLastApp } from '../../context/LastAppProvider.js';
import { usePhoneViewport } from '../../hooks/usePhoneViewport.js';
import { useDesktopHome } from '../../hooks/useDesktopHome.js';
import { useApprovalsServed } from '../../hooks/useApprovalsServed.js';
import { useHeldAnswer } from '../../hooks/useHeldAnswer.js';
import { useListScrollRestore } from '../../views/metadata-admin/useListScrollRestore.js';
import { filterActiveApps, resolveHostAppSegment } from '../../utils/index.js';
import { resolveApprovalsHostSegment } from '../../utils/appRoute.js';
import { isProductApp } from '../../utils/homePath.js';
import { useShellSidebarExpandSlot } from '../../layout/shellPageActionsSlot.js';
import { RouteMetadataSkeleton } from '../ConsoleBootShell.js';
import { DeploymentNotice } from '../deployment-notice/DeploymentNotice.js';
import { RecoveryPasswordReminder } from '../home/RecoveryPasswordReminder.js';
import { homeWorkSummary, type HomeWorkSummaryTasks } from '../home/HomeGreeting.js';
import { useHomeRecentRows } from '../home/useHomeRecentRows.js';
import { usePendingDraftsRow } from '../home/HomePage.js';
import { WORKBENCH_APP_PACKAGE_ID } from '../workbenchApp.js';
import { useWorkbenchTasks, type WorkbenchTasksReading } from './WorkbenchTaskColumn.js';
import { overdueTaskCount } from './workbenchAskSuggestions.js';
import { CustomizeHomeButton } from './CustomizeHomeButton.js';
import { HomeMenuBlock } from './HomeMenuBlock.js';
import {
  workbenchHomeBlock,
  workbenchHomeHasTasks,
  workbenchHomeLayout,
  workbenchHomeLines,
  workbenchHomeOpensWithGreeting,
  type WorkbenchHomeBlockEntry,
  type WorkbenchHomeData,
} from './workbenchHomeBlocks.js';
import { resolveSetupAppPath } from '../ConsoleShell.js';

/** The served page the home draws (`@objectstack/platform-objects/pages`). */
export const WORKBENCH_HOME_PAGE_NAME = 'workbench_home';

/** A block's predicate binds no row: the console's scope alone (one object, AGENTS.md #10). */
const NO_PREDICATE_CONTEXT: Record<string, unknown> = {};

/** The region drawn as the home's one full-width column. */
const MAIN_REGION = 'main';

export function WorkbenchHomePage() {
  const navigate = useNavigate();
  const { t, language } = useObjectTranslation();
  // The app this page is open in — the workbench, by its menu entry.
  const { appName } = useParams<{ appName?: string }>();
  const metadata = useMetadata();
  const { apps, loading, getTypeStatus } = metadata;
  const activeApps = filterActiveApps(apps);
  const launcher = useLauncherApps(apps);
  const { isResolved: isAdminResolved } = useWorkspaceAdminStatus();
  const inbox = useHomeInbox();
  const answers = useInfoRequestedOfMe();
  // Opening a notification marks it read through the bell's own write.
  const { markRead: markNotificationRead } = useInboxBell();
  const draftsRow = usePendingDraftsRow(t, language);
  // objectstack#47340 — what a person goes back to: no object, no list view.
  const recents = useHomeRecentRows(activeApps, { menuTargets: false });
  // objectstack#39948 — between a phone and the desktop home the sidebar lists
  // the recent rows.
  const phone = usePhoneViewport();
  // The arrangement: the workbench package's `workbench_home`, by name, not
  // the `/meta/page` list (objectstack#29416).
  const readItemsByName = useReadItemsByName(metadata);
  const pageRead = readItemPreferLocal(
    readItemsByName,
    'page',
    WORKBENCH_HOME_PAGE_NAME,
    WORKBENCH_APP_PACKAGE_ID,
    () => metadata.pages,
    getTypeStatus?.('page'),
  );

  // The app the inbox, activity and approval pages open in: this one while it
  // is active (the retired home's resolution, with the current app known).
  const hostAppSegment = resolveHostAppSegment(activeApps, appName);
  const { lastApp } = useLastApp();
  const approvalsHostSegment = resolveApprovalsHostSegment(activeApps, appName, lastApp);
  const approvalsInboxPath = `/apps/${approvalsHostSegment}/system/approvals`;

  // Coming back draws the arrangement the last visit drew while the page is
  // read again (objectstack#46560). Its texts are served per language.
  const heldPage = useHeldAnswer<unknown>(`workbench-home-page:${language}`);
  const page = pageRead.settled ? pageRead.item : heldPage.get();
  // objectstack#39873 — the one `sys_task` read of the page, handed to every
  // reader of it below, and made only for a page that shows the tasks.
  const tasksOnHome = workbenchHomeHasTasks(page);
  const tasks = useWorkbenchTasks({ read: tasksOnHome });
  const drawable = !loading && isAdminResolved && !launcher.pending && (pageRead.settled || page !== undefined);
  useEffect(() => {
    if (pageRead.settled) heldPage.set(pageRead.item ?? undefined);
  });
  const desktop = useDesktopHome();
  // The page places the collapsed sidebar's button itself: the shell's corner
  // button would lie over the greeting (objectstack#47411).
  const sidebarExpand = useShellSidebarExpandSlot()?.();
  const approvalsServed = useApprovalsServed(apps);
  // The reader comes back to where they were on the page, not to its top.
  const scrollAnchor = useListScrollRestore<HTMLDivElement>(`workbench-home:${appName ?? ''}`, drawable && Boolean(page));

  // Held until the admin verdict, the first `/me/apps` read and the page read
  // land, as the retired home was, so no admin-gated door or hidden app is
  // drawn and then taken away. While held it draws the home skeleton the route
  // slot and the module loader drew before it (objectstack#39927), so the home
  // lands from one shape, not through a line of text.
  if (!drawable) {
    return <RouteMetadataSkeleton kind="workbench-home" testId="workbench-home-loading" />;
  }

  // A phone's home draws the apps and the menu even so: there is no other way to them there.
  if (!page && !phone) {
    return (
      <div className="h-full flex items-center justify-center p-8" data-testid="workbench-home-page-missing">
        <Empty>
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <FileText className="h-6 w-6 text-muted-foreground" />
          </div>
          <EmptyTitle>{t('empty.pageNotFound')}</EmptyTitle>
          <EmptyDescription>{t('empty.pageNotFoundDescription', { name: WORKBENCH_HOME_PAGE_NAME })}</EmptyDescription>
        </Empty>
      </div>
    );
  }

  // objectstack#40264 — the 待审批 column, and the approvals clause of the
  // greeting, only where the deployment serves approvals: a stack without the
  // service gets neither, as its menu gets no entry.
  const approvalsShown = inbox.pendingApprovalsReadable && approvalsServed;

  const customize = desktop ? (
    <CustomizeHomeButton
      workbench={(apps ?? []).find((app: any) => app?._packageId === WORKBENCH_APP_PACKAGE_ID)}
      pageName={WORKBENCH_HOME_PAGE_NAME}
    />
  ) : undefined;
  const opensWithGreeting = workbenchHomeOpensWithGreeting(page);

  const data: WorkbenchHomeData = {
    t,
    navigate,
    phone,
    appsInMenu: desktop,
    summary: homeWorkSummary(
      t,
      approvalsShown ? inbox.pendingApprovalsStatus : 'ready',
      approvalsShown ? inbox.pendingApprovalsCount : 0,
      tasksOnHome ? summaryTasks(tasks) : undefined,
      approvalsShown && answers.readable
        ? answers.status === 'ready' ? answers.value.total > 0 : null
        : false,
    ),
    tasks,
    customize: opensWithGreeting ? customize : undefined,
    sidebarExpand: opensWithGreeting ? sidebarExpand : undefined,
    launcherApps: launcher.apps,
    routeApps: apps ?? [],
    inbox,
    approvalsShown,
    answers: answers.value,
    markNotificationRead,
    hostAppSegment,
    approvalsHostSegment,
    approvalsInboxPath,
    recents,
    draftsRow,
    noProductApp: !launcher.apps.some(isProductApp),
    setupPath: resolveSetupAppPath(activeApps),
  };

  const drawBlocks = (blocks: WorkbenchHomeBlockEntry[]) =>
    workbenchHomeLines(blocks, desktop).map((line, index) =>
      line.length === 1 ? (
        <WorkbenchHomeBlockSlot key={`${line[0].type}:${index}`} entry={line[0]} data={data} />
      ) : (
        // A block that draws nothing leaves the other the whole line, and two
        // that draw nothing leave no gap.
        <div
          key={`${line[0].type}:${index}`}
          className="grid grid-cols-1 gap-3 empty:hidden @[40rem]:grid-cols-2 [&>*]:min-w-0 [&>*:only-child]:col-span-full"
          data-testid="workbench-activity-line"
        >
          {line.map((entry) => (
            <WorkbenchHomeBlockSlot key={entry.type} entry={entry} data={data} />
          ))}
        </div>
      ),
    );

  return (
    <div ref={scrollAnchor} className="relative min-h-full bg-background" data-testid="workbench-home">
      <DeploymentNotice placement="home" />
      <RecoveryPasswordReminder t={t} />
      <div className="px-4 pt-7 pb-16 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-[1280px] flex-col gap-6">
          {!opensWithGreeting && (customize || sidebarExpand) && (
            <div className="flex items-center empty:hidden [&>a]:ms-auto">
              {sidebarExpand}
              {customize}
            </div>
          )}
          {workbenchHomeLayout(page, phone).map((region, index) =>
            region.name === MAIN_REGION ? (
              <div
                key={`${region.name}:${index}`}
                className="@container flex min-w-0 flex-col gap-6"
                data-testid="workbench-main"
              >
                {drawBlocks(region.blocks)}
              </div>
            ) : (
              <Fragment key={`${region.name}:${index}`}>{drawBlocks(region.blocks)}</Fragment>
            ),
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * One block of the served page, drawn when its `visibleWhen` holds
 * (objectstack#39891): an enterprise's override of `workbench_home` gates a
 * block per position (`'sales_rep' in current_user.positions`) through the
 * console's predicate scope. A block with no predicate always draws; a
 * predicate that cannot be evaluated hides the block and is reported once
 * (fail closed, as `SchemaRenderer` gates a page component).
 */
function WorkbenchHomeBlockSlot({ entry, data }: { entry: WorkbenchHomeBlockEntry; data: WorkbenchHomeData }) {
  if (entry.menu) return <HomeMenuBlock />;
  if (entry.node) return <WorkbenchHomePageComponent node={entry.node} />;
  return <WorkbenchBlock entry={entry} data={data} />;
}

/**
 * A block an enterprise added to its home (objectstack#39891), in a card like
 * the home's own blocks: any page
 * component — an announcement (`element:text`), a KPI (`element:number`), a
 * link (`element:button`) — drawn by the SDUI renderer, which evaluates its
 * `visibleWhen` and reads its data under the console's own providers, exactly
 * as on any page. A type nothing renders is drawn as the renderer's unknown-
 * component notice, never dropped in silence.
 */
function WorkbenchHomePageComponent({ node }: { node: Record<string, unknown> }) {
  return (
    // Framed like the home's own blocks (a card, as the start wizard is), so an
    // added announcement or KPI is never loose text on the page.
    // `empty:hidden`: a component whose `visibleWhen` does not hold renders
    // nothing, and its empty frame must neither show nor leave a gap.
    <div
      className="min-w-0 rounded-lg border bg-card px-4 py-3 empty:hidden"
      data-testid="workbench-page-component"
      data-component-type={String(node.type)}
    >
      <SchemaRenderer schema={node as any} />
    </div>
  );
}

/** A workbench block, drawn when its `visibleWhen` holds. */
function WorkbenchBlock({ entry, data }: { entry: WorkbenchHomeBlockEntry; data: WorkbenchHomeData }) {
  const gated = entry.visibleWhen !== undefined;
  const shown = useCondition(gated ? toPredicateInput(entry.visibleWhen as any) : true, NO_PREDICATE_CONTEXT, {
    throwOnError: true,
    label: `workbench home block "${entry.type}" (visibleWhen)`,
  });
  const block = workbenchHomeBlock(entry.type);
  if (!block || !shown) return null;
  return <>{block(data)}</>;
}

/**
 * The greeting's task count, from the page's task reading. A caller who may
 * not read `sys_task` gets the approvals-only line, as the column claims no
 * count for them either. Overdue is counted among the rows the read returned
 * (its first page, soonest due first).
 */
function summaryTasks(tasks: WorkbenchTasksReading): HomeWorkSummaryTasks | undefined {
  if (!tasks.readable) return undefined;
  return { status: tasks.status, count: tasks.total, overdue: overdueTaskCount(tasks) };
}

export default WorkbenchHomePage;
