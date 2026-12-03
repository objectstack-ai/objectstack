// Copyright (c) 2026 ObjectStack contributors. Apache-2.0 license.
//
// objectstack#39182 — `notices` on the action contract: notices the dialog an
// action opens before it runs draws above its description, each while its
// condition holds (ruling A on #39045, comment 7359751238).
//
// These pins hold the spec half: the parse on both host dialogs, the ruled
// refusals (an unknown severity, a non-string label, a blank, a notice with
// nothing to say, a host that opens no dialog), the reuse of `record:alert`'s
// severity set — ONE schema object, not a copy — and the translation slot
// with its `translateAction` overlay. The dangling-translation and condition
// legs are pinned in `packages/lint`.

import { describe, it, expect } from 'vitest';
import { ActionSchema } from './action.zod';
import { RecordAlertProps } from './component.zod';
import { AlertSeveritySchema } from './alert-severity';
import { ObjectTranslationDataSchema, TranslationDataSchema, type TranslationBundle } from '../system/translation.zod';
import { translateAction, type ActionLike } from '../system/i18n-resolver';

/** The invite action the ruling is about: a param dialog host. */
const paramHost = {
  name: 'invite_user',
  label: 'Invite User',
  objectName: 'sys_member',
  type: 'api',
  target: '/api/v1/auth/organization/invite-member',
  params: [{ name: 'email', label: 'Email', type: 'email', required: true }],
};

/** A param-less action that asks first: the confirm dialog's host. */
const confirmHost = {
  name: 'resend_invitation',
  label: 'Resend',
  objectName: 'sys_invitation',
  type: 'api',
  target: '/api/v1/auth/organization/resend-invitation',
  confirmText: 'Send this invitation again?',
} as const;

/** An action that opens neither dialog: it runs on click. */
const { confirmText: _confirmText, ...noDialog } = confirmHost;

const mailNotice = {
  severity: 'warning',
  title: 'No email will be sent',
  body: 'This deployment does not deliver mail.',
  visible: 'features.emailDelivery != true',
} as const;

const issues = (input: unknown) => {
  const result = ActionSchema.safeParse(input);
  expect(result.success).toBe(false);
  return result.success ? [] : result.error.issues;
};

/** Walk zod wrappers (`lazy`, `pipe`, `optional`, refinements) to a node. */
function peel(schema: unknown, stop: (node: any) => boolean): any {
  let node: any = schema;
  for (let i = 0; i < 12; i++) {
    if (stop(node)) return node;
    const def = node?._def ?? node?.def;
    const next = def?.getter?.() ?? def?.in ?? def?.innerType ?? def?.schema;
    if (!next || next === node) break;
    node = next;
  }
  throw new Error('peel: did not reach the node');
}
const shapeOf = (schema: unknown) =>
  peel(schema, (n) => n?.shape && Object.keys(n.shape).length > 0).shape as Record<string, unknown>;
const enumOf = (schema: unknown) => peel(schema, (n) => (n?._def ?? n?.def)?.type === 'enum');
const recordValueOf = (schema: unknown) =>
  (peel(schema, (n) => (n?._def ?? n?.def)?.type === 'record')._def ?? {}).valueType;

describe('ActionSchema.notices — the parse', () => {
  it('accepts the ruled shape on the param dialog\'s host', () => {
    const result = ActionSchema.safeParse({ ...paramHost, notices: { mail_not_delivered: mailNotice } });

    expect(result.success).toBe(true);
    // The copy and severity verbatim; the condition normalized to the
    // `{ dialect, source }` envelope, exactly as the action's own `visible` is.
    expect(result.success && result.data.notices).toEqual({
      mail_not_delivered: { ...mailNotice, visible: { dialect: 'cel', source: mailNotice.visible } },
    });
    expect(result.success && result.data.visible).toBeUndefined();
  });

  it('normalizes the condition the way the action\'s own `visible` is normalized', () => {
    const parsed = ActionSchema.parse({ ...paramHost, visible: mailNotice.visible, notices: { mail_not_delivered: mailNotice } });
    expect(parsed.notices?.mail_not_delivered?.visible).toEqual(parsed.visible);
  });

  it('accepts it on the confirm dialog\'s host', () => {
    const result = ActionSchema.safeParse({ ...confirmHost, notices: { heads_up: { body: 'The old link stops working.' } } });

    expect(result.success).toBe(true);
  });

  it('accepts every severity of record:alert, inline locale maps, and every condition form', () => {
    const notices = {
      info_note: { severity: 'info', body: { en: 'Read this.', 'zh-CN': '请阅读。' } },
      warning_note: { severity: 'warning', title: 'Careful', visible: true },
      error_note: { severity: 'error', title: 'Blocked', visible: { dialect: 'cel', source: 'record.status == "locked"' } },
      success_note: { severity: 'success', title: { en: 'Ready' } },
    };
    const result = ActionSchema.safeParse({ ...paramHost, notices });

    expect(result.success).toBe(true);
    expect(result.success && Object.keys(result.data.notices ?? {})).toEqual(['info_note', 'warning_note', 'error_note', 'success_note']);
  });

  it('is optional', () => {
    const result = ActionSchema.safeParse(paramHost);
    expect(result.success && 'notices' in result.data).toBe(false);
  });
});

