/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `notification-topic` / `notification-channel` — the fillable arm of
 * `RegistryRefField` (#30208 row 6, ruling E on #30527).
 *
 * A notification preference's topic and channel are free text the server
 * stores as written; the preference options door only SUGGESTS values. These
 * pins hold what the arm promises:
 *
 *  - the list renders from the door, in its order, `*` first;
 *  - a failed or empty answer gives the plain text box, with no notice;
 *  - a value outside the list is committed as typed and shown marked
 *    "not in the list";
 *  - a channel the door marks not configured is listed, labelled, selectable.
 *
 * The door is reached through the host's fetch on `SchemaRendererContext`,
 * stubbed here with the door's own success envelope.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRendererProvider } from '@object-ui/react';
import { ComponentRegistry } from '@object-ui/core';
import { NotificationTopicField, NotificationChannelField } from '../RegistryRefField';
import { PREFERENCE_OPTIONS_URL } from '../preferenceOptions';
import { readFormObject, withFormObject } from '../permissionSetHolders';
// Module scope: the package entry registers every `field:<widget>` key the
// record form resolves a field's `widget:` hint through.
import { registerAllFields } from '../../index';

const ANSWER = {
  success: true,
  data: {
    topics: [
      { value: '*', wildcard: true, sources: [] },
      { value: 'approval.requested', wildcard: false, sources: ['platform', 'stored'] },
      { value: 'invoice.paid', wildcard: false, sources: ['flow'] },
    ],
    channels: [
      { value: '*', wildcard: true, configured: true },
      { value: 'inbox', wildcard: false, configured: true },
      { value: 'push', wildcard: false, configured: false },
    ],
  },
};

function door(answer: () => Promise<Response>) {
  return vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => answer());
}

const ok = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });

function mount(
  Widget: typeof NotificationTopicField,
  {
    apiFetch,
    value = '',
    onChange = vi.fn(),
    readonly = false,
  }: { apiFetch: ReturnType<typeof door>; value?: string; onChange?: any; readonly?: boolean },
) {
  render(
    <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
      <Widget
        value={value}
        onChange={onChange}
        readonly={readonly}
        field={{ name: 'topic', type: 'text', label: 'Topic' } as any}
        id="f-topic"
      />
    </SchemaRendererProvider>,
  );
  return { onChange };
}

function optionTexts(): string[] {
  return within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent ?? '');
}

afterEach(() => cleanup());

describe('the record form reaches the arm through `field:<widget>` (#30208 row 6)', () => {
  it.each([
    ['notification-topic', 'preference-option-topics', 'All topics (*)'],
    ['notification-channel', 'preference-option-channels', 'All channels (*)'],
  ])('`%s` is registered and lists the door', async (widget, testId, wildcard) => {
    registerAllFields();
    const Widget = ComponentRegistry.get(`field:${widget}`);
    expect(Widget).toBeDefined();

    const apiFetch = door(ok(ANSWER));
    render(
      <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
        <React.Suspense fallback={null}>
          {React.createElement(Widget!, { value: '', onChange: vi.fn(), field: { name: 'x', type: 'text' } })}
        </React.Suspense>
      </SchemaRendererProvider>,
    );
    fireEvent.click(await screen.findByTestId(testId));
    expect(optionTexts()[0]).toBe(wildcard);
  });
});

describe('notification-topic — the list renders from the door (#30208 row 6)', () => {
  it('reads the preference options door through the host fetch and lists its topics, `*` first', async () => {
    const apiFetch = door(ok(ANSWER));
    mount(NotificationTopicField, { apiFetch });

    fireEvent.click(await screen.findByTestId('preference-option-topics'));
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(String(apiFetch.mock.calls[0][0])).toBe(PREFERENCE_OPTIONS_URL);
    // The door's order, kept: the wildcard leads, by its words and its value.
    expect(optionTexts()).toEqual(['All topics (*)', 'approval.requested', 'invoice.paid']);
  });

  it('stores the picked value, the wildcard included', async () => {
    const apiFetch = door(ok(ANSWER));
    const { onChange } = mount(NotificationTopicField, { apiFetch });

    fireEvent.click(await screen.findByTestId('preference-option-topics'));
    fireEvent.click(screen.getByText('All topics (*)'));
    expect(onChange).toHaveBeenCalledWith('*');
  });

  it('shows a stored listed value by its own face, unmarked', async () => {
    const apiFetch = door(ok(ANSWER));
    mount(NotificationTopicField, { apiFetch, value: 'invoice.paid' });

    const trigger = await screen.findByTestId('preference-option-topics');
    expect(trigger).toHaveTextContent('invoice.paid');
    expect(trigger).not.toHaveAttribute('data-not-in-list');
  });

  it('a topic field and a channel field share one read of the door', async () => {
    const apiFetch = door(ok(ANSWER));
    render(
      <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
        <NotificationTopicField value="" onChange={vi.fn()} field={{ name: 'topic' } as any} />
        <NotificationChannelField value="" onChange={vi.fn()} field={{ name: 'channel' } as any} />
      </SchemaRendererProvider>,
    );
    expect(await screen.findByTestId('preference-option-topics')).toBeInTheDocument();
    expect(await screen.findByTestId('preference-option-channels')).toBeInTheDocument();
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });
});

