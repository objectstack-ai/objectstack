// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The account app's Notification Settings page (objectstack#34728): it draws
 * the door's matrix as the door answered it, a switch writes the person's own
 * row through the data door and the page reads the door again, a mandatory
 * topic cannot be switched, and a failed read says so instead of drawing a
 * guess.
 *
 * `t` echoes the KEY, so the assertions read which string the page asked for;
 * a string asked with parameters echoes their values after it, in order.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `«${key}»(${Object.values(params).join('|')})` : `«${key}»`,
    language: 'en',
  }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'alice' } }),
}));

import { AdapterCtx, SchemaRendererProvider } from '@object-ui/react';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { builtInLocales } from '@object-ui/i18n/locales';
import { NotificationSettingsPage } from './NotificationSettingsPage';
import { MY_PREFERENCES_URL } from './myPreferences';
import { SLACK_LINK_URL } from './slackDoors';
import { getAppComponent } from '../../services/componentRegistry';
// The registry check below loads every built-in page, which reaches the
// metadata admin's dynamic `@objectstack/lint` import: pay that load at
// collection, never inside a test's clocked window.
import '@objectstack/lint';
import '../../services/builtinComponents';

type General = { ownRowId?: string; digest: { value: string; source: string }; quietHours: { value: unknown; source: string } };

const BUILTIN_GENERAL: General = { digest: { value: 'none', source: 'builtin' }, quietHours: { value: null, source: 'builtin' } };

function answer(taskEnabled: boolean, taskRow?: string, general: General = BUILTIN_GENERAL) {
  return {
    data: {
      topics: [
        { topic: '*', wildcard: true, mandatory: false, channels: [{ channel: 'email', enabled: true, source: 'builtin' }, { channel: 'slack', enabled: true, source: 'builtin' }] },
        { topic: 'security.login', wildcard: false, mandatory: true, channels: [{ channel: 'email', enabled: true, source: 'mandatory' }, { channel: 'slack', enabled: true, source: 'mandatory' }] },
        {
          topic: 'task.assigned',
          wildcard: false,
          mandatory: false,
          channels: [
            { channel: 'email', enabled: taskEnabled, source: taskRow ? 'own' : 'default', ...(taskRow ? { ownRowId: taskRow } : {}) },
            { channel: 'slack', enabled: true, source: 'builtin' },
          ],
        },
      ],
      channels: [{ channel: 'email', configured: true }, { channel: 'slack', configured: false }],
      general: {
        enabled: { value: true, source: 'builtin' },
        ...general,
      },
    },
  };
}

const NO_SLACK_INSTALL = { data: { account: null, link: null } };

/**
 * The Slack link door (`/me/slack-link`) answers through `slackFetch`, so
 * `apiFetch` counts only the preference reads these tests are about.
 */
