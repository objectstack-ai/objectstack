// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { ConversionApplication, ConversionContext, MetadataConversion } from '../../types.js';
import { mapCollection } from '../../walk.js';
import { type Dict, isDict } from '../shared.js';

/**
 * [ADR-0159 D8, card ⑤b] The form tails of a translation bundle move from
 * `objects.OBJECT._views.KEY` to the `forms` family (protocol 19).
 *
 * The second conversion of the major's form move (`view-forms-to-form-items`
 * moves the forms themselves). `title` and `submitBehavior` are the two keys
 * only a form carries under `_views.KEY` — the extractor emits nothing else
 * for a form — so the move needs no other signal (D8): each one leaves for
 * `forms['OBJECT.KEY']`, the address the translator reads first today. `KEY`
 * is the bare key the translator writes (`viewTranslationKey` strips the
 * `OBJECT.` prefix); a key already written with the prefix keeps it.
 *
 * ⛔ `label` and `description` under `_views.KEY` are NOT moved: a list
 * carries them too, and the key alone cannot tell the two apart (D8). `os
 * migrate meta --from 18` lists such a key as an edit for the author where
 * `KEY` names a form the stack conversion moved.
 *
 * A tail `forms['OBJECT.KEY']` already holds with a DIFFERENT value is left
 * in place and reported through the TODO channel: the translator already read
 * the `forms` value, so the `_views` one was read by nothing, but which
 * wording stands is the author's call. An equal value is dropped. A
 * `submitBehavior` moves one key (`title`, `message`) at a time, so a partial
 * entry on either side merges. An emptied `_views.KEY` entry is removed, and
 * so is an emptied `_views` group: nothing else stood in it.
 *
 * Both authored shapes are walked, as `translation-component-submit-label-removed`
 * does: a bundle entry (locale → data map) and a bare item (groups at the top
 * level, the shape a stored `translation` row replays through). A move inside
 * one row: the seam that replays stored rows replays this entry too, and the
 * translator's answer for every form is the same before and after.
 *
 * **Retired from the load path from day one**, as the stack move is. Idempotent
 * by construction: a second run finds no form tail under `_views`.
 *
 * Its D3 entry is `translation-form-tails-move-to-forms`.
 */

const FORM_TAILS = ['title', 'submitBehavior'] as const;
const SUBMIT_KEYS = ['title', 'message'] as const;

/** `forms` key of `_views.KEY` under `objects.OBJECT`: the form's full name. */
function formNameOf(object: string, key: string): string {
  return key.startsWith(`${object}.`) ? key : `${object}.${key}`;
}

function moveTails(
  data: Dict,
  path: string,
  emit: (detail: ConversionApplication) => void,
  context?: ConversionContext,
): Dict {
  if (!isDict(data.objects)) return data;
  if (data.forms !== undefined && !isDict(data.forms)) return data;
  const forms: Dict = { ...((data.forms as Dict | undefined) ?? {}) };
  let formsChanged = false;
  let objectsChanged = false;
  const nextObjects: Dict = { ...data.objects };

  for (const [object, objectData] of Object.entries(data.objects)) {
    if (!isDict(objectData) || !isDict(objectData._views)) continue;
    const views: Dict = { ...objectData._views };
    let viewsChanged = false;
    for (const [key, entry] of Object.entries(objectData._views)) {
      if (!isDict(entry) || !FORM_TAILS.some((t) => entry[t] !== undefined)) continue;
      const name = formNameOf(object, key);
      const at = `${path}.objects.${object}._views.${key}`;
      const to = `${path}.forms['${name}']`;
      if (forms[name] !== undefined && !isDict(forms[name])) continue;
      const target: Dict = { ...((forms[name] as Dict | undefined) ?? {}) };
      const left: Dict = { ...entry };
      let moved = false;

      if (entry.title !== undefined) {
        if (target.title === undefined || target.title === entry.title) {
          if (target.title === undefined) target.title = entry.title;
          delete left.title;
          emit({ from: `${at}.title`, to: `${to}.title`, path: `${at}.title` });
          moved = true;
        } else {
          context?.reportTodo?.({
            path: `${at}.title`,
            from: JSON.stringify(entry.title),
            reason:
              `\`forms['${name}'].title\` already holds ${JSON.stringify(target.title)}, which the translator reads `
              + 'first. Left in place: keep one wording under `forms`, then delete this `_views` tail.',
          });
        }
      }

      if (entry.submitBehavior !== undefined) {
        const from = entry.submitBehavior;
        const into = target.submitBehavior;
        if (isDict(from) && (into === undefined || isDict(into))) {
          const merged: Dict = { ...((into as Dict | undefined) ?? {}) };
          const rest: Dict = { ...from };
          for (const k of Object.keys(from)) {
            if (!(SUBMIT_KEYS as readonly string[]).includes(k)) continue;
            if (merged[k] === undefined || merged[k] === from[k]) {
              merged[k] = from[k];
              delete rest[k];
            } else {
              context?.reportTodo?.({
                path: `${at}.submitBehavior.${k}`,
                from: JSON.stringify(from[k]),
                reason:
                  `\`forms['${name}'].submitBehavior.${k}\` already holds ${JSON.stringify(merged[k])}, which the `
                  + 'translator reads first. Left in place: keep one wording under `forms`, then delete this '
                  + '`_views` tail.',
              });
            }
          }
          if (Object.keys(rest).length < Object.keys(from).length) {
            target.submitBehavior = merged;
            if (Object.keys(rest).length === 0) delete left.submitBehavior;
            else left.submitBehavior = rest;
            emit({ from: `${at}.submitBehavior`, to: `${to}.submitBehavior`, path: `${at}.submitBehavior` });
            moved = true;
          }
        } else {
          context?.reportTodo?.({
            path: `${at}.submitBehavior`,
            from: JSON.stringify(from),
            reason:
              'A `submitBehavior` translation is an object of `title` and `message`. Left in place: rewrite it '
              + `as \`forms['${name}'].submitBehavior\` by hand.`,
          });
        }
      }

      if (!moved) continue;
      forms[name] = target;
      formsChanged = true;
      if (Object.keys(left).length === 0) delete views[key];
      else views[key] = left;
      viewsChanged = true;
    }
    if (!viewsChanged) continue;
    const nextObject: Dict = { ...objectData };
    if (Object.keys(views).length === 0) delete nextObject._views;
    else nextObject._views = views;
    nextObjects[object] = nextObject;
    objectsChanged = true;
  }

  if (!objectsChanged && !formsChanged) return data;
  return { ...data, objects: nextObjects, forms };
}

