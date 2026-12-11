// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24978] An approval notification's text, as the messaging service takes it:
 * the literal English every emit has always carried, and BESIDE it the catalog
 * keys the service renders per recipient, at delivery, in that recipient's
 * language (`EmitInput.keyedText`).
 *
 * ## What was wrong
 *
 * Each notification sentence was built here, at emit, as an English literal,
 * and no catalog held it — so a zh-CN, ja-JP or es-ES approver read English.
 * A notification reaches several recipients and the emit holds none of them,
 * so the language cannot be picked here: the render belongs where one
 * recipient exists, which is delivery, and the messaging service owns that
 * (the `i18n` service's catalog, `sys_user.locale` then the deployment default
 * per recipient, #13881). This module hands it the keys.
 *
 * ## One source for the English
 *
 * The literal `title` / `body` are the `en` catalog entries
 * (`./translations/messages.ts`) interpolated here, ⛔ never a second spelling
 * of the sentence: the English a recipient reads is one string whether the
 * catalog rendered it or the literal fallback carried it, and it is the
 * sentence each notification carried before it was keyed.
 *
 * ## The record a notification names
 *
 * `object` and `record` ({@link subjectParams}): the object's label and the
 * record's name. [#26181 ruling A′] The name is the record's display title as
 * the one recipient the text is built for may read it, else the record id
 * (`ApprovalNotifier.notify` resolves it per recipient); the #23556 / #23594
 * ruling B form, label and id for every reader, stands only on the
 * reader-less action-link pages. [#35384] The label rides as the messaging
 * service's typed object-label param, `{ object: <object API name>, fallback }`,
 * which it resolves per recipient as `GET /meta/object/:name` serves the
 * object (`translateObject` with the metadata route's resolve options and the
 * packaged base), the way the reader-language labels (`reader-locale-labels.ts`)
 * name an object; so a recipient in the deployment's `sourceLocale` reads the
 * authored label, a renamed packaged object its rename, and the schema label
 * (the API name when there is none) stands when nothing resolves.
 */

import { enMessages, type ApprovalMessageId } from './translations/messages.js';

/**
 * One `{{hole}}` value: the text itself, a catalog key with the text it falls
 * back to, or [#35384] an object's label by the object's name with the text it
 * falls back to (the messaging service's `NotificationObjectLabelParam`).
 */
export type ApprovalTextParam = ApprovalScalarParam | ApprovalListParam;

/** [#36853] A value that fills one hole by itself (the messaging service's `NotificationScalarParam`). */
export type ApprovalScalarParam =
  | string
  | { readonly key: string; readonly fallback: string }
  | ApprovalObjectLabelParam;

/**
 * [#36853] The structural mirror of the messaging service's
 * `NotificationListParam`: a list of catalog sentences, each with its own
 * params, rendered per recipient and joined by the `separator` entry.
 */
export interface ApprovalListParam {
  readonly list: readonly {
    readonly key: string;
    readonly params?: Readonly<Record<string, ApprovalScalarParam>>;
    readonly fallback: string;
  }[];
  readonly separator: { readonly key: string; readonly fallback: string };
}

/**
 * [#36853] The mirror of the messaging service's
 * `NOTIFICATION_LIST_PARAM_MAX_ITEMS`: the most items an emit takes in one
 * list param. A longer list is refused there (and `notify` only logs it), so a
 * producer with more items must not send them as a list.
 */
export const APPROVAL_LIST_PARAM_MAX_ITEMS = 100;

/** [#35384] The structural mirror of the messaging service's `NotificationObjectLabelParam`. */
export interface ApprovalObjectLabelParam {
  /** The object's API name, never its label. */
  readonly object: string;
  readonly fallback: string;
}

/**
 * The keyed half — the structural mirror of the messaging service's
 * `NotificationTextKeys` (`EmitInput.keyedText`). Declared here rather than
 * imported because this plugin takes no dependency on the messaging package;
 * it resolves whatever is registered as `messaging` (`ApprovalMessagingSurface`).
 */
export interface ApprovalKeyedText {
  readonly titleKey: string;
  readonly bodyKey?: string;
  readonly params?: Readonly<Record<string, ApprovalTextParam>>;
}

/** An approval notification's text: the literal fallback and its keys. */
export interface ApprovalNotificationText {
  /** The literal headline and body — the `en` entries, interpolated. */
  readonly title: string;
  readonly body: string;
  readonly keyedText: ApprovalKeyedText;
}

/**
 * The record an approval notification names: `{{object}} {{record}}`. A type,
 * not an interface, so it spreads into a sentence's params as it stands.
 */
export type ApprovalSubjectParams = {
  readonly object: ApprovalObjectLabelParam;
  readonly record: string;
};

/** The `II18nService` key of an approval sentence, `messages.<id>`. */
export function approvalMessageKey(id: ApprovalMessageId): string {
  return `messages.${id}`;
}

/**
 * The record of `objectName` a notification names: the object's label — the
 * typed object-label param naming `objectName`, falling back to `objectLabel`
 * (the schema label), else the API name — and `record`, the name its recipient reads for
 * it (its title as they may read it, else its id).
 */
export function subjectParams(
  objectName: string,
  objectLabel: string | undefined,
  record: string,
): ApprovalSubjectParams {
  return {
    object: { object: objectName, fallback: objectLabel ?? objectName },
    record,
  };
}

const HOLE = /\{\{(\w+)\}\}/g;

/**
 * `{{name}}` interpolation with the convention both `II18nService.t()`
 * implementations use — one pass, a value is never re-scanned, a hole with no
 * value stays as written — over each param's literal text. Also the `en`
 * rendering of the administrators' routing note (`admin-rescue-note.ts`).
 */
export function interpolate(template: string, params: Readonly<Record<string, ApprovalTextParam>>): string {
  return template.replace(HOLE, (hole, name: string) => {
    const param = params[name];
    if (param === undefined) return hole;
    if (typeof param === 'string') return param;
    // [#36853] A list's literal is its items' fallbacks, joined by the separator's.
    if ('list' in param) return param.list.map((item) => item.fallback).join(param.separator.fallback);
    return param.fallback;
  });
}

/**
 * An approval notification's text from its catalog ids.
 *
 * `body` names the body's sentence; `literalBody` is for the notices whose
 * body is a person's own words (a comment, a request for information) — that
 * text is delivered as written, and only the headline is keyed.
 */
export function approvalNotificationText(spec: {
  readonly title: ApprovalMessageId;
  readonly body: ApprovalMessageId;
  readonly params?: Readonly<Record<string, ApprovalTextParam>>;
} | {
  readonly title: ApprovalMessageId;
  readonly literalBody: string;
}): ApprovalNotificationText {
  if ('literalBody' in spec) {
    return {
      title: enMessages[spec.title],
      body: spec.literalBody,
      keyedText: { titleKey: approvalMessageKey(spec.title) },
    };
  }
  const params = spec.params ?? {};
  return {
    title: interpolate(enMessages[spec.title], params),
    body: interpolate(enMessages[spec.body], params),
    keyedText: {
      titleKey: approvalMessageKey(spec.title),
      bodyKey: approvalMessageKey(spec.body),
      ...(spec.params ? { params: spec.params } : {}),
    },
  };
}
