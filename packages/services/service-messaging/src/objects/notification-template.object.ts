// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * The channels that READ a `sys_notification_template` row (the maintainer's
 * ruling D on #24770: narrow templates to the channels that render them). A
 * write that leaves a row naming any other channel is refused — see the
 * `channel_renders_template` rule below, which is built from this list and is
 * its only reader on the write path.
 *
 * Measured, not assumed — the readers are exactly three, all keyed on one of
 * these two values:
 *
 *  - the `email` channel, on its inline path only (`email-channel.ts`: a
 *    notification naming an email template takes `sendTemplate` and returns
 *    before the store is read);
 *  - the `sms` channel (`sms-channel.ts`), whether or not the notification
 *    names an email template — it has no template path of its own;
 *  - plugin-auth's phone OTP / invitation SMS (`phone-sms-texts.ts`,
 *    `channel: 'sms'`).
 *
 * The inbox reads no row on any path (`createInboxChannel` takes no store); its
 * localised content is the `email_template` a notify step names in `template`,
 * rendered through `IEmailService.renderTemplate`. So a row naming any other
 * channel would be stored and rendered nowhere — a silent no-op, which is why
 * the rule refuses it.
 *
 * Exported for this package's own readers, which use it rather than spell the
 * two values again: its tests, and the preference options door
 * (`preference-options.ts`), which serves it as `templateChannels` so the
 * console offers exactly these values. It is not on the package index.
 */
export const TEMPLATE_CHANNELS = ['email', 'sms'] as const;

/**
 * `sys_notification_template` — the email / SMS render template (ADR-0030
 * cross-cutting / P3).
 *
 * One row per `(topic, channel, locale)` carrying the `subject`/`body` a channel
 * renders from the event `payload` (declarative `{{ payload.x }}` interpolation,
 * plus `{{ title }}` / `{{ body }}` / `{{ topic }}` — see `template-renderer.ts`). `format` tells the channel how to treat `body`
 * (markdown/html/text). When no template matches, channels fall back to
 * `payload.title` / `payload.body` (the P0/P1 behavior), so templates are purely
 * additive. `channel` is one of {@link TEMPLATE_CHANNELS}; see there for who
 * reads a row and why no other value is accepted.
 *
 * An `html` / `mjml` body may place a hole only in element text or a quoted
 * plain-text attribute value, the two placements the renderer's encoding is
 * right for. A save placing one anywhere else is refused by the save hooks in
 * `notification-template-placement.ts` (#25082), which `MessagingServicePlugin`
 * binds on the engine. They are hooks rather than a rule here because a rule's
 * CEL condition has no reading of HTML placement.
 *
 * Studio-configurable (contributed to the Setup → Configuration nav). Belongs to
 * `service-messaging`.
 */