describe('ActionSchema.notices — the refusals', () => {
  it('refuses an unknown severity at parse', () => {
    const found = issues({ ...paramHost, notices: { notice_a: { severity: 'danger', body: 'x' } } });
    expect(found.some((i) => i.path.join('.') === 'notices.notice_a.severity')).toBe(true);
  });

  it('refuses a non-string label at parse', () => {
    for (const bad of [{ title: 42 }, { body: ['line'] }, { body: { en: 7 } }]) {
      const found = issues({ ...paramHost, notices: { notice_a: bad } });
      expect(found.some((i) => i.path[0] === 'notices' && i.path[1] === 'notice_a')).toBe(true);
    }
  });

  it('refuses a blank title or body', () => {
    const found = issues({ ...paramHost, notices: { notice_a: { title: '   ', body: 'x' } } });
    expect(found.some((i) => i.message.includes('blank notice `title`'))).toBe(true);
  });

  it('refuses a notice with neither title nor body', () => {
    const found = issues({ ...paramHost, notices: { notice_a: { severity: 'warning', visible: true } } });
    expect(found.some((i) => i.message.includes('neither `title` nor `body`'))).toBe(true);
  });

  it('refuses a notice name that is not snake_case', () => {
    const found = issues({ ...paramHost, notices: { MailNotice: mailNotice, n: mailNotice } });
    expect(found.some((i) => i.path[0] === 'notices')).toBe(true);
  });

  it('refuses the key on an action that opens no dialog', () => {
    const found = issues({ ...noDialog, notices: { notice_a: { body: 'x' } } });
    expect(found.some((i) => i.path.join('.') === 'notices')).toBe(true);
  });

  it('refuses an empty params list as a dialog host', () => {
    const found = issues({ ...noDialog, params: [], notices: { notice_a: { body: 'x' } } });
    expect(found.some((i) => i.path.join('.') === 'notices')).toBe(true);
  });

  it('refuses the banner keys it does not declare, each with its own sentence', () => {
    const guidance: Record<string, string> = {
      action: 'A notice carries no button in this version',
      icon: 'A notice draws the default icon of its `severity`',
      dismissible: 'there is nothing to dismiss',
      dismissKey: 'A notice is never dismissed, so it has no `dismissKey`',
    };
    for (const [key, sentence] of Object.entries(guidance)) {
      const found = issues({ ...paramHost, notices: { notice_a: { body: 'x', [key]: true } } });
      const unknown = found.find((i) => i.code === 'unrecognized_keys' && i.path.join('.') === 'notices.notice_a');
      expect(unknown?.message, key).toContain(`\`${key}\``);
      expect(unknown?.message, key).toContain(sentence);
    }
  });

  it('renames the near-misses on a notice and on the action', () => {
    const onNotice = issues({ ...paramHost, notices: { notice_a: { message: 'x' } } });
    expect(onNotice.some((i) => i.message.includes('`message` → `body`'))).toBe(true);

    const label = issues({ ...paramHost, notices: { notice_a: { label: 'x' } } });
    expect(label.some((i) => i.message.includes('`label` → `title`'))).toBe(true);

    const onAction = issues({ ...paramHost, warnings: { notice_a: { body: 'x' } } });
    expect(onAction.some((i) => i.message.includes('`warnings` → `notices`'))).toBe(true);
  });
});