describe('notification-topic — the plain text box when there is no list (#30208 row 6)', () => {
  it('a failed read gives the text box, with no notice, writing exactly what is typed', async () => {
    const apiFetch = door(async () => new Response('{}', { status: 500 }));
    const { onChange } = mount(NotificationTopicField, { apiFetch, value: 'approval.requested' });

    const box = await screen.findByRole('textbox');
    await vi.waitFor(() => expect(box).toBeEnabled());
    expect(box).toHaveValue('approval.requested');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByTestId('preference-option-topics')).toBeNull();

    fireEvent.change(box, { target: { value: 'invoices.paid' } });
    expect(onChange).toHaveBeenCalledWith('invoices.paid');
  });

  it('a rejected fetch gives the same text box', async () => {
    const apiFetch = door(async () => {
      throw new TypeError('Failed to fetch');
    });
    mount(NotificationTopicField, { apiFetch });

    const box = await screen.findByRole('textbox');
    await vi.waitFor(() => expect(box).toBeEnabled());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('no host fetch gives the same text box, and nothing is read', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch');
    const onChange = vi.fn();
    render(
      <SchemaRendererProvider dataSource={null}>
        <NotificationTopicField value="*" onChange={onChange} field={{ name: 'topic' } as any} />
      </SchemaRendererProvider>,
    );
    const box = screen.getByRole('textbox');
    expect(box).toBeEnabled();
    expect(box).toHaveValue('*');
    expect(globalFetch).not.toHaveBeenCalled();
    globalFetch.mockRestore();
  });

  it('an empty list gives the same text box', async () => {
    const apiFetch = door(ok({ success: true, data: { topics: [], channels: [] } }));
    mount(NotificationTopicField, { apiFetch });

    const box = await screen.findByRole('textbox');
    await vi.waitFor(() => expect(box).toBeEnabled());
    expect(screen.queryByTestId('preference-option-topics')).toBeNull();
  });
});

describe('notification-topic — a value outside the list (#30208 row 6)', () => {
  it('commits the typed text as written', async () => {
    const apiFetch = door(ok(ANSWER));
    const { onChange } = mount(NotificationTopicField, { apiFetch });

    fireEvent.click(await screen.findByTestId('preference-option-topics'));
    fireEvent.change(screen.getByTestId('preference-option-topics-search'), {
      target: { value: 'Invoices.Paid' },
    });
    fireEvent.click(screen.getByTestId('preference-option-topics-use-typed'));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('Invoices.Paid');
  });

  it('keeps a stored value the list lacks, marked "not in the list", and writes nothing', async () => {
    const apiFetch = door(ok(ANSWER));
    const { onChange } = mount(NotificationTopicField, { apiFetch, value: 'invoices.paid' });

    const trigger = await screen.findByTestId('preference-option-topics');
    expect(trigger).toHaveTextContent('invoices.paid (not in the list)');
    expect(trigger).toHaveAttribute('data-not-in-list', 'true');
    expect(onChange).not.toHaveBeenCalled();

    // It stays an option of its own, ahead of the listed values.
    fireEvent.click(trigger);
    expect(optionTexts()[0]).toBe('invoices.paid (not in the list)');
  });

  it('marks it on the read face too', async () => {
    const apiFetch = door(ok(ANSWER));
    mount(NotificationTopicField, { apiFetch, value: 'invoices.paid', readonly: true });

    expect(await screen.findByText('invoices.paid (not in the list)')).toHaveAttribute('data-not-in-list', 'true');
  });
});

