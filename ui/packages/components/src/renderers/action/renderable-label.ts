/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The one label guard every action renderer in this directory reads its label
 * through: `action:button`, `action:menu`, `action:group`, `action:icon`, and
 * the static-params warning. One module, so the four renderers cannot drift
 * into four answers to the same off-contract value.
 */

import { useCallback } from 'react';
import { pickLocalized, useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { useActionTextLocalizer } from '@object-ui/react';

/** Components already warned about a non-string label, so each warns once. */
const warnedNonStringLabel = new Set<string>();

/**
 * The label a renderer may print. `action:button` and `action:icon` declare
 * `label` as `z.string()`, and a string is returned as it came. `action:menu`
 * and `action:group` take an `I18nLabel` and collapse it to the reader's
 * language BEFORE this guard (`withLocalizedTriggerLabel`,
 * `useMemberTextLocalizer`), so an authored locale map does not reach it from
 * them. Anything else is returned as `undefined`: an inline locale map on a
 * button, say, from metadata that never passed `validateComponentProps`. The
 * renderer then renders no text instead of throwing "Objects are not valid as a
 * React child" or printing `[object Object]`. The value is never translated
 * here: a value the contract refuses is not given a meaning.
 * A development build warns once per component.
 *
 * `componentType` names the renderer in the warning; it defaults to
 * `action:button`, the renderer this guard was written for.
 */
export function renderableLabel(
  label: unknown,
  componentKey: string,
  componentType = 'action:button',
): string | undefined {
  if (label == null || typeof label === 'string') return label ?? undefined;
  const memo = `${componentType}:${componentKey}`;
  if (process.env.NODE_ENV !== 'production' && !warnedNonStringLabel.has(memo)) {
    warnedNonStringLabel.add(memo);
    console.warn(
      `[object-ui] ${componentType} "${componentKey}" has a non-string label (${Array.isArray(label) ? 'array' : typeof label}); ` +
        'the label was not rendered. The label must be a string, localized through the translation bundle entry ' +
        'pages.PAGE.components.COMPONENT_ID.label; an action:menu or action:group on a page also takes an inline locale map.',
    );
  }
  return undefined;
}

/**
 * `subject` with its label passed through `renderableLabel`: the SAME object
 * when the label is a string or absent, otherwise a copy whose `label` is
 * `undefined`. For a renderer that hands the whole action on (to a leaf, to the
 * runner, to `useAutoTriggerOnce`), so every downstream read sees the guarded
 * label and none has to repeat the guard.
 */
export function withRenderableLabel<T extends { label?: unknown }>(
  subject: T,
  componentKey: string,
  componentType: string,
): T {
  const label = renderableLabel(subject.label, componentKey, componentType);
  return label === subject.label ? subject : { ...subject, label };
}

/**
 * `subject` with an inline locale-map `label` collapsed to `language` through
 * `pickLocalized` — the trigger label of an `action:menu` / `action:group`,
 * which the spec types `I18nLabel` (objectstack#41390). The SAME object when
 * the label is a string or absent; an empty collapse leaves no label, so the
 * container keeps its default trigger text.
 */
export function withLocalizedTriggerLabel<T extends { label?: unknown }>(
  subject: T,
  language: string,
): T & { label?: string } {
  const { label } = subject;
  if (label == null || typeof label === 'string') return subject as T & { label?: string };
  if (typeof label !== 'object' || Array.isArray(label)) {
    // Not a locale map: left for `renderableLabel`, which renders no text for it.
    return subject as T & { label?: string };
  }
  return { ...subject, label: pickLocalized(label, language) || undefined };
}

/**
 * The localizer an `action:menu` / `action:group` runs each of its members
 * through (objectstack#41390): `useActionTextLocalizer`, as `element:button`
 * runs its inline action, except that a member with no `label` keeps none
 * unless the translation bundle has one for it. That hook stands the action's
 * `name` in for a missing label, which here would print the internal name on an
 * icon-only inline button and, through the runner, on the confirm dialog and
 * the success toast. A menu item draws its own `label || name` fallback.
 *
 * A page carries no host object, so a member is keyed on its declared
 * `objectName`, else read at `globalActions.NAME`.
 */
export function useMemberTextLocalizer(): <
  T extends { label?: unknown; name?: string; objectName?: string },
>(member: T) => T {
  const localize = useActionTextLocalizer();
  const { actionLabel } = useObjectLabel();
  const { language } = useObjectTranslation();
  return useCallback(
    (member) => {
      const localized = localize(undefined, member);
      if (pickLocalized(member.label, language)) return localized;
      const bundled = member.name ? actionLabel(member.objectName || undefined, member.name, '') : '';
      return { ...localized, label: bundled || undefined };
    },
    [localize, actionLabel, language],
  );
}
