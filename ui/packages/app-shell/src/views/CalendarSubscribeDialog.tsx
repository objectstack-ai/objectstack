// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 「Subscribe to calendar」 on a saved calendar view (objectstack#39920): the
 * view bar's button and the dialog it opens.
 *
 * The dialog makes the reader's private link for the view (or, when one
 * exists, offers to reset it), shows it once with a copy button, and opens it
 * in Apple Calendar, Google Calendar or Outlook. The link is the credential, so
 * the dialog says so beside it, in the shape of the one-time secret reveal
 * (`ActionResultDialog`'s text field).
 */

import { useMemo, useState } from 'react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Skeleton,
} from '@object-ui/components';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { useCalendarSubscriptionNamespace } from '@object-ui/i18n/namespaces/calendar-subscription';
import { CalendarPlus, TriangleAlert } from 'lucide-react';
import { CONFIGURED_SERVER_ORIGIN } from '../console/configuredServerOrigin.js';
import { ResultField } from './ActionResultDialog.js';
import {
  createCalendarFeed,
  googleCalendarUrlOf,
  outlookCalendarUrlOf,
  recordUrlBaseOf,
  resetCalendarFeed,
  webcalUrlOf,
  type CalendarFeedLink,
} from './calendarSubscription.js';

type Step =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'exists'; id: string | undefined }
  | { kind: 'shown'; link: CalendarFeedLink }
  | { kind: 'refused'; message: string };

export interface CalendarSubscribeButtonProps {
  /** The object the calendar view lists. */
  objectName: string;
  /** The saved view's id: a package view's name, or a personal view's row id. */
  viewId: string;
  /** The view's label, which names the calendar in the reader's app. */
  viewLabel: string;
}

/**
 * The view bar's button; it owns the dialog. Its label lives in the lazy
 * `calendarSubscription` namespace, so the button draws once that catalogue is
 * resident in the page's language, and not at all where it cannot load.
 */
