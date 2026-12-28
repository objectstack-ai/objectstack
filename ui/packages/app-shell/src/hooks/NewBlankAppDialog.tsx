// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 「新建空白应用」 / "New blank app": the name-only dialog every door with that
 * label opens (the 「Add app」 entry, Home's chip and the `/ai` screen, through
 * `NewPackageDialogHost`). The person types a name and presses Create; the app
 * is created and opens. Nothing else is asked.
 *
 * Ruling record 7902262538 (option A): everyone offered the entry gets this
 * dialog, with no split on any permission. It replaces, for this entry only,
 * the "creates a package and opens it" sentence of ruling record 7153400210;
 * the full New Package form stays where developers find it today, Setup ·
 * Installed Apps and Studio's package doors.
 *
 * What Create calls is what the New Package form's create calls with its
 * defaults and 「同时创建应用」 ticked (`PackageFormDialog`), nothing new on the
 * server:
 *
 *   1. the package id is derived from the name exactly as that form's default
 *      is (`deriveCreatePackageId`: `com.<org>.<name>`, a Chinese name through
 *      its pinyin), and so is its namespace (`proposeNamespace`: the name's
 *      initials), version `0.1.0`, type `app`;
 *   2. the namespace gets a number when a package already holds it, or when
 *      no app name is free under it (`newAppStep().reserve`): the person was
 *      never shown it, so it never refuses the create. Nothing is written
 *      until an app name is reserved;
 *   3. `POST /api/v1/packages` creates the package (`apiJson`, the form's own
 *      reader of the refusal envelope);
 *   4. the package's app is written and published (`newAppStep().create`).
 *
 * The server still decides who may create: a refusal is shown in the dialog
 * in the reader's language. A sentence the producer marked for the end user
 * (`error.userMessage`) is shown as written; otherwise a `403` says the
 * account cannot build apps, a `409` says the name is taken, and anything
 * else is said with its reason.
 *
 * A package whose app is then refused stays created; the dialog hands it back
 * without an app, and the host opens the package instead
 * ({@link BlankAppCreated}).
 *
 * @module
 */

import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@object-ui/components';
import { errorCodeIs } from '@object-ui/types';
import {
  apiJson,
  deriveCreatePackageId,
  notifyPackagesChanged,
  type ManifestRecord,
} from '../views/metadata-admin/PackageFormDialog.js';
import { useMetadataLocale } from '../views/metadata-admin/i18n.js';
import { useMetadataClient } from '../views/metadata-admin/useMetadata.js';
import { romanizerPending, useHanRomanizer } from '../views/metadata-admin/romanizeHan.js';
import { freeNamespace, proposeNamespace, readTakenNamespaces } from '../views/metadata-admin/newAppNamespace.js';
import { newAppStep, type NewAppStep } from '../views/studio-design/newAppDoor.js';
import { withExpectedAdvisory } from '../providers/saveAdvisoryToast.js';

/** The version a new package starts at, the New Package form's default. */
const NEW_PACKAGE_VERSION = '0.1.0';

/**
 * The one finding the app's first publish causes (`APP_NAVIGATION_EMPTY`):
 * a new package has no object yet, so its app starts with no entry. Not
 * toasted, as the New Package form does not toast it.
 */
const NEW_APP_SEED_FINDING = 'app-navigation-empty';

/** What a create hands back: the package, and its app unless that was refused. */
export interface BlankAppCreated {
  packageId: string;
  /** The app's name, or `null` when the package was created and its app refused. */
  app: string | null;
}

/** The identifiers a name derives, or `null` when it derives none. */
function deriveBlankAppIdentifiers(
  name: string,
  orgSlug: string | null | undefined,
): { packageId: string; namespace: string } | null {
  const packageId = deriveCreatePackageId(name, orgSlug);
  if (!packageId) return null;
  const namespace = proposeNamespace(name, packageId);
  return namespace ? { packageId, namespace } : null;
}

/** How many namespaces are tried for one with a free app name, before the dialog says the name is taken. */
const NAMESPACE_TRIES = 20;

/** The first of `proposed`, `proposed2`, … that no package holds and an app name is free under. */
async function reserveNamespace(
  step: NewAppStep,
  proposed: string,
): Promise<{ namespace: string; appName: string } | null> {
  const taken = new Set(await readTakenNamespaces());
  for (let tries = 0; tries < NAMESPACE_TRIES; tries += 1) {
    const namespace = freeNamespace(proposed, taken);
    const reserved = await step.reserve(namespace);
    if ('name' in reserved) return { namespace, appName: reserved.name };
    taken.add(namespace);
  }
  return null;
}

