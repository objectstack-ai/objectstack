// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * WorkbenchHomePage — the workbench's home (`workbench:home`), the component
 * its 首页 / Home menu entry mounts. Drawn inside the app shell like any app
 * page, so it keeps the shell's sidebar, header and tokens.
 *
 * Assembled from the retired desktop home's sections, top to bottom:
 *
 * 1. the greeting and the line summing up what is waiting (`HomeGreeting`);
 * 2. the ask-AI slot (`WorkbenchAskSlot`), the full width of the page;
 * 3. then, from 1280 px, two columns — below 1280 px one, the rail last:
 *    - main: 「Today」, three columns — 「My tasks」 (`WorkbenchTaskColumn`),
 *      「Awaiting approval」 and 「Notifications」 (the bell's shared read,
 *      `useHomeInbox`); on a phone only, 「Recent」 (`HomeContinue`,
 *      `ui.recent`) — from 768 px up the sidebar's Recent lists the same rows
 *      (objectstack#39948, `workbenchRecentRow`); on an environment with no
 *      product app, the 「Add app」 doors expanded (`WorkbenchAddApps`, where
 *      the start wizard will sit); then, below the fold, the builder's
 *      pending-drafts row and the activity feed, each drawn only for a caller
 *      who may read its source, and the connect-an-AI-assistant card;
 *    - right rail: 「My apps」 and 「Add app」 (`WorkbenchAppsRail`), as wide as
 *      a Today column (one of four equal tracks).
 *
 * The ask-AI slot and the task column are their own modules so each is filled
 * without touching this page. The page reads what the retired home read; the
 * task column reads its own source (`sys_task`, assigned to me).
 *
 * @module
 */

import { useNavigate, useParams } from 'react-router-dom';
import { cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useWorkspaceAdminStatus } from '@object-ui/auth';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { useHomeInbox } from '../../hooks/useHomeInbox.js';
import { useInboxBell } from '../../hooks/useInboxBell.js';
import { useLauncherApps } from '../../hooks/useLauncherApps.js';
import { useLastApp } from '../../context/LastAppProvider.js';
import { usePhoneViewport } from '../../hooks/usePhoneViewport.js';
import { filterActiveApps, resolveHostAppSegment } from '../../utils/index.js';
import { isApprovalsInboxLink, resolveApprovalsHostSegment } from '../../utils/appRoute.js';
import { isProductApp } from '../../utils/homePath.js';
import { approvalQueueState } from '../../views/approval-decision/approvalQueueAdvance.js';
import { inboxPagePath } from '../../views/inbox/inboxPageModel.js';
import { openInboxNotification } from '../../layout/openInboxNotification.js';
import { DeploymentNotice } from '../deployment-notice/DeploymentNotice.js';
import { RecoveryPasswordReminder } from '../home/RecoveryPasswordReminder.js';
import { ConnectAssistantCard } from '../home/ConnectAssistantCard.js';
import { HomeGreeting, homeWorkSummary } from '../home/HomeGreeting.js';
import { useHomeRecentRows } from '../home/useHomeRecentRows.js';
import { usePendingDraftsRow } from '../home/HomePage.js';
import {
  HomeActivity,
  HomeApprovalsColumn,
  HomeContinue,
  HomeNotificationsColumn,
} from '../home/HomeRail.js';
import { WorkbenchAskSlot } from './WorkbenchAskSlot.js';
import { WorkbenchTaskColumn } from './WorkbenchTaskColumn.js';
import { WorkbenchAddApps, WorkbenchAppsRail } from './WorkbenchAppsRail.js';

export function WorkbenchHomePage() {
  const navigate = useNavigate();
  const { t, language } = useObjectTranslation();
  // The app this page is open in — the workbench, by its menu entry.
  const { appName } = useParams<{ appName?: string }>();
  const metadata = useMetadata();
  const { apps, loading } = metadata;
  const activeApps = filterActiveApps(apps);
  const launcher = useLauncherApps(apps);
  const { isResolved: isAdminResolved } = useWorkspaceAdminStatus();
  const {
    pendingApprovalsCount,
    pendingApprovals,
    pendingApprovalsReadable,
    pendingApprovalsStatus,
    notifications,
    unreadTopicCount,
    notificationsStatus,
    notificationsReadable,
    activity,
  } = useHomeInbox();
  // Opening a notification marks it read through the bell's own write.
  const { markRead: markNotificationRead } = useInboxBell();
  const draftsRow = usePendingDraftsRow(t, language);
  const recents = useHomeRecentRows(activeApps);
  // objectstack#39948 — from 768 px up the sidebar lists the recent rows.
  const phone = usePhoneViewport();

  // The app the inbox, activity and approval pages open in: this one while it
  // is active (the retired home's resolution, with the current app known).
  const hostAppSegment = resolveHostAppSegment(activeApps, appName);
  const { lastApp } = useLastApp();
  const approvalsHostSegment = resolveApprovalsHostSegment(activeApps, appName, lastApp);
  const approvalsInboxPath = `/apps/${approvalsHostSegment}/system/approvals`;

  // Held until the admin verdict and the first `/me/apps` read land, as the
  // retired home was, so no admin-gated door or hidden app is drawn and then
  // taken away.
  if (loading || !isAdminResolved || launcher.pending) {
    return (
      <div className="flex flex-1 items-center justify-center py-20" data-testid="workbench-home-loading">
        <div className="text-muted-foreground">{t('home.loading', { defaultValue: 'Loading…' })}</div>
      </div>
    );
  }

  const noProductApp = !launcher.apps.some(isProductApp);
  const todayColumns = 1 + (pendingApprovalsReadable ? 1 : 0) + (notificationsReadable ? 1 : 0);

  return (
    <div className="relative min-h-full bg-background" data-testid="workbench-home">
      <DeploymentNotice placement="home" />
      <RecoveryPasswordReminder t={t} />
      <div className="px-4 pt-7 pb-16 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-[1280px] flex-col gap-6">
          <HomeGreeting summary={homeWorkSummary(t, pendingApprovalsStatus, pendingApprovalsCount)} t={t} />

          <WorkbenchAskSlot />

          {/* From 1280 px one four-track grid: the main column takes three tracks
              and the rail the fourth, so the rail is exactly as wide as a
              Today column and the first row's four boxes share their edges.
              With no rail (nothing to list), main takes all four. */}
          <div className="grid grid-cols-1 items-start gap-x-3 gap-y-6 xl:grid-cols-4">
            <div className="@container flex min-w-0 flex-col gap-6 xl:col-span-3 xl:only:col-span-4" data-testid="workbench-main">
              <section data-testid="workbench-today" aria-labelledby="workbench-today-title">
                <h2 id="workbench-today-title" className="mb-2 text-sm font-medium tracking-tight">
                  {t('workbench.today.title', { defaultValue: 'Today' })}
                </h2>
                <div
                  className={cn(
                    // Side by side, the columns stretch to one height, at
                    // least a header and three rows (MY_WORK_ROWS), so the
                    // row keeps its size whether a column is empty or full.
                    'grid grid-cols-1 gap-3',
                    todayColumns >= 2 && '@xl:grid-cols-2 @xl:auto-rows-[minmax(10.125rem,auto)]',
                    todayColumns === 3 && '@[40rem]:grid-cols-3',
                  )}
                >
                  {/* Approvals first, matching the workbench menu order (#39896). */}
                  {pendingApprovalsReadable && (
                    <HomeApprovalsColumn
                      pendingApprovals={pendingApprovals}
                      pendingApprovalsCount={pendingApprovalsCount}
                      pendingApprovalsStatus={pendingApprovalsStatus}
                      onOpenApprovals={() => navigate(approvalsInboxPath)}
                      onOpenApproval={(r) =>
                        navigate(`${approvalsInboxPath}?request=${encodeURIComponent(r.id)}`, {
                          state: approvalQueueState(
                            {
                              pathname: approvalsInboxPath,
                              label: t('approvalsInbox.title', { defaultValue: 'Approvals Inbox' }),
                            },
                            pendingApprovals.map((p) => p.id),
                          ),
                        })
                      }
                      t={t}
                    />
                  )}
                  <WorkbenchTaskColumn appSegment={hostAppSegment} />
                  {notificationsReadable && (
                    <HomeNotificationsColumn
                      notifications={notifications}
                      unreadTopicCount={unreadTopicCount}
                      notificationsStatus={notificationsStatus}
                      onOpenInbox={() => navigate(inboxPagePath(hostAppSegment))}
                      // `action_url` is app-relative (ADR-0030 L5): the bell's
                      // own open action marks it read, then hosts it in an app.
                      onOpenNotification={(n) =>
                        openInboxNotification(
                          n,
                          isApprovalsInboxLink(n.actionUrl) ? approvalsHostSegment : hostAppSegment,
                          {
                            markRead: markNotificationRead,
                            goTo: (path) => navigate(path),
                            openInbox: () => navigate(inboxPagePath(hostAppSegment)),
                          },
                        )
                      }
                      t={t}
                    />
                  )}
                </div>
              </section>

              {/* No empty strip on a first run: the section appears with its
                  first recent item. A phone only: from 768 px up the
                  sidebar's Recent lists these rows (objectstack#39948). */}
              {phone && recents.items.length > 0 && (
                <HomeContinue
                  items={recents.items}
                  onOpen={(href) => navigate(href)}
                  t={t}
                  labelOf={recents.labelOf}
                  describe={recents.describe}
                />
              )}

              {noProductApp && <WorkbenchAddApps />}

              {draftsRow}
              <HomeActivity
                activity={activity}
                onViewAll={() => navigate(`/apps/${hostAppSegment}/sys_activity`)}
                t={t}
              />
              <ConnectAssistantCard className="rounded-lg sm:px-3" />
            </div>

            {/* With no product app the 「Add app」 doors are expanded in the main
                column (`WorkbenchAddApps`): the rail does not repeat them. */}
            <WorkbenchAppsRail launcherApps={launcher.apps} routeApps={apps ?? []} showAdd={!noProductApp} />
          </div>
        </div>
      </div>
    </div>
  );
}

export default WorkbenchHomePage;