describe('notification-channel — a channel that is not configured (#30208 row 6)', () => {
  it('is listed, labelled not configured, and selectable', async () => {
    const apiFetch = door(ok(ANSWER));
    const { onChange } = mount(NotificationChannelField, { apiFetch });

    fireEvent.click(await screen.findByTestId('preference-option-channels'));
    expect(optionTexts()).toEqual(['All channels (*)', 'inbox', 'push (not configured)']);

    const push = screen.getByText('push (not configured)').closest('[role="option"]')!;
    expect(push).toHaveAttribute('data-not-configured', 'true');
    expect(push).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(push);
    expect(onChange).toHaveBeenCalledWith('push');
  });
});

/**
 * objectstack#39651 — a registered topic (ruling 7409753977 on #39412, D, term
 * ③): the picker draws the label and description the door serves, and a
 * notification template's form lists the chosen topic's declared variables,
 * or the generic ones for any other topic. The door's shape is the service's
 * `PreferenceTopicOption`: `variables` absent = not declared, `[]` = declares none.
 */
const REGISTERED = {
  success: true,
  data: {
    topics: [
      { value: '*', wildcard: true, sources: [] },
      {
        value: 'approval.approved',
        wildcard: false,
        sources: ['platform'],
        label: 'Approval approved',
        description: 'Sent when a request you submitted is approved.',
        variables: [
          { name: 'record_name', description: 'The name of the approved record.' },
          { name: 'request.id', description: 'The approval request id.' },
        ],
      },
      {
        value: 'approval.reminder',
        wildcard: false,
        sources: ['platform'],
        label: 'Approval reminder',
        description: 'Sent to approvers who have not acted yet.',
      },
      { value: 'digest.ready', wildcard: false, sources: ['platform'], label: 'Digest ready', description: 'Sent daily.', variables: [] },
      { value: 'invoice.paid', wildcard: false, sources: ['flow'] },
    ],
    channels: [{ value: '*', wildcard: true, configured: true }],
  },
};

/** The topic field as the record form hands it on `objectName`'s form (`withFormObject`). */
function topicOn(objectName: string | undefined) {
  return withFormObject({ name: 'topic', type: 'text', label: 'Topic', widget: 'notification-topic' }, objectName) as any;
}

function mountTopic(field: any, value = '', readonly = false) {
  const apiFetch = door(ok(REGISTERED));
  render(
    <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
      <NotificationTopicField value={value} onChange={vi.fn()} readonly={readonly} field={field} />
    </SchemaRendererProvider>,
  );
}

describe('notification-topic — a registered topic by its label and description (objectstack#39651)', () => {
  it('lists a registered topic by its label beside its value, with its description under it', async () => {
    mountTopic(topicOn(undefined));
    fireEvent.click(await screen.findByTestId('preference-option-topics'));

    const approved = screen.getByText('Approval approved (approval.approved)').closest('[role="option"]')!;
    expect(approved).toHaveTextContent('Sent when a request you submitted is approved.');
    // A topic no feature registered keeps its bare value and no description.
    const invoice = screen.getByText('invoice.paid').closest('[role="option"]')!;
    expect(within(invoice as HTMLElement).queryByTestId('preference-option-topics-description')).toBeNull();
  });

  it('typing the label ranks the registered topic first, and the pick stores its value', async () => {
    const onChange = vi.fn();
    render(
      <SchemaRendererProvider dataSource={null} apiFetch={door(ok(REGISTERED))}>
        <NotificationTopicField value="" onChange={onChange} field={topicOn(undefined)} />
      </SchemaRendererProvider>,
    );
    fireEvent.click(await screen.findByTestId('preference-option-topics'));
    fireEvent.change(screen.getByTestId('preference-option-topics-search'), { target: { value: 'approval reminder' } });
    fireEvent.click(screen.getByText('Approval reminder (approval.reminder)'));
    expect(onChange).toHaveBeenCalledWith('approval.reminder');
  });

  it('draws a stored registered topic by its label on the trigger and the read face', async () => {
    mountTopic(topicOn(undefined), 'approval.approved');
    expect(await screen.findByTestId('preference-option-topics')).toHaveTextContent('Approval approved (approval.approved)');
    cleanup();
    mountTopic(topicOn(undefined), 'approval.approved', true);
    expect(await screen.findByText('Approval approved (approval.approved)')).toBeInTheDocument();
  });
});

