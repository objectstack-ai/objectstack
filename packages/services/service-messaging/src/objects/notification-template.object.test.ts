// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Subject and Body help on the notification template form names the
 * variables a template can write, and each one it names is one the renderer
 * fills. Topics now declare the values they send (the topic picker lists
 * them), so the help names `{{ topic }}`, each value as `{{ name }}` or
 * `{{ payload.name }}`, and scopes `{{ title }}` / `{{ body }}` to topics sent
 * as notifications: a topic sent outside that path (the auth SMS topics) fills
 * neither, and the help used to promise them on every topic. The English
 * source is pinned verbatim, since it is the text every locale translates;
 * the render pins check that each variable it names is one
 * `renderNotification` fills.
 */

import { describe, it, expect } from 'vitest';
import { NotificationTemplate } from './notification-template.object.js';
import { renderNotification, templateHoles } from '../template-renderer.js';

const fields = NotificationTemplate.fields as Record<string, { description?: string }>;
const HELP_FIELDS = ['subject', 'body'] as const;

/** The variables a help text names, as the renderer's own hole grammar reads them. */
function namedVariables(help: string): string[] {
    return templateHoles(help).map((hole) => hole.path);
}

describe('sys_notification_template — the Subject and Body help names the variables', () => {
    it.each(HELP_FIELDS)('%s names topic, the value spellings, then title and body', (field) => {
        expect(namedVariables(fields[field]?.description ?? '')).toEqual(['topic', 'name', 'payload.name', 'title', 'body']);
    });

    it('pins the English source both helps share, title and body scoped to notification topics', () => {
        const variables = 'Variables: {{ topic }}, each value the chosen topic sends as {{ name }} or {{ payload.name }} '
            + '(the topic picker lists them), and, on topics sent as notifications, {{ title }} and {{ body }} '
            + "(the notification's own title and text).";
        expect(fields.subject?.description).toBe('The email subject; an SMS sends it only when the body is empty. ' + variables);
        expect(fields.body?.description).toBe('Template body, interpreted per `format`. ' + variables);
    });

    it.each(HELP_FIELDS)('every variable the %s help names is filled by the renderer', (field) => {
        const vars = namedVariables(fields[field]?.description ?? '');
        const template = vars.map((v) => `[{{ ${v} }}]`).join(' ');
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
