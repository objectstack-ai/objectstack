// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The first-run checklist's reads, made ONCE for every place it is drawn
 * (objectstack#36739): the sidebar's 「Get started n/m」 pill in every app, and
 * Home's card (the no-apps empty state, and a phone's Home). Mounted by the
 * console's `ConsolePermissionsScope`, above `/home` and every app route, so
 * moving between apps keeps one answer and asks nothing again.
 *
 * What it reads, and for whom, is unchanged from the card that used to read it
 * itself (`FirstRunChecklist.tsx` keeps the account of each row):
 *
 * - an administrator only: a session that may write `localization`
 *   (`readChecklistSettings`); for anyone else {@link useFirstRunChecklist}
 *   answers `null` and nothing further is asked;
 * - after the console's first paint (`whenBootPainted`), so the reads never go
 *   out beside the page's own first reads;
 * - not at all for a session the server already answered "not shown" on this
 *   device, for this organization, user and capability set, within the last
 *   day (`wasAnsweredNotShown`, objectstack#37182): the list request that
 *   finds that out would otherwise go out on every console open;
 * - not at all, either, while the checklist stands aside for this
 *   organization, user and capability set on this device (`wasStoodAside`):
 *   hidden here, or every row done, it draws nothing in the sidebar or on
 *   Home, so none of its reads (settings, members, invitations, the served
 *   `sys_user` object, connected access, first record) go out until the
 *   administrator reopens it from the account menu's 「Initial setup」 item
 *   ({@link useFirstRunChecklistEntry});
 * - the invite row's two questions (members, invitations) only when the active
 *   member's role may list invitations (`canListInvitations`): the capability
 *   above is the platform's, held in every organization, while the server
 *   judges the list on the membership role, and refused it with a 403 to a
 *   platform administrator who is a plain member (objectstack#41600). A role
 *   still being read is waited for; a role that may not, or none once
 *   membership has resolved, leaves the row out as a failed read does;
 * - beside those two, the actions the Users page is served for bringing a
 *   colleague in (`readColleagueActions`, the served `sys_user` object). The
 *   row leads to the one that page offers this administrator, judged by the
 *   action's own rules (`offeredColleagueAction`): the platform's invitation,
 *   or Add User on an environment the cloud manages (objectstack#43334). With
 *   none offered, as on a host that brings its own invitation, the row is left
 *   out, done or not, and out of the progress (objectstack#41755). While that
 *   read is out the checklist is not handed out, and a read that fails leaves
 *   the row out as the others do;
 * - each answer is stored with the identity it was read for (organization,
 *   user, capability set), so an answer read for another one is never drawn.
 *
 * Every row's done state is read from the server, never from a click
 * ({@link checklistRows}).
 *
 * @module
 */

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  buildExpressionUser,
  canListInvitations,
  connectAssistantPath,
  resolveSetupAppPath,
  useAdapter,
  useConnectedAccess,
  useLauncherApps,
  useMetadata,
} from '@object-ui/app-shell';
import { useAuth } from '@object-ui/auth';
import { usePermissions } from '@object-ui/permissions';
import { getSettingsNamespace } from './api';
import type { ResolvedSettingValue, SettingsManifest } from './types';
import { whenBootPainted } from '../../loadLocales';
import {
  checklistCompletion,
  deviceStorage,
  dismissRecordKey,
  hasInvitedColleagues,
  LOCALIZATION_NAMESPACE,
  clearStoodAside,
  markAnsweredNotShown,
  markDismissed,
  markStoodAside,
  notShownRecordKey,
  offeredColleagueAction,
  organizationBasics,
  readBrowserAnswers,
  readChecklistSettings,
  readColleagueActions,
  stoodAsideRecordKey,
  wasAnsweredNotShown,
  wasDismissed,
  wasStoodAside,
  type BrowserAnswers,
  type ChecklistCompletion,
  type ChecklistSettingsState,
  type ColleagueAction,
  type OrganizationBasics,
} from './firstRunChecklistLogic';
import {
  SELF_HOSTED_PROFILE,
  appObjectNames,
  checklistProfileFor,
  hasOwnApp,
  isProfileOptionalRow,
  ownApps,
  profileDrawsRow,
  readFirstRecordCreated,
  type ChecklistApp,
  type FirstRecordSource,
  type FirstRunChecklistProfile,
} from './firstRunChecklistProfile';

/** One row the checklist draws: which, whether it is done, and whether it may be left undone. */
export interface ChecklistRowState {
  id: string;
  done: boolean;
  optional: boolean;
}

/** What the reads answered, for one administrator in one organization. */
export interface ChecklistReadings {
  profile: FirstRunChecklistProfile;
  basics: OrganizationBasics;
  /** `undefined` when this session may not write mail, or its read failed. */
  mail?: { done: boolean };
  /**
   * `undefined` while unread; when members, invitations or the served
   * `sys_user` object are unreadable, or the first two not this role's to
   * list; and when the Users page offers this administrator no action that
   * brings a colleague in.
   */
  colleagues?: { invited: boolean; action: ColleagueAction };
  /** The built-in AI, as `readChecklistSettings` answers it. */
  ai?: ChecklistSettingsState['ai'];
  /** Connect an AI Assistant: `undefined` unless the page is served and the read answered. */
  assistant?: { path: string; connected: boolean };
  /** Put your first app in: `undefined` while the launcher has not answered. */
  firstApp?: boolean;
  /** Add your first record: `undefined` while unread, or unreadable. */
  firstRecord?: boolean;
}

/**
 * The rows drawn, in the order they are drawn: the required ones first, then
 * the optional ones, each group in the platform's order with the host's added
 * rows after the platform's. A row whose state is unknown is left out rather
 * than shown as not done; a row the profile hides while not done is left out
 * while it is not done.
 */
export function checklistRows(readings: ChecklistReadings): ChecklistRowState[] {
  const { profile } = readings;
  const found: Array<{ id: string; done: boolean | undefined }> = [
    { id: 'organization_basics', done: readings.basics.done },
    { id: 'mail', done: readings.mail?.done },
    { id: 'invite', done: readings.colleagues?.invited },
    { id: 'ai_provider', done: readings.ai?.done },
    { id: 'connect_assistant', done: readings.assistant?.connected },
  ];
  for (const added of profile.addedRows) {
    if (added === 'first_app') found.push({ id: 'first_app', done: readings.firstApp });
    if (added === 'first_record') found.push({ id: 'first_record', done: readings.firstRecord });
  }
  const rows: ChecklistRowState[] = [];
  for (const { id, done } of found) {
    if (done === undefined || !profileDrawsRow(profile, id, done)) continue;
    rows.push({ id, done, optional: isProfileOptionalRow(profile, id) });
  }
  return [...rows.filter((row) => !row.optional), ...rows.filter((row) => row.optional)];
}

/** Everything a place that draws the checklist needs. */
export interface FirstRunChecklistData {
  orgId: string;
  organizationName: string;
  /** The Setup app's address, which most rows link into. */
  setupPath: string;
  /** The localization namespace, as the server last answered it. */
  localization: { manifest: SettingsManifest; values: Record<string, ResolvedSettingValue> };
  browser: BrowserAnswers;
  readings: ChecklistReadings;
  rows: ChecklistRowState[];
  completion: ChecklistCompletion;
  /** The environment's own apps (the first-record row opens the first). */
  ownApps: Array<ChecklistApp & Record<string, unknown>>;
  /**
   * This administrator hid the checklist in this organization on this device
   * (`dismissRecordKey`): the sidebar pill and Home's card stand aside.
   */
  dismissed: boolean;
  hide: () => void;
  /** Merge a localization write's read-back, then read the namespace again, as the Settings page does after a save. */
  localizationSaved: (values: Record<string, ResolvedSettingValue>) => void;
}

const FirstRunChecklistContext = createContext<FirstRunChecklistData | null>(null);

/** The way back to a checklist that stands aside: what the account menu's item and its dialog need. */
export interface FirstRunChecklistEntry {
  /**
   * The checklist stands aside for this session: hidden on this device or
   * every row done, whether that is this load's reading or the device's record
   * of the last one (`wasStoodAside`, when nothing has been read).
   */
  standsAside: boolean;
  /** Read the checklist now, for the dialog that reopens it: a no-op once it is read. */
  reopen: () => void;
}

const FirstRunChecklistEntryContext = createContext<FirstRunChecklistEntry | null>(null);

/**
 * The checklist for this session, or `null` when it is not shown to it: a
 * member, a session whose answers have not all arrived, or no provider
 * mounted.
 */
export function useFirstRunChecklist(): FirstRunChecklistData | null {
  return useContext(FirstRunChecklistContext);
}

/** The way back to the checklist, or `null` with no provider mounted. */
export function useFirstRunChecklistEntry(): FirstRunChecklistEntry | null {
  return useContext(FirstRunChecklistEntryContext);
}

/** Reads the checklist once and hands it to every place it is drawn. */
export function FirstRunChecklistProvider({ children }: { children: ReactNode }) {
  const {
    user,
    session,
    activeOrganization,
    activeMember,
    isMembershipResolved,
    getMembers,
    listInvitations,
    getAuthConfig,
  } = useAuth();
  const { systemPermissions } = usePermissions();
  const { apps } = useMetadata();
  const dataSource = useAdapter();
  // The apps the launcher offers this user: the `/meta/app` list narrowed by
  // the console's one `/me/apps` read. "Put your first app in" reads it.
  const launcher = useLauncherApps((apps ?? []) as Array<ChecklistApp & Record<string, unknown>>);
  // The browser's answers are read once: what the form offers does not change
  // under the administrator while they look at it.
  const [browser] = useState(readBrowserAnswers);

  const userId = user?.id;
  const orgId = activeOrganization?.id;
  // Keyed on the capability LIST's content, never on the array's identity
  // (AGENTS.md #10): a provider refetch that answers the same set must not
  // re-run the reads. `null` keeps "not reported" apart from "holds nothing".
  const heldKey = Array.isArray(systemPermissions) ? systemPermissions.join('\n') : null;
  const identity = userId && orgId && heldKey !== null ? [orgId, userId, heldKey].join('\u0000') : null;
  const recordKey = userId && orgId ? dismissRecordKey(orgId, userId) : null;
  const asideKey = userId && orgId ? stoodAsideRecordKey(orgId, userId) : null;
  // The identity the administrator reopened the checklist for: its reads go
  // out even though the device remembers it standing aside.
  const [reopenedFor, setReopenedFor] = useState<string | null>(null);
  const recordedAside = asideKey !== null && heldKey !== null && wasStoodAside(deviceStorage(), asideKey, heldKey);
  const quiet = recordedAside && (identity === null || reopenedFor !== identity);

  const [loaded, setLoaded] = useState<{ identity: string; settings: ChecklistSettingsState } | null>(null);
  // `read: null` is a read that failed: settled, and the row left out.
  const [invited, setInvited] = useState<{
    identity: string;
    read: { invited: boolean; actions: ColleagueAction[] } | null;
  } | null>(null);
  const [hiddenKey, setHiddenKey] = useState<string | null>(null);
  // `null` until the auth config answers: drawing the self-hosted rows first
  // and the host's a moment later would move the list under the reader.
  const [profile, setProfile] = useState<FirstRunChecklistProfile | null>(null);
  // The same answer's flags, which an action's own rules read; set with it.
  const [features, setFeatures] = useState<Record<string, unknown>>({});
  // `created: null` is a read that failed: settled, and the row left out.
  const [firstRecord, setFirstRecord] = useState<{ key: string; created: boolean | null } | null>(null);
  // The identity whose readings have all answered once (see `settled` below).
  const [settledFor, setSettledFor] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // The auth client holds one config answer per signed-in stretch, which
    // sign-in already read: this asks no new request.
    Promise.resolve(getAuthConfig?.())
      .then((config) => {
        if (cancelled) return;
        // The same flags keep the object they came in: a fresh one on every answer
        // would render again, and ask again wherever `getAuthConfig` is new per render.
        const next: Record<string, unknown> = { ...config?.features };
        setFeatures((held) => (JSON.stringify(held) === JSON.stringify(next) ? held : next));
        setProfile(checklistProfileFor(config?.features));
      })
      .catch(() => {
        // Unreadable: the checklist is what it is without a host.
        if (!cancelled) setProfile(SELF_HOSTED_PROFILE);
      });
    return () => {
      cancelled = true;
    };
  }, [getAuthConfig]);

  useEffect(() => {
    if (!identity || !orgId || !userId || heldKey === null) return;
    const held = heldKey === '' ? [] : heldKey.split('\n');

    // The server already answered "not shown" for exactly this session: ask
    // nothing (objectstack#37182).
    const notShownKey = notShownRecordKey(orgId, userId);
    if (wasAnsweredNotShown(deviceStorage(), notShownKey, heldKey)) return;
    // It stood aside the last time it was read, and nobody has reopened it.
    if (quiet) return;

    let cancelled = false;
    whenBootPainted()
      .then(() => (cancelled ? undefined : readChecklistSettings(held)))
      .then((found) => {
        if (cancelled || found === undefined) return;
        if (!found) {
          // An answer, not a failure (a failed read throws past this): keep it
          // so the next open does not ask again.
          markAnsweredNotShown(deviceStorage(), notShownKey, heldKey);
          if (asideKey) clearStoodAside(deviceStorage(), asideKey);
          return;
        }
        setLoaded({ identity, settings: found });
      })
      .catch(() => {
        // A settings service that is absent or failing shows no checklist.
      });
    return () => {
      cancelled = true;
    };
    // The reads re-run on who is signed in, where, and what they may do, all
    // of which `identity` carries, and once a quiet checklist is reopened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity, quiet]);

  const settings = loaded && loaded.identity === identity ? loaded.settings : null;

  // Whether the active member's role may list invitations; `null` while the
  // role is being read. A row of another organization is the one a switch is
  // leaving, never this one's answer. No row once membership has resolved is
  // "may not": the checklist settles instead of waiting for ever.
  const mayListInvitations =
    activeMember && activeMember.organizationId === orgId
      ? canListInvitations(activeMember.role)
      : isMembershipResolved
        ? false
        : null;
  // Only an administrator's checklist asks who else is here, and only for a
  // role the server answers.
  const askColleagues = settings !== null && mayListInvitations === true;
  useEffect(() => {
    if (!askColleagues || !identity || !orgId || !dataSource) return;
    let cancelled = false;
    Promise.all([readColleagueActions(dataSource), getMembers(orgId), listInvitations(orgId)])
      .then(([actions, members, invitations]) => {
        if (!cancelled) setInvited({ identity, read: { invited: hasInvitedColleagues(members, invitations), actions } });
      })
      .catch(() => {
        // Any of the three unreadable: the invite row is left out.
        if (!cancelled) setInvited({ identity, read: null });
      });
    return () => {
      cancelled = true;
    };
    // `getMembers` / `listInvitations` are the provider's stable callbacks;
    // `identity` carries the organization. The console mounts this provider
    // below its adapter gate (`ConsoleShell`), so `dataSource` is there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askColleagues, identity]);
  const colleaguesRead = invited && invited.identity === identity ? invited : null;
  // Which of the served actions the Users page draws for this administrator, by
  // the actions' own rules, against the subject every console predicate reads.
  const colleagueAction = colleaguesRead?.read
    ? offeredColleagueAction(colleaguesRead.read.actions, {
        user: buildExpressionUser(user, session?.activeOrganizationId),
        systemPermissions: systemPermissions ?? [],
        features,
      })
    : undefined;
  const dismissed = recordKey !== null && (hiddenKey === recordKey || wasDismissed(deviceStorage(), recordKey));

  // Connect an AI Assistant: whether this administrator has connected one is
  // read only once the checklist is going to be drawn somewhere.
  const assistantPath = connectAssistantPath(apps);
  const assistant = useConnectedAccess({ enabled: Boolean(settings && assistantPath) });

  // Add your first record: read once the profile adds the row and the launcher
  // has answered, for the objects the environment's own apps list. Keyed on
  // that list's content, never on the array's identity (AGENTS.md #10).
  const own = ownApps(launcher.apps);
  const recordObjects = appObjectNames(own);
  const firstRecordKey =
    settings && identity && profile?.addedRows.includes('first_record') && !launcher.pending && dataSource
      ? [identity, recordObjects.join(',')].join('\u0001')
      : null;
  useEffect(() => {
    if (!firstRecordKey || !dataSource) return;
    let cancelled = false;
    readFirstRecordCreated(dataSource as unknown as FirstRecordSource, recordObjects)
      .then((created) => {
        if (!cancelled) setFirstRecord({ key: firstRecordKey, created });
      })
      .catch(() => {
        // Unreadable (no activity feed, or a refused read): the row is left out.
        if (!cancelled) setFirstRecord({ key: firstRecordKey, created: null });
      });
    return () => {
      cancelled = true;
    };
    // `recordObjects` and `dataSource` are carried by the key's content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstRecordKey]);
  const firstRecordRead = firstRecord && firstRecord.key === firstRecordKey ? firstRecord : null;
  const recordCreated = firstRecordRead?.created ?? undefined;

  // objectstack#40303 — one count, wherever it is drawn. A row is drawn only
  // once its reading has answered (`checklistRows`), so handing the checklist
  // out before every reading is in drew a count that grew in place after each
  // full page load (0/2, then 1/4) and read differently from page to page.
  // The checklist is handed out once every reading it will draw has settled:
  // answered, failed, or not this role's to ask (either leaves its row out).
  // Latched per identity, so a later re-read (an assistant connected, a
  // localization save) never takes the pill away while it reads again.
  const settled =
    settings !== null &&
    profile !== null &&
    (colleaguesRead !== null || mayListInvitations === false) &&
    (!assistantPath || assistant.state !== 'loading') &&
    !launcher.pending &&
    (!profile.addedRows.includes('first_record') || firstRecordKey === null || firstRecordRead !== null);
  if (settled && identity && settledFor !== identity) setSettledFor(identity);
  const shown = settled || (identity !== null && settledFor === identity);

  const organizationName = activeOrganization?.name ?? '';
  // Computed on every render, from the answers above; nothing downstream keys
  // on this object's identity (AGENTS.md #10).
  const data = ((): FirstRunChecklistData | null => {
    if (!settings || !profile || !orgId || !recordKey || !shown) return null;
    const { manifest, values } = settings.localization;
    const readings: ChecklistReadings = {
      profile,
      basics: organizationBasics(manifest, values, browser, organizationName),
      ...(settings.mail ? { mail: settings.mail } : {}),
      ...(colleaguesRead?.read && colleagueAction
        ? { colleagues: { invited: colleaguesRead.read.invited, action: colleagueAction } }
        : {}),
      ...(settings.ai ? { ai: settings.ai } : {}),
      ...(assistantPath && assistant.state === 'ready'
        ? { assistant: { path: assistantPath, connected: assistant.connected } }
        : {}),
      ...(!launcher.pending ? { firstApp: hasOwnApp(launcher.apps) } : {}),
      ...(recordCreated !== undefined ? { firstRecord: recordCreated } : {}),
    };
    const rows = checklistRows(readings);
    const setLocalization = (localization: ChecklistSettingsState['localization']) =>
      setLoaded((prev) => (prev ? { identity: prev.identity, settings: { ...prev.settings, localization } } : prev));
    return {
      orgId,
      organizationName,
      setupPath: resolveSetupAppPath(apps),
      localization: settings.localization,
      browser,
      readings,
      rows,
      completion: checklistCompletion(rows, (id) => isProfileOptionalRow(profile, id)),
      ownApps: own,
      dismissed,
      hide: () => {
        markDismissed(deviceStorage(), recordKey);
        setHiddenKey(recordKey);
      },
      localizationSaved: (written) => {
        setLocalization({ ...settings.localization, values: { ...settings.localization.values, ...written } });
        getSettingsNamespace(LOCALIZATION_NAMESPACE)
          .then((fresh) => setLocalization({ manifest: fresh.manifest, values: fresh.values }))
          .catch(() => {
            // Keep what is on screen; the next visit reads again.
          });
      },
    };
  })();

  // Remember, from this load's reading, whether the checklist stood aside, so
  // the next full load asks nothing (`wasStoodAside`). Keyed on the answer's
  // primitives, never on `data`'s identity (AGENTS.md #10).
  const readAside = data ? data.dismissed || data.completion.allDone : null;
  useEffect(() => {
    if (readAside === null || !asideKey || heldKey === null) return;
    if (readAside) markStoodAside(deviceStorage(), asideKey, heldKey);
    else clearStoodAside(deviceStorage(), asideKey);
  }, [readAside, asideKey, heldKey]);

  const notShown =
    orgId && userId && heldKey !== null ? wasAnsweredNotShown(deviceStorage(), notShownRecordKey(orgId, userId), heldKey) : false;
  const entry: FirstRunChecklistEntry = {
    standsAside: readAside ?? (recordedAside && !notShown),
    // Already read on this load: the dialog draws that reading.
    reopen: () => {
      if (!data && identity && reopenedFor !== identity) setReopenedFor(identity);
    },
  };

  return (
    <FirstRunChecklistEntryContext.Provider value={entry}>
      <FirstRunChecklistContext.Provider value={data}>{children}</FirstRunChecklistContext.Provider>
    </FirstRunChecklistEntryContext.Provider>
  );
}