describe("notification-topic — the template form lists the chosen topic's variables (objectstack#39651)", () => {
  const TEMPLATE = 'sys_notification_template';

  it('the record form stamps its object on a notification-topic field', () => {
    expect(readFormObject(topicOn(TEMPLATE))).toBe(TEMPLATE);
  });

  it("lists a declared topic's variables, each with what it is, and the one hole every sender fills", async () => {
    mountTopic(topicOn(TEMPLATE), 'approval.approved');
    const pane = await screen.findByTestId('notification-topic-variables');
    expect(pane).toHaveAttribute('data-variables', 'declared');
    const list = within(pane).getByTestId('notification-topic-variables-list');
    expect(within(list).getAllByRole('term').map((n) => n.textContent)).toEqual(['{{ record_name }}', '{{ request.id }}']);
    expect(list).toHaveTextContent('The name of the approved record.');
    expect(within(pane).getByTestId('notification-topic-variables-always')).toHaveTextContent('{{ topic }}');
  });

  // A declared topic may be sent outside a notification (plugin-auth's SMS
  // topics), where no notification title or text exists: the line under its
  // own list never promises `{{ title }}` / `{{ body }}`, on either face that
  // draws it. A topic that sends them lists them among its own variables.
  it.each([
    ['a topic that declares its variables', 'approval.approved', 'declared'],
    ['a topic that declares it sends none', 'digest.ready', 'none'],
  ])('promises no notification title or body under %s', async (_case, value, kind) => {
    mountTopic(topicOn(TEMPLATE), value);
    const pane = await screen.findByTestId('notification-topic-variables');
    expect(pane).toHaveAttribute('data-variables', kind);
    const always = within(pane).getByTestId('notification-topic-variables-always');
    expect(Array.from(always.querySelectorAll('code')).map((n) => n.textContent)).toEqual(['{{ topic }}']);
    expect(pane).not.toHaveTextContent('{{ title }}');
    expect(pane).not.toHaveTextContent('{{ body }}');
  });

  it('says so for a topic that declares it sends none', async () => {
    mountTopic(topicOn(TEMPLATE), 'digest.ready');
    const pane = await screen.findByTestId('notification-topic-variables');
    expect(pane).toHaveAttribute('data-variables', 'none');
    expect(within(pane).queryByTestId('notification-topic-variables-list')).toBeNull();
  });

  it.each([
    ['a registered topic whose sender declared nothing', 'approval.reminder'],
    ['a topic no feature registered', 'invoice.paid'],
    ['a typed value the list lacks', 'orders.shipped'],
    ['the wildcard', '*'],
  ])('shows the generic variables for %s', async (_case, value) => {
    mountTopic(topicOn(TEMPLATE), value);
    const pane = await screen.findByTestId('notification-topic-variables');
    expect(pane).toHaveAttribute('data-variables', 'generic');
    const terms = within(pane).getAllByRole('term').map((n) => n.textContent);
    expect(terms).toEqual(['{{ title }}', '{{ body }}', '{{ topic }}', '{{ payload.<key> }}']);
  });

  it('lists nothing before a topic is chosen, on a preference form, or on the read face', async () => {
    mountTopic(topicOn(TEMPLATE), '');
    expect(await screen.findByTestId('preference-option-topics')).toBeInTheDocument();
    expect(screen.queryByTestId('notification-topic-variables')).toBeNull();
    cleanup();
    mountTopic(topicOn('sys_notification_preference'), 'approval.approved');
    expect(await screen.findByTestId('preference-option-topics')).toBeInTheDocument();
    expect(screen.queryByTestId('notification-topic-variables')).toBeNull();
    cleanup();
    mountTopic(topicOn(TEMPLATE), 'approval.approved', true);
    expect(await screen.findByText('Approval approved (approval.approved)')).toBeInTheDocument();
    expect(screen.queryByTestId('notification-topic-variables')).toBeNull();
  });
});