function host(
  apiFetch: ReturnType<typeof vi.fn>,
  adapter: { create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> },
  slackFetch: (url: string, init?: RequestInit) => Promise<Response> = async () => json(NO_SLACK_INSTALL),
) {
  const prefsFetch = apiFetch as unknown as (url: string, init?: RequestInit) => Promise<Response>;
  const routed = (url: string, init?: RequestInit) => (url.startsWith(SLACK_LINK_URL) ? slackFetch(url, init) : prefsFetch(url, init));
  return ({ children }: { children: ReactNode }) => (
    <AdapterCtx.Provider value={adapter as never}>
      <SchemaRendererProvider dataSource={adapter as never} apiFetch={routed as never}>
        {children}
      </SchemaRendererProvider>
    </AdapterCtx.Provider>
  );
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('NotificationSettingsPage', () => {
  it('draws the matrix the door answered, sources and unconfigured channels included', async () => {
    const apiFetch = vi.fn(async () => json(answer(false)));
    const adapter = { create: vi.fn(), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    const cell = await screen.findByTestId('notification-settings-cell-task.assigned-email');
    expect(apiFetch).toHaveBeenCalledWith(MY_PREFERENCES_URL, expect.anything());
    expect(cell).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('notification-settings-topic-task.assigned')).toHaveTextContent('«notificationSettings.sourceDefault»');
    expect(screen.getByTestId('notification-settings-channel-slack')).toHaveTextContent('«notificationSettings.notConfigured»');
    expect(screen.getByTestId('notification-settings-channel-email')).not.toHaveTextContent('«notificationSettings.notConfigured»');
    expect(screen.getByTestId('notification-settings-topic-*')).toHaveTextContent('«notificationSettings.allTopics»');
    expect(screen.getByTestId('notification-settings-general-warning')).toBeInTheDocument();
  });

  it('a mandatory topic is always delivered and cannot be switched off', async () => {
    const apiFetch = vi.fn(async () => json(answer(false)));
    const adapter = { create: vi.fn(), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    const cell = await screen.findByTestId('notification-settings-cell-security.login-email');
    expect(cell).toBeDisabled();
    expect(screen.getByTestId('notification-settings-topic-security.login')).toHaveTextContent('«notificationSettings.alwaysDelivered»');
  });

  it('switching a cell creates the person’s own row, then draws the door’s new answer', async () => {
    const apiFetch = vi.fn().mockResolvedValueOnce(json(answer(false))).mockResolvedValueOnce(json(answer(true, 'row-new')));
    const adapter = { create: vi.fn(async () => ({ id: 'row-new' })), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    fireEvent.click(await screen.findByTestId('notification-settings-cell-task.assigned-email'));
    await waitFor(() =>
      expect(screen.getByTestId('notification-settings-cell-task.assigned-email')).toHaveAttribute('aria-checked', 'true'),
    );
    expect(adapter.create).toHaveBeenCalledWith('sys_notification_preference', {
      user_id: 'alice',
      topic: 'task.assigned',
      channel: 'email',
      enabled: true,
    });
    expect(adapter.update).not.toHaveBeenCalled();
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('notification-settings-topic-task.assigned')).toHaveTextContent('«notificationSettings.sourceOwn»');
  });

  it('switching a cell the person already set updates their row', async () => {
    const apiFetch = vi.fn().mockResolvedValueOnce(json(answer(false, 'row-1'))).mockResolvedValueOnce(json(answer(true, 'row-1')));
    const adapter = { create: vi.fn(), update: vi.fn(async () => ({})) };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    fireEvent.click(await screen.findByTestId('notification-settings-cell-task.assigned-email'));
    await waitFor(() => expect(adapter.update).toHaveBeenCalledWith('sys_notification_preference', 'row-1', { enabled: true }));
    expect(adapter.create).not.toHaveBeenCalled();
  });

  it('changing the digest writes the person’s own (*, *) row', async () => {
    const apiFetch = vi.fn().mockResolvedValue(json(answer(false)));
    const adapter = { create: vi.fn(async () => ({})), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    fireEvent.change(await screen.findByTestId('notification-settings-digest'), { target: { value: 'weekly' } });
    await waitFor(() =>
      expect(adapter.create).toHaveBeenCalledWith('sys_notification_preference', {
        user_id: 'alice',
        topic: '*',
        channel: '*',
        enabled: true,
        digest: 'weekly',
      }),
    );
  });

  it('an organization digest in force: "No digest" is offered and saves the explicit none', async () => {
    const orgDaily: General = { ...BUILTIN_GENERAL, digest: { value: 'daily', source: 'default' } };
    const apiFetch = vi.fn().mockResolvedValue(json(answer(false, undefined, orgDaily)));
    const adapter = { create: vi.fn(async () => ({})), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    const select = (await screen.findByTestId('notification-settings-digest')) as HTMLSelectElement;
    expect(select.value).toBe('daily');
    expect([...select.options].map((o) => o.value)).toEqual(['none', 'daily', 'weekly']);
    expect(screen.getByTestId('notification-settings-digest-source')).toHaveTextContent('«notificationSettings.sourceDefault»');
    fireEvent.change(select, { target: { value: 'none' } });
    await waitFor(() =>
      expect(adapter.create).toHaveBeenCalledWith('sys_notification_preference', {
        user_id: 'alice',
        topic: '*',
        channel: '*',
        enabled: true,
        digest: 'none',
      }),
    );
  });

  it('with no digest in force, "No digest" is the current value', async () => {
    const apiFetch = vi.fn().mockResolvedValue(json(answer(false)));
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, { create: vi.fn(), update: vi.fn() }) });

    const select = (await screen.findByTestId('notification-settings-digest')) as HTMLSelectElement;
    expect(select.value).toBe('none');
    expect(screen.getByTestId('notification-settings-digest-source')).toHaveTextContent('«notificationSettings.sourceBuiltin»');
  });

  it('organization quiet hours in force: a cleared window saves the explicit off', async () => {
    const orgQuiet: General = { ...BUILTIN_GENERAL, quietHours: { value: { start: '22:00', end: '07:00' }, source: 'default' } };
    const apiFetch = vi.fn().mockResolvedValue(json(answer(false, undefined, orgQuiet)));
    const adapter = { create: vi.fn(async () => ({})), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    const start = await screen.findByTestId('quiet-hours-start');
    const end = screen.getByTestId('quiet-hours-end');
    const save = screen.getByTestId('notification-settings-quiet-hours-save');
    expect(screen.getByTestId('notification-settings-quiet-hours-source')).toHaveTextContent('«notificationSettings.sourceDefault»');

    fireEvent.change(start, { target: { value: '' } });
    fireEvent.change(end, { target: { value: '' } });
    await waitFor(() => expect(save).not.toBeDisabled());
    fireEvent.click(save);
    await waitFor(() =>
      expect(adapter.create).toHaveBeenCalledWith('sys_notification_preference', {
        user_id: 'alice',
        topic: '*',
        channel: '*',
        enabled: true,
        quiet_hours: { off: true },
      }),
    );
  });

  it('organization quiet hours in force: a half-filled window cannot be saved, a complete one can', async () => {
    const orgQuiet: General = { ...BUILTIN_GENERAL, quietHours: { value: { start: '22:00', end: '07:00' }, source: 'default' } };
    const apiFetch = vi.fn().mockResolvedValue(json(answer(false, undefined, orgQuiet)));
    const adapter = { create: vi.fn(async () => ({})), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    const start = await screen.findByTestId('quiet-hours-start');
    const end = screen.getByTestId('quiet-hours-end');
    const save = screen.getByTestId('notification-settings-quiet-hours-save');

    fireEvent.change(start, { target: { value: '' } });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(adapter.create).not.toHaveBeenCalled();

    fireEvent.change(start, { target: { value: '23:00' } });
    fireEvent.change(end, { target: { value: '06:00' } });
    await waitFor(() => expect(save).not.toBeDisabled());
    fireEvent.click(save);
    await waitFor(() =>
      expect(adapter.create).toHaveBeenCalledWith('sys_notification_preference', {
        user_id: 'alice',
        topic: '*',
        channel: '*',
        enabled: true,
        quiet_hours: { start: '23:00', end: '06:00' },
      }),
    );
  });

  it('a refused write is shown, and the matrix keeps what is in force', async () => {
    const apiFetch = vi.fn().mockResolvedValue(json(answer(false)));
    const adapter = { create: vi.fn(async () => Promise.reject(new Error('Permission denied'))), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    fireEvent.click(await screen.findByTestId('notification-settings-cell-task.assigned-email'));
    expect(await screen.findByTestId('notification-settings-save-failed')).toHaveTextContent('«notificationSettings.saveFailed»');
    expect(screen.getByTestId('notification-settings-cell-task.assigned-email')).toHaveAttribute('aria-checked', 'false');
  });

  it('a failed read says so and draws no matrix', async () => {
    const apiFetch = vi.fn(async () => json({}, 500));
    const adapter = { create: vi.fn(), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    expect(await screen.findByTestId('notification-settings-load-failed')).toHaveTextContent('«notificationSettings.loadFailed»');
    expect(screen.queryByTestId('notification-settings-matrix')).toBeNull();
  });

  // [objectstack ruling 7073270426 on #35123] Empty is "not set": the person's
  // own (*, *) row with the field emptied hands it back to the organization.
  describe('"Follow organization setting" returns digest and quiet hours to the organization', () => {
    const OWN_WINDOW = { start: '12:00', end: '13:00' };
    const ORG_WINDOW = { start: '22:00', end: '07:00' };
    const ownBoth: General = {
      ownRowId: 'row-g',
      digest: { value: 'weekly', source: 'own' },
      quietHours: { value: OWN_WINDOW, source: 'own' },
    };

    it('the digest round trip: their own weekly, cleared to empty, then the organization daily drawn as inherited', async () => {
      const cleared: General = { ...ownBoth, digest: { value: 'daily', source: 'default' } };
      const apiFetch = vi
        .fn()
        .mockResolvedValueOnce(json(answer(false, undefined, ownBoth)))
        .mockResolvedValueOnce(json(answer(false, undefined, cleared)));
      const adapter = { create: vi.fn(), update: vi.fn(async () => ({})) };
      render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

      expect(await screen.findByTestId('notification-settings-digest-source')).toHaveTextContent('«notificationSettings.sourceOwn»');
      const follow = screen.getByTestId('notification-settings-digest-follow');
      expect(follow).toHaveTextContent('«notificationSettings.followOrganization»');
      expect(follow).toHaveAttribute('aria-label', '«notificationSettings.followOrganizationFor»(«notificationSettings.digest»)');
      fireEvent.click(follow);

      await waitFor(() =>
        expect(screen.getByTestId('notification-settings-digest-source')).toHaveTextContent('«notificationSettings.sourceDefault»'),
      );
      expect(adapter.update).toHaveBeenCalledTimes(1);
      expect(adapter.update).toHaveBeenCalledWith('sys_notification_preference', 'row-g', { digest: null });
      expect(adapter.create).not.toHaveBeenCalled();
      expect(apiFetch).toHaveBeenCalledTimes(2);
      expect((screen.getByTestId('notification-settings-digest') as HTMLSelectElement).value).toBe('daily');
      // Nothing left to clear on the digest; quiet hours are still their own.
      expect(screen.queryByTestId('notification-settings-digest-follow')).toBeNull();
      expect(screen.getByTestId('notification-settings-quiet-hours-follow')).toBeInTheDocument();
    });

    it('the quiet-hours round trip: their own window, cleared to empty, then the organization window drawn as inherited', async () => {
      const cleared: General = { ...ownBoth, quietHours: { value: ORG_WINDOW, source: 'default' } };
      const apiFetch = vi
        .fn()
        .mockResolvedValueOnce(json(answer(false, undefined, ownBoth)))
        .mockResolvedValueOnce(json(answer(false, undefined, cleared)));
      const adapter = { create: vi.fn(), update: vi.fn(async () => ({})) };
      render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

      expect(((await screen.findByTestId('quiet-hours-start')) as HTMLInputElement).value).toBe('12:00');
      fireEvent.click(screen.getByTestId('notification-settings-quiet-hours-follow'));

      await waitFor(() =>
        expect(screen.getByTestId('notification-settings-quiet-hours-source')).toHaveTextContent('«notificationSettings.sourceDefault»'),
      );
      expect(adapter.update).toHaveBeenCalledTimes(1);
      expect(adapter.update).toHaveBeenCalledWith('sys_notification_preference', 'row-g', { quiet_hours: null });
      expect(((await screen.findByTestId('quiet-hours-start')) as HTMLInputElement).value).toBe('22:00');
      expect(screen.queryByTestId('notification-settings-quiet-hours-follow')).toBeNull();
    });

    it('nothing to clear, no action: no own (*, *) row, or a field that is not their own answer', async () => {
      const orgOnly: General = { digest: { value: 'daily', source: 'default' }, quietHours: { value: ORG_WINDOW, source: 'default' } };
      const apiFetch = vi.fn().mockResolvedValue(json(answer(false, undefined, orgOnly)));
      render(<NotificationSettingsPage />, { wrapper: host(apiFetch, { create: vi.fn(), update: vi.fn() }) });
      await screen.findByTestId('notification-settings-digest');
      expect(screen.queryByTestId('notification-settings-digest-follow')).toBeNull();
      expect(screen.queryByTestId('notification-settings-quiet-hours-follow')).toBeNull();
      cleanup();

      // An own (*, *) row that sets only the digest: quiet hours still follow the organization.
      const digestOnly: General = { ownRowId: 'row-g', digest: { value: 'none', source: 'own' }, quietHours: { value: ORG_WINDOW, source: 'default' } };
      render(<NotificationSettingsPage />, {
        wrapper: host(vi.fn().mockResolvedValue(json(answer(false, undefined, digestOnly))), { create: vi.fn(), update: vi.fn() }),
      });
      expect(await screen.findByTestId('notification-settings-digest-follow')).toBeInTheDocument();
      expect(screen.queryByTestId('notification-settings-quiet-hours-follow')).toBeNull();
    });
  });

  describe('a topic row is named by its registered label, never its key where one exists', () => {
    /** The door's answer with `task.assigned` registered under a label in the reader's language. */
    const labelled = () => {
      const body = answer(false);
      Object.assign(body.data.topics[2], { label: '任务已分配', description: '有任务分配给你时。' });
      return body;
    };

    it('draws the label with the description beneath it, and names the switch by the label', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      render(<NotificationSettingsPage />, { wrapper: host(vi.fn(async () => json(labelled())), { create: vi.fn(), update: vi.fn() }) });

      expect(await screen.findByTestId('notification-settings-topic-label-task.assigned')).toHaveTextContent(/^任务已分配$/);
      expect(screen.getByTestId('notification-settings-topic-description-task.assigned')).toHaveTextContent('有任务分配给你时。');
      expect(screen.getByTestId('notification-settings-cell-task.assigned-email')).toHaveAttribute(
        'aria-label',
        '«notificationSettings.toggleLabel»(任务已分配|«notificationChannels.email»(email))',
      );
      // `*` keeps the page's own text, and has no description line.
      expect(screen.getByTestId('notification-settings-topic-label-*')).toHaveTextContent(/^«notificationSettings\.allTopics»$/);
      expect(screen.queryByTestId('notification-settings-topic-description-*')).toBeNull();
      // The labelled topic does not warn; the unlabelled one does, below.
      expect(warn.mock.calls.flat().join('\n')).not.toContain("'task.assigned'");
    });

    it('a topic with no registered label shows its key, and a development build warns once for it', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      // A key no other test draws: the warning is once per key for the whole module.
      const body = labelled();
      body.data.topics.push({ ...body.data.topics[2], topic: 'custom.unregistered', label: undefined, description: undefined } as never);
      const apiFetch = vi.fn(async () => json(body));
      render(<NotificationSettingsPage />, { wrapper: host(apiFetch, { create: vi.fn(), update: vi.fn() }) });

      expect(await screen.findByTestId('notification-settings-topic-label-custom.unregistered')).toHaveTextContent(/^custom\.unregistered$/);
      expect(screen.queryByTestId('notification-settings-topic-description-custom.unregistered')).toBeNull();
      const warned = () => warn.mock.calls.filter((c) => String(c[0]).includes("Topic 'custom.unregistered' has no registered label")).length;
      await waitFor(() => expect(warned()).toBe(1));

      // Drawn again, the same key does not warn again.
      cleanup();
      render(<NotificationSettingsPage />, { wrapper: host(apiFetch, { create: vi.fn(), update: vi.fn() }) });
      await screen.findByTestId('notification-settings-topic-label-custom.unregistered');
      expect(warned()).toBe(1);
    });
  });

  it("an unconfigured channel's switches are disabled, each described by the column's note; a configured one's are not", async () => {
    const apiFetch = vi.fn(async () => json(answer(false)));
    const adapter = { create: vi.fn(), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    await screen.findByTestId('notification-settings-cell-task.assigned-slack');
    const note = screen.getByTestId('notification-settings-channel-slack').querySelector('[id]')!;
    expect(note).toHaveTextContent('«notificationSettings.notConfigured»');
    for (const topic of ['*', 'task.assigned']) {
      const slack = screen.getByTestId(`notification-settings-cell-${topic}-slack`);
      expect(slack, topic).toBeDisabled();
      expect(slack, topic).toHaveAttribute('aria-describedby', note.id);
      fireEvent.click(slack);
    }
    expect(adapter.create).not.toHaveBeenCalled();
    expect(adapter.update).not.toHaveBeenCalled();

    const email = screen.getByTestId('notification-settings-cell-task.assigned-email');
    expect(email).not.toBeDisabled();
    expect(email).not.toHaveAttribute('aria-describedby');
  });

  it('every built-in locale carries the same keys and placeholders', () => {
    type Pack = { notificationSettings?: Record<string, string> };
    const en = (builtInLocales as Record<string, Pack>).en.notificationSettings!;
    const placeholders = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort();
    for (const [locale, pack] of Object.entries(builtInLocales as Record<string, Pack>)) {
      expect(Object.keys(pack.notificationSettings ?? {}).sort(), locale).toEqual(Object.keys(en).sort());
      for (const key of Object.keys(en)) {
        expect(placeholders(pack.notificationSettings![key]), `${locale}.notificationSettings.${key}`).toEqual(placeholders(en[key]));
      }
    }
  });
});

describe('channel names and unconfigured switches (objectstack#40048)', () => {
  it('each channel header and switch name reads the channel name from the pack, the id only as its fallback', async () => {
    const apiFetch = vi.fn(async () => json(answer(false)));
    const adapter = { create: vi.fn(), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    await screen.findByTestId('notification-settings-cell-task.assigned-email');
    expect(screen.getByTestId('notification-settings-channel-email')).toHaveTextContent('«notificationChannels.email»(email)');
    expect(screen.getByTestId('notification-settings-channel-slack')).toHaveTextContent('«notificationChannels.slack»(slack)');
    expect(screen.getByTestId('notification-settings-cell-task.assigned-email')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('«notificationChannels.email»(email)'),
    );
  });

  it('an unconfigured channel draws its switches off, whatever the stored preference says', async () => {
    const apiFetch = vi.fn(async () => json(answer(true)));
    const adapter = { create: vi.fn(), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: host(apiFetch, adapter) });

    // Both cells are stored `enabled: true`; only the configured channel draws on.
    const slack = await screen.findByTestId('notification-settings-cell-task.assigned-slack');
    expect(slack).toBeDisabled();
    expect(slack).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('notification-settings-cell-task.assigned-email')).toHaveAttribute('aria-checked', 'true');
    // A mandatory topic on a configured channel still draws on.
    expect(screen.getByTestId('notification-settings-cell-security.login-email')).toHaveAttribute('aria-checked', 'true');
  });

  it('every built-in locale names the same channels, each in its own words', () => {
    type Pack = { notificationChannels?: Record<string, string> };
    const packs = builtInLocales as Record<string, Pack>;
    const ids = Object.keys(packs.en.notificationChannels!).sort();
    expect(ids).toEqual(['email', 'inbox', 'push', 'slack', 'sms']);
    for (const [locale, pack] of Object.entries(packs)) {
      expect(Object.keys(pack.notificationChannels ?? {}).sort(), locale).toEqual(ids);
      for (const id of ids) expect(pack.notificationChannels![id], `${locale}.${id}`).not.toBe('');
    }
    expect(packs['zh-Hans'].notificationChannels).toMatchObject({ inbox: '站内', email: '邮件', sms: '短信', push: '推送' });
  });
});

describe('the account app names the page', () => {
  it('account:notification_settings resolves to this page', async () => {
    const entry = getAppComponent('account:notification_settings');
    expect(entry).toMatchObject({ ref: 'account:notification_settings', source: '@object-ui/app-shell' });
    const apiFetch = vi.fn(async () => json(answer(false)));
    const Registered = entry!.component;
    render(<Registered />, { wrapper: host(apiFetch, { create: vi.fn(), update: vi.fn() }) });
    expect(await screen.findByTestId('notification-settings-matrix')).toBeInTheDocument();
  });
});

/**
 * Who may change the page: the caller's grant on `sys_notification_preference`,
 * read from the real `MePermissionsProvider` over each persona's `/me/permissions`
 * answer, shaped as the default sets serve it (plugin-security
 * `default-permission-sets.ts`): `external_default` names no row for the
 * object and carries no `'*'`, `member_default` grants create and edit on it,
 * and `organization_admin` reaches it through its `'*'` row.
 */
describe('the caller\'s grant on sys_notification_preference decides whether the page writes', () => {
  function served(objects: Record<string, Record<string, boolean>>, positions: string[]): MePermissionsAuthenticatedResponse {
    return {
      authenticated: true,
      userId: 'alice',
      tenantId: null,
      positions,
      hasAnyQueue: false,
      objectsUsingQueues: [],
      permissionSets: [],
      objects,
      fields: {},
    } as MePermissionsAuthenticatedResponse;
  }

  const EXTERNAL = served(
    {
      sys_user: { allowRead: true, allowCreate: false, allowEdit: true, allowDelete: false },
      sys_user_preference: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false },
      sys_notification_receipt: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
    },
    ['org_external'],
  );
  const MEMBER = served(
    { sys_notification_preference: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } },
    ['org_member'],
  );
  const ORG_ADMIN = served(
    {
      '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true },
    },
    ['org_admin'],
  );

  function hostAs(
    permissions: MePermissionsAuthenticatedResponse,
    apiFetch: ReturnType<typeof vi.fn>,
    adapter: { create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> },
  ) {
    const Inner = host(apiFetch, adapter);
    return ({ children }: { children: ReactNode }) => (
      <MePermissionsProvider initialPermissions={permissions}>
        <Inner>{children}</Inner>
      </MePermissionsProvider>
    );
  }

  it('an external member sees every control disabled with the reason, and no write is sent', async () => {
    // A row an administrator wrote in their name: the digest is their own answer, so its action is drawn, disabled.
    const orgQuiet: General = {
      ownRowId: 'row-g',
      digest: { value: 'weekly', source: 'own' },
      quietHours: { value: { start: '22:00', end: '07:00' }, source: 'default' },
    };
    const apiFetch = vi.fn(async () => json(answer(false, undefined, orgQuiet)));
    const adapter = { create: vi.fn(), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: hostAs(EXTERNAL, apiFetch, adapter) });

    const reason = await screen.findByTestId('notification-settings-read-only');
    expect(reason).toHaveTextContent('«notificationSettings.readOnly»');
    const reasonId = reason.querySelector('[id]')!.id;

    const cell = screen.getByTestId('notification-settings-cell-task.assigned-email');
    const digest = screen.getByTestId('notification-settings-digest');
    const save = screen.getByTestId('notification-settings-quiet-hours-save');
    const follow = screen.getByTestId('notification-settings-digest-follow');
    for (const control of [cell, digest, save, follow]) {
      expect(control).toBeDisabled();
      expect(control).toHaveAttribute('aria-describedby', reasonId);
    }
    // The quiet hours read as text, not as inputs to edit.
    expect(screen.queryByTestId('quiet-hours-start')).toBeNull();
    // What is in force is still drawn.
    expect(screen.getByTestId('notification-settings-topic-task.assigned')).toHaveTextContent('«notificationSettings.sourceDefault»');

    fireEvent.click(cell);
    fireEvent.change(digest, { target: { value: 'weekly' } });
    fireEvent.click(save);
    fireEvent.click(follow);
    expect(adapter.create).not.toHaveBeenCalled();
    expect(adapter.update).not.toHaveBeenCalled();
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a member (member_default grants create and edit)', MEMBER],
    ['an organization administrator (the wildcard row)', ORG_ADMIN],
  ])('%s sees no change: no reason, and a switch writes', async (_persona, permissions) => {
    const apiFetch = vi.fn().mockResolvedValueOnce(json(answer(false))).mockResolvedValueOnce(json(answer(true, 'row-new')));
    const adapter = { create: vi.fn(async () => ({ id: 'row-new' })), update: vi.fn() };
    render(<NotificationSettingsPage />, { wrapper: hostAs(permissions, apiFetch, adapter) });

    const cell = await screen.findByTestId('notification-settings-cell-task.assigned-email');
    expect(screen.queryByTestId('notification-settings-read-only')).toBeNull();
    expect(cell).not.toBeDisabled();
    expect(cell).not.toHaveAttribute('aria-describedby');
    expect(screen.getByTestId('notification-settings-digest')).not.toBeDisabled();

    fireEvent.click(cell);
    await waitFor(() =>
      expect(adapter.create).toHaveBeenCalledWith('sys_notification_preference', {
        user_id: 'alice',
        topic: 'task.assigned',
        channel: 'email',
        enabled: true,
      }),
    );
  });
});

