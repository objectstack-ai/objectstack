// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Subject and Body help on the notification template form sends its reader
 * to the variables instead of spelling them (#47387): the form lists them under
 * the chosen topic (`NotificationTopicVariables` in `ui/`), and only that list
 * can tell a topic that fills `{{ title }}` / `{{ body }}` from one sent outside
 * the notification path (the auth SMS topics), which fills neither. The English
 * source is pinned verbatim, since it is the text every locale translates; the
 * render pin keeps the variables a notification's list offers ones that
 * `renderNotification` fills.
 */

import { describe, it, expect } from 'vitest';
import { NotificationTemplate } from './notification-template.object.js';
import { renderNotification, templateHoles } from '../template-renderer.js';

const fields = NotificationTemplate.fields as Record<string, { description?: string }>;
const HELP_FIELDS = ['subject', 'body'] as const;

describe('sys_notification_template — the Subject and Body help points at the variables', () => {
    it.each(HELP_FIELDS)('%s spells no variable and says where they are listed', (field) => {
        const help = fields[field]?.description ?? '';
        expect(templateHoles(help)).toEqual([]);
        expect(help).toMatch(/The values you can insert are listed under the topic\.$/);
    });

    it('pins the English source', () => {
        expect(fields.subject?.description).toBe('The subject line of the email, for example “Your approval is needed”. '
            + 'An SMS uses it only when the body is empty. The values you can insert are listed under the topic.');
        expect(fields.body?.description).toBe('The text of the message, written in the format chosen in Body Format. '
            + 'The values you can insert are listed under the topic.');
    });

    it('every variable listed for a topic sent as a notification is filled by the renderer', () => {
        const template = ['topic', 'name', 'payload.name', 'title', 'body'].map((v) => `[{{ ${v} }}]`).join(' ');
        const rendered = renderNotification(
            { subject: template, body: template, format: 'text' },
            { topic: 'approval.requested', title: 'Approve PO-7', body: 'Needs your approval', payload: { name: 'N-1' } },
        );
        expect(rendered.subject).toBe('[approval.requested] [N-1] [N-1] [Approve PO-7] [Needs your approval]');
        expect(rendered.text).toBe(rendered.subject);
    });

    it('CONTROL — a variable the renderer does not fill renders blank, so the pin above can fail', () => {
        const rendered = renderNotification(
            { subject: '[{{ approvalUrl }}]', format: 'text' },
            { topic: 'approval.requested', title: 'Approve PO-7', payload: {} },
        );
        expect(rendered.subject).toBe('[]');
    });
});