describe("notification-channel — a notification template's channel lists the served template channels (objectstack#39660)", () => {
  const TEMPLATE = 'sys_notification_template';
  const WITH_TEMPLATE_CHANNELS = {
    success: true,
    data: {
      ...ANSWER.data,
      templateChannels: [
        { value: 'email', wildcard: false, configured: true },
        { value: 'sms', wildcard: false, configured: false },
      ],
    },
  };

  /** The channel field as the record form hands it on `objectName`'s form (`withFormObject`). */
  function channelOn(objectName: string | undefined) {
    return withFormObject({ name: 'channel', type: 'text', label: 'Channel', widget: 'notification-channel' }, objectName) as any;
  }

  function mountChannel(
    field: any,
    { body = WITH_TEMPLATE_CHANNELS as unknown, value = '', readonly = false }: { body?: unknown; value?: string; readonly?: boolean } = {},
  ) {
    const apiFetch = door(ok(body));
    const onChange = vi.fn();
    render(
      <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
        <NotificationChannelField value={value} onChange={onChange} readonly={readonly} field={field} />
      </SchemaRendererProvider>,
    );
    return { apiFetch, onChange };
  }

  it('on the template form, lists exactly the served template channels, in their order, with no wildcard', async () => {
    const { apiFetch, onChange } = mountChannel(channelOn(TEMPLATE));
    fireEvent.click(await screen.findByTestId('preference-option-templateChannels'));
    expect(String(apiFetch.mock.calls[0][0])).toBe(PREFERENCE_OPTIONS_URL);
    expect(optionTexts()).toEqual(['email', 'sms (not configured)']);

    fireEvent.click(screen.getByText('sms (not configured)'));
    expect(onChange).toHaveBeenCalledWith('sms');
  });

  it('offers no typed value there, while the preference channel still does', async () => {
    mountChannel(channelOn(TEMPLATE));
    fireEvent.click(await screen.findByTestId('preference-option-templateChannels'));
    fireEvent.change(screen.getByTestId('preference-option-templateChannels-search'), { target: { value: 'inbox' } });
    expect(screen.queryByTestId('preference-option-templateChannels-use-typed')).toBeNull();
    expect(screen.queryByRole('option')).toBeNull();
    cleanup();

    mountChannel(channelOn('sys_notification_preference'));
    fireEvent.click(await screen.findByTestId('preference-option-channels'));
    expect(optionTexts()).toEqual(['All channels (*)', 'inbox', 'push (not configured)']);
    fireEvent.change(screen.getByTestId('preference-option-channels-search'), { target: { value: 'whatsapp' } });
    expect(screen.getByTestId('preference-option-channels-use-typed')).toBeInTheDocument();
  });

  it('keeps a stored row naming another channel on screen, marked, on the trigger and the read face', async () => {
    const { onChange } = mountChannel(channelOn(TEMPLATE), { value: 'inbox' });
    const trigger = await screen.findByTestId('preference-option-templateChannels');
    expect(trigger).toHaveTextContent('inbox (not in the list)');
    fireEvent.click(trigger);
    expect(optionTexts()).toEqual(['inbox (not in the list)', 'email', 'sms (not configured)']);
    expect(onChange).not.toHaveBeenCalled();
    cleanup();

    mountChannel(channelOn(TEMPLATE), { value: 'inbox', readonly: true });
    expect(await screen.findByText('inbox (not in the list)')).toHaveAttribute('data-not-in-list', 'true');
  });

  it('an answer without the template list gives that field the plain text box, and the topic still lists', async () => {
    mountChannel(channelOn(TEMPLATE), { body: ANSWER, value: 'email' });
    const box = await screen.findByRole('textbox');
    await vi.waitFor(() => expect(box).toBeEnabled());
    expect(box).toHaveValue('email');
    expect(screen.queryByTestId('preference-option-templateChannels')).toBeNull();
    cleanup();

    mount(NotificationTopicField, { apiFetch: door(ok(ANSWER)) });
    fireEvent.click(await screen.findByTestId('preference-option-topics'));
    expect(optionTexts()).toEqual(['All topics (*)', 'approval.requested', 'invoice.paid']);
  });

  it("the template form's topic and channel share one request", async () => {
    const apiFetch = door(ok(WITH_TEMPLATE_CHANNELS));
    render(
      <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
        <NotificationTopicField value="" onChange={vi.fn()} field={topicOn(TEMPLATE)} />
        <NotificationChannelField value="" onChange={vi.fn()} field={channelOn(TEMPLATE)} />
      </SchemaRendererProvider>,
    );
    expect(await screen.findByTestId('preference-option-templateChannels')).toBeInTheDocument();
    expect(await screen.findByTestId('preference-option-topics')).toBeInTheDocument();
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });
});
