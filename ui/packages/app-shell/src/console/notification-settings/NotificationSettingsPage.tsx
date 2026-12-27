// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The account app's Notification Settings page (`account:notification_settings`):
 * the signed-in person's own notification preferences, as a topic × channel
 * matrix of switches plus their general digest and quiet hours.
 *
 * It draws what the messaging service's caller-scoped door answers
 * (`GET /api/v1/messaging/me/preferences`) and computes nothing itself: each
 * cell says whether it is on and whether that is the person's own setting, the
 * organization's default, the built-in default or a mandatory topic. Every
 * change writes the person's own `sys_notification_preference` row through the
 * data door, as them, and then reads the door again, so what the page shows is
 * always what is in force. See `myPreferences.ts`.
 *
 * Digest and quiet hours offer every choice, and each takes effect when saved
 * (`digestChoices`, `quietHoursSaveable`): "No digest" saves the explicit
 * `'none'`, and a cleared quiet-hours window saves the explicit "no quiet
 * hours" (`QUIET_HOURS_OFF`), so a person can turn off what their
 * organization's default sets (objectstack ruling 7073270426). The field they
 * do not change keeps following the organization.
 *
 * Once digest or quiet hours is the person's own answer (the door says
 * `own`), a "Follow organization setting" action beside it empties that field
 * on their own `(*, *)` row (`followOrganizationWrite`), the same empty the
 * Setup grid writes; the page then reads the door again and draws the value in
 * force with its source. Where the field is not their own answer there is
 * nothing to clear, and the action is not drawn.
 *
 * Each topic row is named by the label its sending feature registered, in the
 * reader's language as the door answers it, with the topic's description
 * beneath; a topic no feature registered is named by its key (a development
 * build warns once per key), and `*` by the page's own "all topics" text.
 *
 * Channels are columns as the door lists them, so a channel the deployment
 * adds later (Slack, …) appears without a change here. Each is named in the
 * reader's language (`notificationChannels.<id>`, objectstack#40048); a
 * channel with no name in the pack is named by its id. A channel the
 * deployment cannot send on yet says so in its header, and its switches are
 * disabled and drawn off, each naming that note as its description: nothing
 * is sent there, whatever the stored preference says.
 * Where the door lists `slack` (connector-slack is composed), the page also
 * draws the person's own Slack link (`SlackLinkSection`): Slack delivers only
 * to a confirmed link.
 *
 * A caller who holds neither a create nor an edit grant on
 * `sys_notification_preference` (an external member: `external_default`
 * grants none) sees the same page read-only: every control disabled, one
 * visible reason that each control names as its description, and no write
 * sent. The grant is the framework's own answer for the caller, the
 * `/me/permissions` read `usePermissions()` serves; the page names no
 * identity. With no permission answer at all (no provider, or not loaded
 * yet) it stays writable and the server's refusal decides, as every other
 * console grant read does.
 */

import { Suspense, useCallback, useContext, useEffect, useId, useState } from 'react';
import { BellRing } from 'lucide-react';
import { useAuth } from '@object-ui/auth';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  Label,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@object-ui/components';
import { getLazyFieldWidget } from '@object-ui/fields';
import { useObjectTranslation } from '@object-ui/i18n';
import { useSettingsPagesNamespace } from '@object-ui/i18n/namespaces/settings-pages';
import { usePermissions } from '@object-ui/permissions';
import { SchemaRendererContext, useAdapter } from '@object-ui/react';
import { I18nNamespaceGate } from '../../components/I18nNamespaceGate.js';
import { ColumnPage as ConsoleColumnPage } from '../../layout/ColumnPage.js';
import {
  cellWrite,
  digestChoices,
  followOrganizationWrite,
  quietHoursSaveable,
  quietHoursStored,
  generalWrite,
  loadMyPreferences,
  PREFERENCE_OBJECT,
  PREFERENCE_WILDCARD,
  sendPreferenceWrite,
  type DigestCadence,
  type MyPreferences,
  type PreferenceCell,
  type PreferenceSource,
  type PreferenceTopic,
  type PreferenceWrite,
  type QuietHoursWindow,
} from './myPreferences.js';
import { SlackLinkSection } from './SlackLinkSection.js';

