// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from '../ui/view.zod';

/**
 * EmailTemplate — canonical FormView layout.
 *
 * Bound to `EmailTemplateDefinitionSchema` (the canonical `email_template`
 * metadata type). Bodies are rendered with the `code` widget so admins
 * get syntax highlighting for the HTML body; the plain-text body uses
 * a textarea since it is rarely styled. The subject declares `type: 'text'`,
 * so Studio draws it as a single-line input at any length; only a stored
 * subject that already holds a line break opens in a textarea, so an edit
 * cannot silently drop it.
 */
export const emailTemplateForm = defineMetadataForm({
  schemaId: 'email_template',
  type: 'simple',
  sections: [
    {
      label: 'Identity',
      // Delivery resolves a template through
      // `IEmailService.sendTemplate({ template: name, locale, ... })`. This
      // description is form help in Studio, so it says what that means for
      // the author and leaves the interface name here (#22093).
      description: 'Senders address this template by its name; the locale selects which language version of it is sent.',
      columns: 2,
      fields: [
        { field: 'name', required: true, colSpan: 1, helpText: 'Dotted snake_case (e.g. auth.password_reset, crm.welcome)' },
        { field: 'label', required: true, colSpan: 1, helpText: 'Name shown in lists.' },
        // No `category` input: the key is retired (#22876, ADR-0049) — nothing
        // read it, and the schema now refuses it with a migration note.
        { field: 'locale', colSpan: 1, helpText: 'BCP-47 tag — e.g. en-US, zh-CN' },
        { field: 'description', widget: 'textarea', colSpan: 2, helpText: 'What the mail is for. Recipients do not see it.' },
      ],
    },
    {
      label: 'Subject',
      description: 'Subject line. Supports {{var.path}} interpolation.',
      columns: 1,
      fields: [
        // `type: 'text'`: a subject is one line, and a multi-line box would
        // accept line breaks mail clients do not show as written. Declaring the
        // single-line type keeps the row an input however long the subject is;
        // a row that declares nothing turns multi-line past 80 characters.
        { field: 'subject', type: 'text', required: true, helpText: 'One line. Write {{user.name}} where a value goes, or {{amount | currency:EUR}} to format it.' },
      ],
    },
    {
      label: 'HTML body',
      description: 'Rich HTML body. Most clients strip <head>, so use inline styles.',
      columns: 1,
      fields: [
        { field: 'bodyHtml', required: true, type: 'code', language: 'html', helpText: 'Write {{user.name}} where a value goes, or {{amount | currency:EUR}} to format it.' },
      ],
    },
    {
      label: 'Plain-text body',
      description: 'Optional plain-text alternative. When omitted, the service strips tags from the HTML body to derive one. Providing one improves spam scoring.',
      columns: 1,
      fields: [
        { field: 'bodyText', widget: 'textarea', helpText: 'For mail programs that do not show HTML. Blank: made from the HTML body.' },
      ],
    },
    {
      label: 'Variables',
      description: 'The values this template needs. Sending is refused while a required one is missing.',
      columns: 1,
      fields: [
        // Drawn as rows, not as a JSON box: the sub-rows carry the words, which the
        // schema gives in English only.
        {
          field: 'variables', type: 'repeater', widget: 'json', helpText: '[{ "name": "user.name", "type": "string", "required": true, "description": "..." }]',
          fields: [
            { field: 'name', type: 'text', required: true, helpText: 'As written between the braces, such as user.name.' },
            { field: 'type', type: 'select', helpText: 'Kind of value. Blank: text.', options: [
              { label: 'Text', value: 'string' },
              { label: 'Number', value: 'number' },
              { label: 'Yes or no', value: 'boolean' },
              { label: 'Date', value: 'date' },
              { label: 'Web address', value: 'url' },
              { label: 'User', value: 'user' },
              { label: 'Record', value: 'record' },
            ] },
            { field: 'required', type: 'boolean', helpText: 'Refuse to send while this value is missing.' },
            { field: 'description', type: 'text', helpText: 'Note for whoever edits this template.' },
          ],
        },
      ],
    },
    {
      label: 'Delivery overrides',
      description: 'Optional per-template overrides for From / Reply-To.',
      columns: 2,
      fields: [
        {
          field: 'fromOverride', type: 'composite', widget: 'json', colSpan: 2, helpText: '{ "name": "Acme Sales", "address": "sales@acme.com" }',
          fields: [
            { field: 'name', label: 'Sender name', type: 'text', helpText: 'Name shown beside the address.' },
            { field: 'address', label: 'Email address', type: 'text', required: true, helpText: 'Address the mail is sent from.' },
          ],
        },
        { field: 'replyTo', colSpan: 2, helpText: 'Reply-To email address' },
      ],
    },
    {
      label: 'Status',
      columns: 2,
      fields: [
        { field: 'active', type: 'boolean', colSpan: 1, helpText: 'When off, sending this template is refused.' },
        // No `isSystem` input: the key is retired (#22876, ADR-0049) — nothing
        // enforced it, and the schema now refuses it with a migration note.
      ],
    },
  ],
});
