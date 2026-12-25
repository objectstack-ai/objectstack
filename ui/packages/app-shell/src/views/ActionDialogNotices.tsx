/**
 * The notices an action declares (`@objectstack/spec` `ActionSchema.notices`),
 * drawn in the dialog the action opens before it runs — its confirm dialog
 * or its param dialog — between the title and the description, each while its
 * `visible` condition holds.
 *
 * The vocabulary is `record:alert`'s: `severity` picks the tone and the icon
 * (the notification surfaces' one severity table), `title` and `body` are
 * plain text, and `visible` is judged against the record the dispatch runs
 * against plus the host predicate scope (`features`, the signed-in user) —
 * the scope the action's own `visible` reads. A notice is display only: it
 * gates nothing, and Confirm runs the action whether or not one is drawn.
 *
 * ## Fail-closed, and loud
 *
 * A notice whose condition cannot be evaluated (unparseable source, an unbound
 * identifier, a key the scope does not carry) is NOT drawn, and the fault is
 * reported once with the action and notice named. A notice says something
 * about this deployment or this record; drawn on a condition nobody could
 * judge, it can state the opposite of the truth, while a notice left out is
 * the dialog as it was before the key existed. Silent is not an option either
 * way (the standing rule `filterVisibleParams` cites).
 */

import { cn, notificationSeverityStyle } from '@object-ui/components';
import type { ActionDialogNotice, ActionDialogNotices } from '@object-ui/core';
import { evalRowPredicate, hasDeclaredPredicate } from '@object-ui/core';
import { pickLocalized, useObjectTranslation } from '@object-ui/i18n';
import { localizeActionNotices, usePredicateScope } from '@object-ui/react';

/**
 * The runner's notices with each `title` / `body` resolved for the param
 * dialog, in declared order: `resolve` is the bundle lookup at the notice's
 * name (`useObjectLabel().actionNoticeText`, bound to the action's key object
 * and name by the caller), then the authored `I18nLabel` collapsed to
 * `language`. Shared by the console's two param-collection handlers
 * (`useConsoleActionRuntime`, `RecordDetailView`), so they cannot drift.
 * `undefined` when there is nothing to draw.
 */
export function localizeDialogNotices(
  notices: ActionDialogNotices | undefined,
  resolve: (notice: string, attr: 'title' | 'body', fallback: string | undefined) => string | undefined,
  language: string,
): ActionDialogNotices | undefined {
  if (!notices || notices.notices.length === 0) return undefined;
  const byName = localizeActionNotices(
    Object.fromEntries(notices.notices.map((notice) => [notice.name, notice])),
    resolve,
    language,
  );
  return {
    ...notices,
    notices: notices.notices.map((notice) => ({ ...(byName[notice.name] as ActionDialogNotice), name: notice.name })),
  };
}

/**
 * The notices to draw, in declared order: those whose `visible` holds against
 * the dispatch's record and the host predicate `scope`. Pure and exported so
 * the judgement is unit-testable without a dialog.
 *
 * No declared condition draws the notice; a boolean is its own verdict; any
 * other value is evaluated, fail-closed and reported (see the module header).
 * With no record the scope is the host scope alone (`rowless`), as for the
 * param dialog's own `visible` gates.
 */
export function visibleDialogNotices(
  notices: ActionDialogNotices | undefined,
  scope: Record<string, unknown>,
  actionLabel?: string,
): ActionDialogNotice[] {
  if (!notices) return [];
  const record = notices.record;
  return notices.notices.filter((notice) => {
    const raw: unknown = notice.visible;
    if (!hasDeclaredPredicate(raw)) return true;
    if (typeof raw === 'boolean') return raw;
    return evalRowPredicate(raw as never, record ?? null, {
      fallback: false,
      scope,
      rowless: record === undefined,
      warnOnError: true,
      label: actionLabel
        ? `notice "${notice.name}" of action "${actionLabel}"`
        : `notice "${notice.name}"`,
    });
  });
}

export interface ActionDialogNoticeListProps {
  /** The action's notices and the dispatch's record, as the runner hands them. */
  notices?: ActionDialogNotices;
  /** The action's label, so a condition fault names the action. */
  actionLabel?: string;
  className?: string;
}

/** The drawn notices, or nothing when none holds. */
export function ActionDialogNoticeList({ notices, actionLabel, className }: ActionDialogNoticeListProps) {
  const scope = usePredicateScope();
  const { language } = useObjectTranslation();
  const shown = visibleDialogNotices(notices, scope, actionLabel);
  if (shown.length === 0) return null;
  return (
    <div className={cn('grid gap-2', className)} data-testid="action-dialog-notices">
      {shown.map((notice) => {
        const title = pickLocalized(notice.title, language);
        const body = pickLocalized(notice.body, language);
        const severity = notice.severity ?? 'info';
        const { Icon, tone, iconTone } = notificationSeverityStyle(severity);
        return (
          <div
            key={notice.name}
            role="status"
            data-notice={notice.name}
            data-severity={severity}
            className={cn('flex items-start gap-3 rounded-md border px-3 py-2 text-start text-sm', tone)}
          >
            <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', iconTone)} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              {title ? <div className="font-medium">{title}</div> : null}
              {body ? <div className={cn('whitespace-pre-line', title && 'opacity-90')}>{body}</div> : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
