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
 * waiting; the ask-AI slot; the app Dock (one untitled row of product apps,
 * then 「All apps」; on a phone a four-by-two grid right under the greeting,
 * objectstack#39886); then one column, the full width of the page: 「Today」
 * (approvals, my tasks, notifications), 「Recent」 on a phone only
 * (objectstack#39948), the 「Add app」 start wizard (objectstack#39874), the
 * builder's pending drafts, the activity feed and the connect-an-AI-assistant
 * card.
 *
 * The blocks share one reading, taken here: what the retired home read, and
 * the open tasks assigned to the person (`sys_task`, `useWorkbenchTasks`)
 * once, which fills the task column, the ask slot's overdue chip and the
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

import { Fragment } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Empty, EmptyDescription, EmptyTitle } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useWorkspaceAdminStatus } from '@object-ui/auth';
import { SchemaRenderer, toPredicateInput, useCondition } from '@object-ui/react';
import { FileText } from 'lucide-react';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { useHomeInbox } from '../../hooks/useHomeInbox.js';
import { useInboxBell } from '../../hooks/useInboxBell.js';
import { useLauncherApps } from '../../hooks/useLauncherApps.js';
import { readItemPreferLocal, useReadItemsByName } from '../../hooks/useObjectPresence.js';
import { useLastApp } from '../../context/LastAppProvider.js';
import { usePhoneViewport } from '../../hooks/usePhoneViewport.js';
import { filterActiveApps, resolveHostAppSegment } from '../../utils/index.js';
import { resolveApprovalsHostSegment } from '../../utils/appRoute.js';
import { isProductApp } from '../../utils/homePath.js';
import { RouteMetadataSkeleton } from '../ConsoleBootShell.js';
import { DeploymentNotice } from '../deployment-notice/DeploymentNotice.js';
import { RecoveryPasswordReminder } from '../home/RecoveryPasswordReminder.js';
import { homeWorkSummary, type HomeWorkSummaryTasks } from '../home/HomeGreeting.js';
import { useHomeRecentRows } from '../home/useHomeRecentRows.js';
import { usePendingDraftsRow } from '../home/HomePage.js';
import { WORKBENCH_APP_PACKAGE_ID } from '../workbenchApp.js';
import { workbenchServesApprovals } from './workbenchApp.js';
import { useWorkbenchTasks, type WorkbenchTasksReading } from './WorkbenchTaskColumn.js';
import { overdueTaskCount } from './workbenchAskSuggestions.js';
import {
  workbenchHomeBlock,
  workbenchHomeLayout,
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
  // Opening a notification marks it read through the bell's own write.
  const { markRead: markNotificationRead } = useInboxBell();
  const draftsRow = usePendingDraftsRow(t, language);
  const recents = useHomeRecentRows(activeApps);
  // objectstack#39948 — from 768 px up the sidebar lists the recent rows.
  const phone = usePhoneViewport();
  // objectstack#39873 — the one `sys_task` read of the page, handed to every
  // reader of it below.
  const tasks = useWorkbenchTasks();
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

  // Held until the admin verdict, the first `/me/apps` read and the page read
  // land, as the retired home was, so no admin-gated door or hidden app is
  // drawn and then taken away. While held it draws the home skeleton the route
  // slot and the module loader drew before it (objectstack#39927), so the home
  // lands from one shape, not through a line of text.
  if (loading || !isAdminResolved || launcher.pending || !pageRead.settled) {
    return <RouteMetadataSkeleton kind="workbench-home" testId="workbench-home-loading" />;
  }

  if (!pageRead.item) {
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
  // greeting, only where the workbench menu serves 审批: a stack without the
  // approvals service gets neither, as its menu gets no entry.
  const approvalsShown = inbox.pendingApprovalsReadable && workbenchServesApprovals(apps);

  const data: WorkbenchHomeData = {
    t,
    navigate,
    phone,
    summary: homeWorkSummary(
      t,
      approvalsShown ? inbox.pendingApprovalsStatus : 'ready',
      approvalsShown ? inbox.pendingApprovalsCount : 0,
      summaryTasks(tasks),
    ),
    tasks,
    launcherApps: launcher.apps,
    routeApps: apps ?? [],
    inbox,
    approvalsShown,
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
    blocks.map((entry, index) => <WorkbenchHomeBlockSlot key={`${entry.type}:${index}`} entry={entry} data={data} />);

  return (
    <div className="relative min-h-full bg-background" data-testid="workbench-home">
      <DeploymentNotice placement="home" />
      <RecoveryPasswordReminder t={t} />
      <div className="px-4 pt-7 pb-16 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-[1280px] flex-col gap-6">
          {workbenchHomeLayout(pageRead.item, phone).map((region, index) =>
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