describe('ActionSchema.notices — one severity set with record:alert', () => {
  it('mounts the very schema record:alert mounts, not a copy', () => {
    const bannerSeverity = enumOf(shapeOf(RecordAlertProps).severity);
    const notice = recordValueOf(shapeOf(ActionSchema).notices);
    const noticeSeverity = enumOf(shapeOf(notice).severity);

    expect(bannerSeverity).toBe(AlertSeveritySchema);
    expect(noticeSeverity).toBe(AlertSeveritySchema);
  });

  it('is the closed set record:alert has always taken', () => {
    expect(AlertSeveritySchema.options).toEqual(['info', 'warning', 'error', 'success']);
  });
});

describe('the translation slot and its overlay', () => {
  it('accepts the key at the object-scoped address', () => {
    const result = ObjectTranslationDataSchema.safeParse({
      _actions: { invite_user: { notices: { mail_not_delivered: { title: '不会发送邮件', body: '此部署不投递邮件。' } } } },
    });

    expect(result.success).toBe(true);
    expect(result.success && result.data._actions?.invite_user?.notices?.mail_not_delivered?.title).toBe('不会发送邮件');
  });

  it('accepts it at the globalActions address an object-less action reads', () => {
    const result = TranslationDataSchema.safeParse({
      globalActions: { invite: { notices: { mail_not_delivered: { body: '此部署不投递邮件。' } } } },
    });
    expect(result.success).toBe(true);
  });

  it('refuses a non-copy key inside a translated notice', () => {
    const result = ObjectTranslationDataSchema.safeParse({
      _actions: { invite_user: { notices: { mail_not_delivered: { severity: 'warning' } } } },
    });
    expect(result.success).toBe(false);
  });

  const bundle: TranslationBundle = {
    'zh-CN': {
      objects: {
        sys_member: {
          _actions: {
            invite_user: { notices: { mail_not_delivered: { title: '不会发送邮件' }, undeclared: { body: '不应出现' } } },
          },
        },
        sys_invitation: { _actions: { resend_invitation: { notices: { heads_up: { body: '旧链接将失效。' } } } } },
      },
      globalActions: { invite: { notices: { mail_not_delivered: { body: '此部署不投递邮件。' } } } },
    },
  };
  const inviteAction = { ...paramHost, notices: { mail_not_delivered: mailNotice } };

  it('translateAction overlays the translated leaf and keeps the rest of the notice', () => {
    const translated = translateAction<ActionLike>(inviteAction, bundle, { locale: 'zh-CN' });

    expect(translated.notices?.mail_not_delivered).toEqual({ ...mailNotice, title: '不会发送邮件' });
  });

  it('never adds a leaf the notice does not author', () => {
    const bodyOnly = { ...paramHost, notices: { mail_not_delivered: { body: 'Mail is off.' } } };
    const bundleWithTitle: TranslationBundle = {
      'zh-CN': { objects: { sys_member: { _actions: { invite_user: { notices: { mail_not_delivered: { title: '不应出现', body: '不发邮件。' } } } } } } },
    };
    expect(translateAction<ActionLike>(bodyOnly, bundleWithTitle, { locale: 'zh-CN' }).notices).toEqual({
      mail_not_delivered: { body: '不发邮件。' },
    });
  });

  it('never adds a notice the action does not declare', () => {
    const translated = translateAction<ActionLike>(inviteAction, bundle, { locale: 'zh-CN' });
    expect(Object.keys(translated.notices ?? {})).toEqual(['mail_not_delivered']);
  });

  it('reads an object-less action at globalActions', () => {
    const invite = { name: 'invite', label: 'Invite', params: [{ name: 'email' }], notices: { mail_not_delivered: mailNotice } };
    expect(translateAction<ActionLike>(invite, bundle, { locale: 'zh-CN' }).notices?.mail_not_delivered?.body).toBe('此部署不投递邮件。');
  });

  it('keeps the authored notices (same reference) when the locale has none', () => {
    expect(translateAction<ActionLike>(inviteAction, bundle, { locale: 'ja-JP' }).notices).toBe(inviteAction.notices);
  });

  it('overlays on the confirm dialog\'s host too', () => {
    const resend = { ...confirmHost, notices: { heads_up: { body: 'The old link stops working.' } } };
    expect(translateAction<ActionLike>(resend, bundle, { locale: 'zh-CN' }).notices?.heads_up?.body).toBe('旧链接将失效。');
  });
});