export function CalendarSubscribeButton({ objectName, viewId, viewLabel }: CalendarSubscribeButtonProps) {
  const { t } = useObjectTranslation();
  const namespace = useCalendarSubscriptionNamespace();
  const [open, setOpen] = useState(false);
  if (namespace.status !== 'ready') return null;
  const label = t('calendarSubscription.button', { defaultValue: 'Subscribe to calendar' });
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 gap-1.5 px-2"
        onClick={() => setOpen(true)}
        aria-label={label}
        title={label}
        data-testid="calendar-subscribe-button"
      >
        <CalendarPlus className="h-4 w-4" />
        <span className="hidden @[56rem]/list:inline">{label}</span>
      </Button>
      {open ? (
        <CalendarSubscribeDialog
          objectName={objectName}
          viewId={viewId}
          viewLabel={viewLabel}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** The dialog: make (or reset) the link, then show it once. */
export function CalendarSubscribeDialog({
  objectName,
  viewId,
  viewLabel,
  onClose,
}: CalendarSubscribeButtonProps & { onClose: () => void }) {
  const { t } = useObjectTranslation();
  // The namespace frame: no `calendarSubscription.*` key is read before its
  // catalogue is resident in the page's language.
  const namespace = useCalendarSubscriptionNamespace();
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const authFetch = useMemo(
    () => createAuthenticatedFetch({ sameOriginOnly: true, trustedOrigin: CONFIGURED_SERVER_ORIGIN }),
    [],
  );
  const serverBase = String(import.meta.env?.VITE_SERVER_URL || '');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const refusedWith = (err: unknown) =>
    setStep({
      kind: 'refused',
      message: err instanceof Error && err.message
        ? err.message
        : String(err),
    });

  const create = async () => {
    setStep({ kind: 'working' });
    try {
      const answer = await createCalendarFeed(authFetch, {
        serverBase,
        origin,
        object: objectName,
        view: viewId,
        recordUrlBase: typeof window !== 'undefined' ? recordUrlBaseOf(window.location.href, objectName) : undefined,
      });
      setStep(answer.kind === 'created' ? { kind: 'shown', link: answer.link } : { kind: 'exists', id: answer.id });
    } catch (err) {
      refusedWith(err);
    }
  };

  const reset = async (id: string) => {
    setStep({ kind: 'working' });
    try {
      setStep({ kind: 'shown', link: await resetCalendarFeed(authFetch, { serverBase, origin, id }) });
    } catch (err) {
      refusedWith(err);
    }
  };

  const working = step.kind === 'working';
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !working) onClose(); }}>
      <DialogContent className="max-w-lg" data-testid="calendar-subscribe-dialog">
        <DialogHeader>
          <DialogTitle>{t('calendarSubscription.button', { defaultValue: 'Subscribe to calendar' })}</DialogTitle>
          {/* The view the link subscribes to, by its own label. */}
          <DialogDescription>{viewLabel}</DialogDescription>
        </DialogHeader>

        {namespace.status === 'loading' ? (
          <div className="space-y-3 py-2" data-testid="calendar-subscribe-namespace-loading" aria-busy="true">
            <Skeleton className="h-12 w-full" />
          </div>
        ) : namespace.status === 'failed' ? (
          <div className="flex justify-center py-4" data-testid="calendar-subscribe-namespace-failed">
            <Button type="button" variant="outline" size="sm" onClick={namespace.retry}>
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          </div>
        ) : (
        <div className="space-y-4 py-2">
          <div
            role="note"
            className="flex gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm text-warning-subtle-foreground"
            data-testid="calendar-subscribe-warning"
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {t('calendarSubscription.warning', {
                defaultValue:
                  'This link is the key: anyone who has it can read these events. Don’t forward it. The link is shown only now. If you lose it, reset it under Account → Calendar subscriptions.',
              })}
            </span>
          </div>

          {step.kind === 'shown' ? (
            <>
              <ResultField
                field={{ path: 'url', format: 'text' }}
                value={step.link.url}
              />
              {/* The three apps' own product names, the same in every language. */}
              <div className="flex flex-wrap gap-2" data-testid="calendar-subscribe-apps">
                <Button asChild variant="outline" size="sm">
                  <a href={webcalUrlOf(step.link.url)} data-testid="calendar-subscribe-apple">
                    Apple Calendar
                  </a>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <a href={googleCalendarUrlOf(step.link.url)} target="_blank" rel="noopener noreferrer" data-testid="calendar-subscribe-google">
                    Google Calendar
                  </a>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <a href={outlookCalendarUrlOf(step.link.url, viewLabel)} target="_blank" rel="noopener noreferrer" data-testid="calendar-subscribe-outlook">
                    Outlook
                  </a>
                </Button>
              </div>
            </>
          ) : null}

          {step.kind === 'exists' ? (
            <p className="text-sm" data-testid="calendar-subscribe-exists">
              {t('calendarSubscription.exists', {
                defaultValue: 'You already have a link for this view. Reset it to get a new link; the old link stops working at once.',
              })}
            </p>
          ) : null}

          {step.kind === 'refused' ? (
            <p role="alert" className="text-sm text-destructive" data-testid="calendar-subscribe-refused">
              {step.message}
            </p>
          ) : null}
        </div>
        )}

        <DialogFooter>
          {step.kind === 'shown' ? (
            <Button type="button" onClick={onClose}>
              {t('common.done', { defaultValue: 'Done' })}
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={onClose} disabled={working}>
                {t('common.cancel', { defaultValue: 'Cancel' })}
              </Button>
              {namespace.status !== 'ready' ? null : step.kind === 'exists' && step.id ? (
                <Button type="button" onClick={() => reset(step.id!)} data-testid="calendar-subscribe-reset">
                  {t('calendarSubscription.reset', { defaultValue: 'Reset link' })}
                </Button>
              ) : step.kind !== 'exists' ? (
                <Button type="button" onClick={create} disabled={working} data-testid="calendar-subscribe-create">
                  {t('calendarSubscription.create', { defaultValue: 'Get my link' })}
                </Button>
              ) : null}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