export function NewBlankAppDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called once the create has landed; the dialog stays busy until it settles. */
  onCreated: (created: BlankAppCreated) => void | Promise<void>;
}) {
  const { t } = useObjectTranslation();
  const locale = useMetadataLocale();
  const client = useMetadataClient();
  const orgSlug = useAuth().activeOrganization?.slug ?? null;
  const inputId = React.useId();
  const errorId = React.useId();
  const [name, setName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // A fresh dialog each time it opens (state adjusted while rendering, the
  // transition read off the previous `open`).
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName('');
      setError(null);
    }
  }

  // The pinyin dictionary a Chinese name derives through loads on first use;
  // its version re-renders this dialog once it lands.
  useHanRomanizer(name);
  const trimmed = name.trim();
  const pending = romanizerPending(trimmed);
  const derived = trimmed && !pending ? deriveBlankAppIdentifiers(trimmed, orgSlug) : null;
  const noIdentifier = !!trimmed && !pending && !derived;
  const canSubmit = !!derived && !busy;
  const shownError = error ?? (noIdentifier ? t('home.build.blankApp.noIdentifier') : null);

  async function submit() {
    if (!derived || busy) return;
    setBusy(true);
    setError(null);
    try {
      const step = newAppStep(client, locale);
      const reserved = await reserveNamespace(step, derived.namespace);
      if (!reserved) {
        setError(t('home.build.blankApp.nameTaken'));
        return;
      }
      const manifest: ManifestRecord = {
        id: derived.packageId,
        name: trimmed,
        namespace: reserved.namespace,
        version: NEW_PACKAGE_VERSION,
        type: 'app',
      };
      const created = await apiJson<{ manifest?: ManifestRecord }>('/api/v1/packages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manifest }),
      });
      const packageId = String(created?.manifest?.id ?? manifest.id);
      const label = String(created?.manifest?.name ?? trimmed);
      notifyPackagesChanged();
      let app: string | null = reserved.appName;
      try {
        const { appName } = reserved;
        await withExpectedAdvisory(
          { door: 'publish', type: 'app', name: appName, rule: NEW_APP_SEED_FINDING },
          () => step.create(packageId, appName, label),
        );
      } catch (e) {
        app = null;
        toast.error(t('home.build.blankApp.appFailed', { name: label, reason: reasonOf(e) }));
      }
      await onCreated({ packageId, app });
      // Said once the app is open: this dialog reads "Creating" until then.
      if (app) toast.success(t('home.build.blankApp.created', { name: label }));
    } catch (e) {
      setError(refusalText(e, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md" data-testid="new-blank-app-dialog">
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('home.build.inStudio', { defaultValue: 'New blank app' })}</DialogTitle>
            <DialogDescription>{t('home.build.blankApp.description')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor={inputId}>{t('home.build.blankApp.nameLabel')}</Label>
            <Input
              id={inputId}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              placeholder={t('home.build.blankApp.namePlaceholder')}
              autoComplete="off"
              autoFocus
              disabled={busy}
              maxLength={80}
              aria-invalid={shownError ? true : undefined}
              aria-describedby={shownError ? errorId : undefined}
              data-testid="new-blank-app-name"
            />
          </div>
          {shownError && (
            <div
              id={errorId}
              role="alert"
              data-testid="new-blank-app-error"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{shownError}</span>
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button type="submit" disabled={!canSubmit} data-testid="new-blank-app-submit">
              {busy ? t('home.build.blankApp.creating') : t('common.create', { defaultValue: 'Create' })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A thrown value's own text, for the sentences that carry a reason. */
function reasonOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e);
}

/**
 * The refusal of a create, in the reader's language. A sentence the producer
 * marked for the end user is shown as written (the New Package form's rule,
 * objectui#8051); an unmarked `403`, and an unmarked `409` or `422
 * NAMESPACE_CONFLICT` (the name is taken, objectstack#44947), are said by this
 * dialog; anything else carries its reason.
 */
function refusalText(e: unknown, t: (key: string, options?: Record<string, unknown>) => string): string {
  const err = e as { status?: unknown; userMessage?: unknown } | null;
  if (err && typeof err.userMessage === 'string' && err.userMessage !== '') return err.userMessage;
  if (err?.status === 403) return t('home.build.noCapability');
  if (err?.status === 409 || errorCodeIs(e, 'NAMESPACE_CONFLICT')) return t('home.build.blankApp.nameTaken');
  return t('home.build.blankApp.failed', { reason: reasonOf(e) });
}