type Load = { readonly state: 'loading' } | { readonly state: 'failed' } | { readonly state: 'read'; readonly prefs: MyPreferences };

const DIGEST_KEY: Record<DigestCadence, string> = {
  none: 'notificationSettings.digestNone',
  daily: 'notificationSettings.digestDaily',
  weekly: 'notificationSettings.digestWeekly',
};

/** The quiet-hours face of `@object-ui/fields`, resolved once (lazy: render inside `Suspense`). */
const QuietHours = getLazyFieldWidget('quiet-hours');

const SOURCE_KEY: Record<PreferenceSource, string> = {
  own: 'notificationSettings.sourceOwn',
  default: 'notificationSettings.sourceDefault',
  builtin: 'notificationSettings.sourceBuiltin',
  mandatory: 'notificationSettings.sourceMandatory',
};

/** The channel the Slack section belongs to, as the preference door lists it. */
const SLACK_CHANNEL = 'slack';

/** The topic keys a development build has already warned about, so a re-read does not repeat it. */
const warnedUnlabelledTopics = new Set<string>();

/** Warn once per key, in a development build, that a topic row has no registered label and shows its key. */
function warnUnlabelledTopic(topic: PreferenceTopic): void {
  if (process.env.NODE_ENV === 'production' || topic.wildcard || topic.label !== undefined) return;
  if (warnedUnlabelledTopics.has(topic.topic)) return;
  warnedUnlabelledTopics.add(topic.topic);
  console.warn(
    `[notification-settings] Topic '${topic.topic}' has no registered label, so its row shows the key. ` +
      'Register the topic with a label (and a description) where its sending feature declares it.',
  );
}

function errorText(err: unknown): string {
  return err instanceof Error && err.message ? err.message : String(err);
}

/**
 * Its strings are the lazy `settings-pages` i18n namespace's, so the page body
 * renders under `I18nNamespaceGate`, waiting on `useSettingsPagesNamespace()`.
 */
export function NotificationSettingsPage() {
  const settingsPagesNamespace = useSettingsPagesNamespace();
  return (
    <I18nNamespaceGate name="settings-pages" namespace={settingsPagesNamespace} className="mx-auto max-w-5xl">
      <NotificationSettingsPageBody />
    </I18nNamespaceGate>
  );
}