const translationViewFormTailsToForms: MetadataConversion = {
  id: 'translation-view-form-tails-to-forms',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '18.6.0',
  surface: 'translation.objects.<object>._views.<key>.title / .submitBehavior → translation.forms.<object>.<key>',
  summary:
    'a form\'s translation tails leave the view group (ADR-0159 D8): `objects.OBJECT._views.KEY.title` and '
    + '`.submitBehavior` move to `forms[\'OBJECT.KEY\'].title` and `.submitBehavior`, the address the translator '
    + 'reads first; `label` and `description` stay, because a list carries them too; a tail `forms` already '
    + 'holds with another value is left in place for the author',
  apply(stack, emit, context) {
    return mapCollection(stack, 'translations', (entry, path) => {
      // Bare data/item shape: the groups sit at the entry's top level.
      let next = moveTails(entry, path, emit, context);
      // Bundle shape: locale code → data, judged structurally (a dict whose
      // `objects` is a dict), as `translation-component-submit-label-removed`.
      for (const [locale, data] of Object.entries(next)) {
        if (!isDict(data) || !isDict(data.objects)) continue;
        const moved = moveTails(data, `${path}.${locale}`, emit, context);
        if (moved === data) continue;
        next = next === entry ? { ...entry } : next;
        next[locale] = moved;
      }
      return next;
    });
  },
  fixture: {
    before: {
      translations: [
        {
          // The bundle shape `stack.translations` declares.
          'zh-CN': {
            objects: {
              tvf_case: {
                _views: {
                  // Both form tails move; the label stays (a list carries one too).
                  intake: {
                    label: '受理',
                    title: '提交工单',
                    submitBehavior: { title: '谢谢', message: '我们已收到。' },
                  },
                  // A list's label is never touched.
                  all: { label: '全部工单' },
                  // Equal to the value `forms` holds: dropped, and the emptied entry with it.
                  web: { title: '网页表单' },
                },
              },
            },
            forms: {
              // The section copy already under `forms` rides through.
              'tvf_case.web': { title: '网页表单', sections: { main: { label: '主要' } } },
            },
          },
        },
        {
          // The bare item shape stored `translation` rows replay through.
          name: 'ja_jp',
          locale: 'ja-JP',
          objects: {
            tvf_case: {
              _views: {
                web: { title: 'ウェブフォーム' },
              },
            },
          },
        },
      ],
    },
    after: {
      translations: [
        {
          'zh-CN': {
            objects: {
              tvf_case: {
                _views: {
                  intake: { label: '受理' },
                  all: { label: '全部工单' },
                },
              },
            },
            forms: {
              'tvf_case.web': { title: '网页表单', sections: { main: { label: '主要' } } },
              'tvf_case.intake': { title: '提交工单', submitBehavior: { title: '谢谢', message: '我们已收到。' } },
            },
          },
        },
        {
          name: 'ja_jp',
          locale: 'ja-JP',
          objects: { tvf_case: {} },
          forms: { 'tvf_case.web': { title: 'ウェブフォーム' } },
        },
      ],
    },
    // `intake.title`, `intake.submitBehavior` and the two `web.title`s: one each.
    expectedNotices: 4,
  },
};

export { translationViewFormTailsToForms };
