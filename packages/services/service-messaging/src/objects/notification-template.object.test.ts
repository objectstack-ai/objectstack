// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Subject and Body help on the notification template form names the
 * variables a template can write, and each one it names is one the renderer
 * fills. The help used to name only `{{ payload.x }}`, so an administrator who
 * had seen `{{ title }}` in a code-declared email template could not tell
 * whether it worked here. No topic declares its own payload keys, so the help
 * names the variables every render's context holds and the `payload.` spelling
 * for the rest; the pins below render each named variable through
 * `renderNotification`, so the help cannot name one the renderer leaves blank.
 */

import { describe, it, expect } from 'vitest';
import { NotificationTemplate } from './notification-template.object.js';
import { renderNotification, templateHoles } from '../template-renderer.js';

const fields = NotificationTemplate.fields as Record<string, { description?: string }>;
const HELP_FIELDS = ['subject', 'body'] as const;

/** The variables a help text names, as the renderer's own hole grammar reads them. */
function namedVariables(help: string): string[] {
    return templateHoles(help.replace('<key>', 'key')).map((hole) => hole.path);
}

describe('sys_notification_template — the Subject and Body help names the variables', () => {
    it.each(HELP_FIELDS)('%s names title, body, topic and the payload spelling', (field) => {
        expect(namedVariables(fields[field]?.description ?? '')).toEqual(['title', 'body', 'topic', 'payload.key']);
    });

    it.each(HELP_FIELDS)('every variable the %s help names is filled by the renderer', (field) => {
        const vars = namedVariables(fields[field]?.description ?? '');
        const template = vars.map((v) => `[{{ ${v} }}]`).join(' ');
        const rendered = renderNotification(
            { subject: template, body: template, format: 'text' },
            { topic: 'approval.requested', title: 'Approve PO-7', body: 'Needs your approval', payload: { key: 'K-1' } },
        );
        expect(rendered.subject).toBe('[Approve PO-7] [Needs your approval] [approval.requested] [K-1]');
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