export const NotificationTemplate = ObjectSchema.create({
    name: 'sys_notification_template',
    label: 'Notification Template',
    pluralLabel: 'Notification Templates',
    icon: 'file-text',
    color: 'pink',
    isSystem: true,
    // [ADR-0103, #3355] Admin-writable DATA on a platform-defined schema: authored
    // from the Setup "Notification Templates" grid. The bucket default is full
    // CRUD, so no `userActions` block is needed — affordance is a declaration
    // only; permission sets remain the authz.
    managedBy: 'system-data',
    // Admin-facing copy; one row per (topic, channel, locale) — see the docblock.
    // It names the two channels that read a row and says the inbox reads none
    // (TEMPLATE_CHANNELS above is the measurement behind both halves).
    description: 'The email and SMS text each notification topic sends, per language. The in-app inbox never uses these templates.',
    // [ADR-0079] The record title: the template's subject, the field the
    // registry stamped when the retired `titleFormat` template stood here (an
    // object definition that declares one is refused at save and by
    // `os validate`).
    nameField: 'subject',
    highlightFields: ['topic', 'channel', 'locale', 'is_active'],

    // The one list view this object ships, declared for its `emptyState`: with
    // no view at all the console synthesizes an "All records" tab and draws
    // the generic "Nothing here yet" under it, which says nothing about what
    // belongs on this page. `columns: []` declares no projection on purpose —
    // the spec's "left to the renderer" form — so the grid keeps exactly the
    // columns it derived from `highlightFields` before this view existed, and
    // the view adds no filter, sort or page size of its own.
    listViews: {
        all: {
            type: 'grid',
            name: 'all',
            label: 'All',
            data: { provider: 'object', object: 'sys_notification_template' },
            columns: [],
            // Which channels read a row, what they send without one, and what
            // a notification naming an email template does: email and the
            // inbox render that email template and skip these rows, while SMS
            // has no template path and still reads its row here.
            emptyState: {
                title: 'No templates yet',
                message: 'Add a template per topic, channel (email or SMS) and language; until then, those channels send the title and body the notification carries. In-app content comes from an email template: a notification that names one sends it by email and in the inbox, and SMS still uses the template here.',
            },
        },
    },

    fields: {
        id: Field.text({ label: 'Template ID', required: true, readonly: true }),

        topic: Field.text({
            label: 'Topic',
            required: true,
            searchable: true,
            // [commit e4902d2b9] Sibling-declaration bound (route A, ruling 2026-08-24): template
            // topics are matched against the event's `sys_notification.topic`
            // (maxLength: 200 there).
            maxLength: 200,
            // [#30208 row 6, ruling E on #30527] The console's pick-or-type
            // input over the served topic list (`preference-options.ts`), the
            // same one the preference's `topic` declares; the field stays
            // `text`.
            widget: 'notification-topic',
        }),

        channel: Field.text({
            label: 'Channel',
            required: true,
            defaultValue: 'email',
            // [commit e4902d2b9] Machine channel-id vocabulary (route A, ruling 2026-08-24), same
            // sourcing as `sys_notification_delivery.channel`: registered
            // `MessagingChannel.id`s, 64 per the landed machine-vocabulary
            // precedent (sys_session.revoke_reason, maxLength: 64).
            maxLength: 64,
            // [#24983] The values a row is read for are TEMPLATE_CHANNELS; a
            // write that leaves any other value on the row is refused by the
            // `channel_renders_template` rule below. The field stays `text` on
            // purpose — see that rule for why a `select` is not the spelling.
            // [#39660, ruling E on #30527] The console's dropdown of the
            // served `templateChannels` (`preference-options.ts`): the
            // preference channel's widget, which on this object's record
            // form lists exactly TEMPLATE_CHANNELS. The refusal and the bound
            // above are unchanged; an unregistered widget degrades to the
            // text box.
            widget: 'notification-channel',
            description: 'Where this text is sent: by email or by SMS. Notifications inside the app never use it; to word those, '
                + 'use an email template.',
        }),

        locale: Field.text({
            label: 'Locale',
            required: true,
            // [#47387] No `defaultValue`: a literal is one language for every
            // organization, and a template left at `en` where people read
            // Chinese was rendered for none of them. A write that names no
            // language is stored in the organization's, by the `beforeInsert`
            // hook in `notification-template-locale.ts`; the console's create
            // form opens on the same one. Stored rows keep what they say.
            // [commit e4902d2b9] Sibling-declaration bound (route A, ruling 2026-08-24): the same
            // BCP-47 tag family `sys_email_template.locale` stores, bounded 16
            // there. The BOUND is shared, and so is the declared-fallback rung
            // (#28919, aligning with #28880); the FOLD is not. This object is
            // loaded by `NotificationTemplateStore` on `(topic, channel,
            // locale)` and walks a fixed candidate list — the named tag, then
            // its primary subtag (`zh-CN` -> `zh`), then the stack's declared
            // fallback (`i18n.fallbackLocale`, else `defaultLocale`, via the
            // i18n service's `getFallbackLocale`) and its primary subtag, then
            // `DEFAULT_LOCALE` ('en'). The store holds no locale list, so it
            // tries exact rows. `sys_email_template`, over the built-in
            // loader, folds a named locale with `resolveBundleLocale` against
            // the bundle's locale list, then folds the declared fallback the
            // same way, then retries the literal rung `en-US`.
            maxLength: 16,
            // [#39660, ruling E on #30527, analysis 7408971705 (3)] The
            // console's pick-or-type input: it suggests the deployment's
            // languages, the organization's first, and still takes any tag
            // up to the bound above. The field stays `text`; an unregistered
            // widget degrades to the text box.
            widget: 'locale-tag',
            description: 'The language this text is written in. Each person gets the template in their own language when there is '
                + 'one. A new template starts in your organization\'s language.',
        }),

        version: Field.number({
            label: 'Version',
            required: false,
            defaultValue: 1,
        }),

        subject: Field.text({
            label: 'Subject / Title',
            required: false,
            // The inbox reads no row, so this is the email subject; the SMS
            // channel sends the body, falling back to this only when the
            // rendered body is empty (`sms-channel.ts`). The help sends the
            // reader to the list the form's topic picker draws under the
            // topic (`NotificationTopicVariables` in `ui/`) instead of
            // spelling the placeholders: that list names exactly the values
            // the chosen topic sends, and only there can it say that `title` /
            // `body` exist on topics sent as notifications alone.
            description: 'The subject line of the email, for example “Your approval is needed”. An SMS uses it only when the body '
                + 'is empty. The values you can insert are listed under the topic.',
        }),

        body: Field.markdown({
            label: 'Body',
            required: false,
            // Same list of values as `subject`.
            description: 'The text of the message, written in the format chosen in Body Format. The values you can insert are '
                + 'listed under the topic.',
            // [#39569, ruling 7405856818 on #39412 item 2 = B] The record
            // page draws the body with the saved row's preview under it, as
            // the preview door (`notification-template-preview-routes.ts`)
            // renders it against sample values. A read face only: the edit
            // form keeps the markdown editor (the hint degrades to `type`).
            widget: 'notification-template-preview',
        }),

        format: Field.select(['markdown', 'html', 'text', 'mjml'], {
            label: 'Body Format',
            required: false,
            defaultValue: 'markdown',
        }),

        is_active: Field.boolean({
            label: 'Active',
            defaultValue: true,
            description: 'Turn this off to stop using the template without deleting it.',
        }),

        created_at: Field.datetime({ label: 'Created At', readonly: true }),
        updated_at: Field.datetime({ label: 'Updated At', required: false }),
    },

    indexes: [
        { fields: ['topic', 'channel', 'locale'] },
        { fields: ['topic'] },
    ],

    // [#24983] Ruling D ② on #24770: "② refuses stored or new non-email/sms
    // rows." Under the amended standing rule for narrowings after 18.0 GA, a
    // narrowing no conversion carries ships now as a BREAKING minor — and no
    // ADR-0087 conversion reaches stored DATA rows of a platform object — so the
    // refusal is this rule, at `severity: 'error'`, with no stored row rewritten.
    //
    // WHY `cross_field` AND NOT A `format` RULE. The ruling refuses STORED rows
    // as well as new ones, and the two spellings answer a stored row
    // differently (measured on a real ObjectQL over SqlDriver):
    //
    //  - A `format` rule judges the WRITE: it reads `channel` only when the
    //    payload names it (`checkFormat` returns early otherwise). An edit of a
    //    stored `inbox` row's body or `is_active` — which is what Setup's edit
    //    form sends, since it writes only the fields the user changed — would be
    //    accepted, and the row would stay stored and rendered nowhere, silently.
    //  - A `cross_field` (or `script`) rule is an INVARIANT: objectql evaluates
    //    its condition over the MERGED record (the stored row overlaid with the
    //    write) on insert, by-id update and per row of a predicate update. So a
    //    row naming another channel is refused on ANY edit that leaves it there,
    //    until an edit moves it to email or sms — frozen, not bricked: it is
    //    still read, listed and deleted (a delete runs no validation rule), and
    //    delivery is unchanged (no channel ever read it). `fields: ['channel']`
    //    attaches the refusal to `channel`, so an import row and the console
    //    point at that column.
    //
    // Why not a `select` with options `email` / `sms` (measured at this
    // commit): its refusal is the generic catalog sentence ("Channel must be one
    // of: email, sms", code `invalid_option`) with no per-field override to
    // carry the email-template prescription; an insert carrying an import's
    // kept option values admits `inbox`; it moves the column from `varchar(64)`
    // to `varchar(255)`; and it judges only the written value, so a stored row
    // passes every edit that does not name `channel`.
    //
    // The refusal is a `400 VALIDATION_FAILED` at the REST data door, a failed
    // row (`field: 'channel'`, `code: 'rule_violation'`) in an import commit and
    // a failed `VALIDATION_FAILED` row in a bulk update.
    validations: [
        {
            type: 'cross_field',
            name: 'channel_renders_template',
            label: 'Channel renders the template',
            description: 'Only the email and SMS channels read a notification template, so a template for any other channel would never be sent.',
            fields: ['channel'],
            // TRUE ⇒ violated. Built from TEMPLATE_CHANNELS, so the list is
            // spelled once: a CEL list of the two string literals.
            condition: `!(record.channel in ${JSON.stringify(TEMPLATE_CHANNELS)})`,
            severity: 'error',
            message: 'Only the email and sms channels use a notification template, so a template for any other channel is refused: set channel to email or sms, or delete the template. For in-app (inbox) content, write an email template (email_template) and name it in the notify step\'s template; email and the inbox both render it.',
        },
    ],
});
