// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An object's Action layout in the metadata form (objectstack#45769): the two
 * name lists, Buttons (`pinned`) and More menu (`more`), of each arm (`list`,
 * `record`, `selection`).
 *
 * An empty `pinned` is an arrangement, not the lack of one: every action of the
 * object goes to the More menu. The two boxes draw it exactly like an arm that
 * was never set, so the form must neither store it for a person who only took a
 * name back, nor hide it where it is stored.
 *
 * ⚠️ For these paths alone. An emptied list elsewhere may be meant (a report's
 * `exportOptions.formats: []` turns the download off), so it stays as written.
 */

import * as React from 'react';
import { Button } from '@object-ui/components';
import { t } from './i18n.js';
import type { SchemaFormIssue } from './SchemaForm.js';

const LAYOUT_PATH = /(?:^|\.)actionLayout$/;
const ARM_PATH = /(?:^|\.)actionLayout\.(?:list|record|selection)$/;

const isEmptyList = (v: unknown): boolean => Array.isArray(v) && v.length === 0;
const holdsNames = (v: unknown): boolean => Array.isArray(v) && v.length > 0;

/** Whether `path` is one arm of an object's `actionLayout`. */
export function isActionLayoutArm(path: string | undefined): boolean {
  return ARM_PATH.test(path ?? '');
}

/**
 * What an edit under `path` leaves of the composite: an arm whose lists are all
 * empty is unset, and so is a layout whose last arm went. Every other composite
 * is `next` itself. An arm that keeps names under `more` keeps its empty
 * `pinned`, which the schema requires; {@link ActionLayoutArmNotice} says what
 * that does.
 */
export function actionLayoutAtRest(
  path: string | undefined,
  next: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!next) return next;
  if (isActionLayoutArm(path) && Object.values(next).every(isEmptyList)) return undefined;
  if (LAYOUT_PATH.test(path ?? '') && Object.keys(next).length === 0) return undefined;
  return next;
}

/** An arm's issues, the one about names under More alone put in the form's words. */
export function actionLayoutArmIssues(
  issues: SchemaFormIssue[] | undefined,
  arm: Record<string, unknown>,
  locale: string,
): SchemaFormIssue[] | undefined {
  if (arm.pinned !== undefined || !holdsNames(arm.more)) return issues;
  return issues?.map((issue) =>
    issue.path === 'pinned' ? { path: issue.path, message: t('engine.form.actionLayoutMoreAlone', locale) } : issue,
  );
}

/** Says that a stored arm names no button, and offers the way back to unset. */
export function ActionLayoutArmNotice({
  arm,
  locale,
  readOnly,
  onReset,
}: {
  arm: Record<string, unknown>;
  locale: string;
  readOnly?: boolean;
  onReset: () => void;
}) {
  if (!isEmptyList(arm.pinned)) return null;
  return (
    <div
      role="note"
      data-testid="action-layout-no-buttons"
      className="flex flex-wrap items-center gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5"
    >
      <p className="min-w-0 flex-1 basis-48 text-xs leading-snug text-amber-700 dark:text-amber-400">
        {t('engine.form.actionLayoutNoButtons', locale)}
      </p>
      {!readOnly && (
        <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={onReset}>
          {t('engine.form.actionLayoutReset', locale)}
        </Button>
      )}
    </div>
  );
}