describe('the Slack section is drawn only where the preference door lists slack', () => {
  const withoutSlack = () => {
    const body = answer(false);
    body.data.channels = body.data.channels.filter((c) => c.channel !== 'slack');
    body.data.topics = body.data.topics.map((t) => ({ ...t, channels: t.channels.filter((c) => c.channel !== 'slack') }));
    return body;
  };

  it('with slack listed, the section reads the person’s link', async () => {
    const slackFetch = vi.fn(async () => json(NO_SLACK_INSTALL));
    render(<NotificationSettingsPage />, { wrapper: host(vi.fn(async () => json(answer(false))), { create: vi.fn(), update: vi.fn() }, slackFetch) });

    expect(await screen.findByTestId('slack-link-section')).toBeInTheDocument();
    await waitFor(() => expect(slackFetch).toHaveBeenCalledWith(SLACK_LINK_URL, expect.objectContaining({ method: 'GET' })));
  });

  it('without slack listed, no section and no Slack door is called', async () => {
    const slackFetch = vi.fn(async () => json(NO_SLACK_INSTALL));
    render(<NotificationSettingsPage />, { wrapper: host(vi.fn(async () => json(withoutSlack())), { create: vi.fn(), update: vi.fn() }, slackFetch) });

    await screen.findByTestId('notification-settings-matrix');
    expect(screen.queryByTestId('slack-link-section')).toBeNull();
    expect(slackFetch).not.toHaveBeenCalled();
  });
});