function NotificationSettingsPageBody() {
  const { t } = useObjectTranslation();
  const { user } = useAuth();
  const adapter = useAdapter();
  const apiFetch = useContext(SchemaRendererContext)?.apiFetch;
  const perms = usePermissions();
  // A write is a create (no own row yet) or an edit (the person's own row):
  // holding neither, every control is read-only.
  const writeGranted =
    !perms.isLoaded || perms.can(PREFERENCE_OBJECT, 'create') || perms.can(PREFERENCE_OBJECT, 'update');
  const readOnlyReasonId = useId();
  const notConfiguredIdBase = useId();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [quietDraft, setQuietDraft] = useState<QuietHoursWindow | null | undefined>(undefined);

  const read = useCallback(async () => {
    // The host's authenticated fetch only: a host that supplies none cannot read the door.
    if (!apiFetch) throw new Error('no authenticated fetch');
    return loadMyPreferences(apiFetch);
  }, [apiFetch]);

  useEffect(() => {
    let cancelled = false;
    read()
      .then((prefs) => {
        if (!cancelled) setLoad({ state: 'read', prefs });
      })
      .catch(() => {
        if (!cancelled) setLoad({ state: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [read]);

  useEffect(() => {
    if (load.state === 'read') load.prefs.topics.forEach(warnUnlabelledTopic);
  }, [load]);

  const apply = useCallback(
    async (write: PreferenceWrite | null) => {
      if (!write || !adapter || !writeGranted) return;
      setSaving(true);
      setSaveError(null);
      try {
        await sendPreferenceWrite(adapter, write);
        setLoad({ state: 'read', prefs: await read() });
        setQuietDraft(undefined);
      } catch (err) {
        setSaveError(errorText(err));
      } finally {
        setSaving(false);
      }
    },
    [adapter, read, writeGranted],
  );

  // ADR-0167 D1 / D3 (objectstack#41436) — a settings page is a column page:
  // the frame draws the 48px bar and the page's `h1` in the centred column.
  const frame = {
    title: t('notificationSettings.title'),
    subtitle: t('notificationSettings.subtitle'),
    icon: <BellRing className="h-5 w-5" aria-hidden="true" />,
    width: 960,
  } as const;

  if (load.state !== 'read') {
    return (
      <ConsoleColumnPage {...frame} data-testid="notification-settings-page">
        <div>
          {load.state === 'loading' ? (
            <p className="text-sm text-muted-foreground" data-testid="notification-settings-loading">
              {t('notificationSettings.loading')}
            </p>
          ) : (
            <Alert variant="destructive" data-testid="notification-settings-load-failed">
              <AlertDescription>{t('notificationSettings.loadFailed')}</AlertDescription>
            </Alert>
          )}
        </div>
      </ConsoleColumnPage>
    );
  }

  const { prefs } = load;
  const userId = user?.id;
  const canWrite = !!userId && !!adapter && !saving && writeGranted;
  // Every disabled control names the one visible reason as its description.
  const readOnlyDescribedBy = writeGranted ? undefined : readOnlyReasonId;
  const quietValue = quietDraft === undefined ? prefs.general.quietHours.value : quietDraft;
  const followDigest = followOrganizationWrite(prefs.general, 'digest');
  const followQuietHours = followOrganizationWrite(prefs.general, 'quiet_hours');
  const followLabel = (setting: string) => t('notificationSettings.followOrganizationFor', { setting });

  const topicLabel = (topic: PreferenceTopic) =>
    topic.topic === PREFERENCE_WILDCARD ? t('notificationSettings.allTopics') : (topic.label ?? topic.topic);

  const channelLabel = (channel: string) => t(`notificationChannels.${channel}`, { defaultValue: channel });

  // An unconfigured channel's note is the description of every switch in its column.
  const notConfiguredId = (channel: string) => `${notConfiguredIdBase}-${channel}`;
  const describedBy = (...ids: Array<string | undefined>) => ids.filter(Boolean).join(' ') || undefined;

  const cellFor = (topic: PreferenceTopic, channel: string): PreferenceCell | undefined =>
    topic.channels.find((c) => c.channel === channel);

  return (
    <ConsoleColumnPage {...frame} data-testid="notification-settings-page">
      <div className="space-y-6">
        {!writeGranted && (
          <Alert data-testid="notification-settings-read-only">
            <AlertDescription id={readOnlyReasonId}>{t('notificationSettings.readOnly')}</AlertDescription>
          </Alert>
        )}
        {saveError !== null && (
          <Alert variant="destructive" data-testid="notification-settings-save-failed">
            <AlertDescription>{t('notificationSettings.saveFailed', { reason: saveError })}</AlertDescription>
          </Alert>
        )}

        <Card>
          <CardContent className="space-y-4 pt-6">
            <h2 className="text-base font-semibold">{t('notificationSettings.general')}</h2>
            <p className="text-sm text-muted-foreground" data-testid="notification-settings-general-warning">
              {t('notificationSettings.generalWarning')}
            </p>
            <div className="space-y-1">
              <Label htmlFor="notification-settings-digest">{t('notificationSettings.digest')}</Label>
              <select
                id="notification-settings-digest"
                data-testid="notification-settings-digest"
                className="block h-9 w-full max-w-xs rounded-md border bg-background px-2 text-sm"
                value={prefs.general.digest.value}
                disabled={!canWrite}
                aria-describedby={readOnlyDescribedBy}
                onChange={(e) => {
                  const digest = e.target.value as DigestCadence;
                  void apply(generalWrite(userId!, prefs.general, { digest }));
                }}
              >
                {digestChoices().map((d) => (
                  <option key={d} value={d}>
                    {t(DIGEST_KEY[d])}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-3">
                <p className="text-xs text-muted-foreground" data-testid="notification-settings-digest-source">
                  {t(SOURCE_KEY[prefs.general.digest.source])}
                </p>
                {followDigest && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-testid="notification-settings-digest-follow"
                    aria-label={followLabel(t('notificationSettings.digest'))}
                    disabled={!canWrite}
                    aria-describedby={readOnlyDescribedBy}
                    onClick={() => void apply(followDigest)}
                  >
                    {t('notificationSettings.followOrganization')}
                  </Button>
                )}
              </div>
            </div>
            <div className="space-y-1" data-testid="notification-settings-quiet-hours">
              <Label>{t('notificationSettings.quietHours')}</Label>
              <Suspense fallback={null}>
                <QuietHours
                  value={quietValue}
                  onChange={(v: QuietHoursWindow | null) => setQuietDraft(v)}
                  field={{ name: 'quiet_hours', type: 'quiet-hours', label: t('notificationSettings.quietHours') }}
                  readonly={!canWrite}
                />
              </Suspense>
              <div className="flex items-center gap-3">
                <Button
                  size="sm"
                  data-testid="notification-settings-quiet-hours-save"
                  disabled={!canWrite || !quietHoursSaveable(quietDraft)}
                  aria-describedby={readOnlyDescribedBy}
                  onClick={() => {
                    // A cleared window saves the explicit "no quiet hours", never empty.
                    if (quietHoursSaveable(quietDraft)) {
                      void apply(generalWrite(userId!, prefs.general, { quiet_hours: quietHoursStored(quietDraft) }));
                    }
                  }}
                >
                  {t('notificationSettings.save')}
                </Button>
                <span className="text-xs text-muted-foreground" data-testid="notification-settings-quiet-hours-source">
                  {t(SOURCE_KEY[prefs.general.quietHours.source])}
                </span>
                {followQuietHours && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-testid="notification-settings-quiet-hours-follow"
                    aria-label={followLabel(t('notificationSettings.quietHours'))}
                    disabled={!canWrite}
                    aria-describedby={readOnlyDescribedBy}
                    onClick={() => void apply(followQuietHours)}
                  >
                    {t('notificationSettings.followOrganization')}
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-3 pt-6">
            <h2 className="text-base font-semibold">{t('notificationSettings.matrix')}</h2>
            <div className="overflow-x-auto">
              <Table data-testid="notification-settings-matrix">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('notificationSettings.topic')}</TableHead>
                    {prefs.channels.map((c) => (
                      <TableHead key={c.channel} data-testid={`notification-settings-channel-${c.channel}`}>
                        <span>{channelLabel(c.channel)}</span>
                        {!c.configured && (
                          <Badge id={notConfiguredId(c.channel)} variant="outline" className="ms-2">
                            {t('notificationSettings.notConfigured')}
                          </Badge>
                        )}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {prefs.topics.map((topic) => (
                    <TableRow key={topic.topic} data-testid={`notification-settings-topic-${topic.topic}`}>
                      <TableCell className="min-w-48 font-medium">
                        <span data-testid={`notification-settings-topic-label-${topic.topic}`}>{topicLabel(topic)}</span>
                        {topic.mandatory && (
                          <Badge variant="secondary" className="ms-2">
                            {t('notificationSettings.alwaysDelivered')}
                          </Badge>
                        )}
                        {!topic.wildcard && topic.description && (
                          <p
                            className="mt-0.5 text-xs font-normal text-muted-foreground"
                            data-testid={`notification-settings-topic-description-${topic.topic}`}
                          >
                            {topic.description}
                          </p>
                        )}
                      </TableCell>
                      {prefs.channels.map((c) => {
                        const cell = cellFor(topic, c.channel);
                        if (!cell) return <TableCell key={c.channel} />;
                        const label = t('notificationSettings.toggleLabel', { topic: topicLabel(topic), channel: channelLabel(c.channel) });
                        return (
                          <TableCell key={c.channel}>
                            <div className="flex items-center gap-2">
                              <Switch
                                aria-label={label}
                                data-testid={`notification-settings-cell-${topic.topic}-${c.channel}`}
                                checked={c.configured && cell.enabled}
                                disabled={!canWrite || topic.mandatory || !c.configured}
                                aria-describedby={describedBy(
                                  readOnlyDescribedBy,
                                  c.configured ? undefined : notConfiguredId(c.channel),
                                )}
                                onCheckedChange={(on: boolean) => void apply(cellWrite(userId!, topic, cell, on))}
                              />
                              <span className="whitespace-nowrap text-xs text-muted-foreground">{t(SOURCE_KEY[cell.source])}</span>
                            </div>
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        {apiFetch && prefs.channels.some((c) => c.channel === SLACK_CHANNEL) && <SlackLinkSection apiFetch={apiFetch} />}
      </div>
    </ConsoleColumnPage>
  );
}
