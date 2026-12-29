/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The variables a notification template's chosen topic offers, drawn under the
 * `notification-topic` picker on the template's record form (ruling 7409753977
 * on #39412, D, term ③: "The template form lists the chosen topic's declared
 * variables; an unlisted topic shows the generic ones").
 *
 * ## Which list
 *
 *  - The topic's sending feature declared its variables (the preference
 *    options door serves `variables` on the topic): those, each with what it
 *    is, as the door words it — in whatever language it answers.
 *  - It declared that it sends none (`variables: []`): said so.
 *  - Any other topic — one no feature registered, one whose sender declared
 *    nothing, the wildcard, a typed value the list does not hold: the generic
 *    variables, the ones the server's renderer puts in every render's context
 *    whatever the topic (service-messaging `template-renderer.ts`, and the
 *    `subject` / `body` help of `sys_notification_template`).
 *
 * Under a topic's own list, one line names `{{ topic }}`: it is the one hole
 * every sender fills, whatever renders the text (`renderNotification` for a
 * notification, plugin-auth `interpolatePhoneSms` for the auth SMS topics).
 * `{{ title }}` and `{{ body }}` are a notification's own title and text, which
 * a topic sent outside a notification does not carry (the auth SMS topics), so
 * the line does not promise them: a topic that sends them lists them in its
 * own variables, as the notification senders do.
 *
 * Under every list, one more line names `{{ sender_avatar }}`, the picture of
 * the person who acted (maintainer ruling 7473784420, Q4 A′). It is not a
 * payload member, so no topic's own list carries it; the platform builds it
 * (service-messaging `platform-inline-image-holes.ts`), and only the email
 * channel fills it, on an html face, when a person acted, their picture
 * qualifies and the recipient may see it — empty everywhere else. Nothing on
 * this widget names the template's channel, so the line is drawn under every
 * topic and its text says where it is filled.
 *
 * ## Which form
 *
 * The picker is shared with the notification preference's `topic`, where a
 * template variable means nothing. The record form stamps the object it edits
 * on the field (`withFormObject`), and the list is drawn only where that object
 * is {@link NOTIFICATION_TEMPLATE_OBJECT}.
 */

import React from 'react';
import type { PreferenceOptionItem, PreferenceTopicVariable } from './preferenceOptions.js';
import { useFieldTranslation } from './useFieldTranslation.js';

/** The object whose record form lists its topic's variables. */
export const NOTIFICATION_TEMPLATE_OBJECT = 'sys_notification_template';

/** The holes every render's context fills whatever the topic, and their help keys. */
const GENERIC_VARIABLES: ReadonlyArray<{ hole: string; key: string }> = [
  { hole: 'title', key: 'fields.notificationTopicVariables.genericTitle' },
  { hole: 'body', key: 'fields.notificationTopicVariables.genericBody' },
  { hole: 'topic', key: 'fields.notificationTopicVariables.genericTopic' },
  { hole: 'payload.<key>', key: 'fields.notificationTopicVariables.genericPayload' },
];

/**
 * The holes every sender fills whatever the topic declares. Not `title` /
 * `body`: a topic rendered outside a notification has neither, and one that
 * sends them declares them.
 */
const ALWAYS_FILLED: readonly string[] = ['topic'];

/** The platform-built picture of the person who acted, filled by an html email only. */
const SENDER_AVATAR_HOLE = 'sender_avatar';

/** How a hole is written in a template. */
function holeText(name: string): string {
  return `{{ ${name} }}`;
}

function VariableList({ rows }: { rows: ReadonlyArray<{ name: string; description: string }> }) {
  return (
    <dl className="space-y-1" data-testid="notification-topic-variables-list">
      {rows.map((row) => (
        <div key={row.name} className="flex flex-wrap items-baseline gap-x-2">
          <dt className="font-mono text-xs">{holeText(row.name)}</dt>
          {row.description ? <dd className="text-xs text-muted-foreground">{row.description}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/** The holes every render fills, named under a topic's own list. */
function AlwaysToo({ text }: { text: string }) {
  return (
    <p className="text-xs text-muted-foreground" data-testid="notification-topic-variables-always">
      {text}{' '}
      {ALWAYS_FILLED.map((hole, i) => (
        <React.Fragment key={hole}>
          {i > 0 ? ' ' : null}
          <code className="font-mono">{holeText(hole)}</code>
        </React.Fragment>
      ))}
    </p>
  );
}

/** The sender's picture: named under every list, with where it is filled. */
function SenderAvatar({ text }: { text: string }) {
  return (
    <p className="text-xs text-muted-foreground" data-testid="notification-topic-variables-sender-avatar">
      <code className="font-mono">{holeText(SENDER_AVATAR_HOLE)}</code> {text}
    </p>
  );
}

/**
 * The list for the chosen `topic`: `entry` is the listed option the value
 * names, or `undefined` when the list does not hold it.
 */
export function NotificationTopicVariables({ topic, entry }: { topic: string; entry: PreferenceOptionItem | undefined }) {
  const { t } = useFieldTranslation();
  if (topic === '') return null;
  const declared: PreferenceTopicVariable[] | undefined = entry && !entry.wildcard ? entry.variables : undefined;
  const kind = declared === undefined ? 'generic' : declared.length === 0 ? 'none' : 'declared';

  return (
    <div
      data-testid="notification-topic-variables"
      data-variables={kind}
      className="mt-1.5 space-y-1 rounded-md border bg-muted/30 px-2 py-1.5"
    >
      {kind === 'declared' ? (
        <>
          <p className="text-xs font-medium">{t('fields.notificationTopicVariables.declared')}</p>
          <VariableList rows={declared!} />
          <AlwaysToo text={t('fields.notificationTopicVariables.alwaysToo')} />
        </>
      ) : kind === 'none' ? (
        <>
          <p className="text-xs font-medium">{t('fields.notificationTopicVariables.none')}</p>
          <AlwaysToo text={t('fields.notificationTopicVariables.alwaysToo')} />
        </>
      ) : (
        <>
          <p className="text-xs font-medium">{t('fields.notificationTopicVariables.generic')}</p>
          <VariableList rows={GENERIC_VARIABLES.map((v) => ({ name: v.hole, description: t(v.key) }))} />
        </>
      )}
      <SenderAvatar
        text={t('fields.notificationTopicVariables.senderAvatar', {
          defaultValue:
            'In an HTML email, the picture of the person who acted. Empty anywhere else, when no one acted or their picture does not fit, and for a recipient who may not see it.',
        })}
      />
    </div>
  );
}
