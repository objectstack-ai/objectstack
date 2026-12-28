// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A settings address that names no settings page.
 *
 * `GET /api/settings/:namespace` answers `404 UNKNOWN_NAMESPACE` for a
 * namespace no manifest registers (`settings-routes.ts` in service-settings).
 * Its message is the server's English diagnostic for a developer, so the page
 * says in the reader's language that the address names no settings page,
 * instead of printing that sentence.
 *
 * ⛔ The refusal is read by its status and code, never by its message: any
 * other failure keeps the generic error card and the server's own sentence.
 */

import { ArrowLeft, SearchX } from 'lucide-react';
import { Button, Card, CardContent } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';

/** The code the settings read door answers for an unregistered namespace. */
const UNKNOWN_NAMESPACE = 'UNKNOWN_NAMESPACE';

/**
 * Whether a failed settings read was refused because the address names no
 * settings page. `status` is the HTTP status, `body` the raw error body
 * (`{ success: false, error: { code, message } }`).
 */
export function isUnknownSettingsPageRefusal(status: number | undefined, body: unknown): boolean {
  if (status !== 404 || !body || typeof body !== 'object') return false;
  const error = (body as { error?: unknown }).error;
  if (!error || typeof error !== 'object') return false;
  return (error as { code?: unknown }).code === UNKNOWN_NAMESPACE;
}

/** The card a settings address that names no page shows, with a way back. */
export function SettingsPageNotFound({ namespace, onBack }: { namespace: string; onBack: () => void }) {
  const { t } = useObjectTranslation();
  return (
    <div className="p-6 max-w-3xl">
      <Button variant="ghost" size="sm" onClick={onBack}>
        <ArrowLeft className="h-4 w-4 me-1" /> {t('console.settingsView.back')}
      </Button>
      <Card className="mt-3" data-testid="settings-page-not-found">
        <CardContent className="py-8 text-center text-sm">
          <SearchX className="h-6 w-6 mx-auto mb-2 text-muted-foreground" aria-hidden="true" />
          <p className="font-medium">{t('console.settingsView.notFoundTitle')}</p>
          <p className="mt-1 text-muted-foreground">{t('console.settingsView.notFoundBody', { namespace })}</p>
        </CardContent>
      </Card>
    </div>
  );
}
