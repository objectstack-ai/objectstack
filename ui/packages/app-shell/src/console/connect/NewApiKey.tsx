// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * New API key — the form at the bottom of the Connected rail, for scripts, CI
 * and assistants without a browser sign-in. It mints through the existing
 * `POST /api/v1/keys`.
 *
 *  - The key must be named: Create stays disabled on a blank name, and nothing
 *    is minted under a default name. As on Setup → API Keys → Create Key, an
 *    in-app confirm naming the key stands between the click and the mint.
 *  - The secret is shown once, with a copy button. How to send it (the two
 *    request-header spellings) waits behind one "Show request headers" button.
 *  - The mint bypasses the adapter, so it announces `sys_api_key` changed:
 *    the rail's key list, and the page's Connected count, read again.
 *
 * Whether the form is open is the page's (`open` / `onOpenChange`), so the
 * page's "Scripts or CI" line can open it from below the steps.
 */

import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Input,
} from '@object-ui/components';
import { AlertCircle, Plus } from 'lucide-react';
import { createAuthenticatedFetch, TokenStorage } from '@object-ui/auth';
import { useObjectTranslation } from '@object-ui/i18n';
import { notifyDataChanged } from '@object-ui/react';
import { CopyButton, Snippet } from './connectPieces.js';

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

const SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');

/** Same-origin API calls need the Bearer token (see marketplaceApi.ts). */
function withEnvAuth(headers: Record<string, string>): Record<string, string> {
  const token = TokenStorage.get();
  return token ? { ...headers, Authorization: `Bearer ${token}` } : headers;
}

/** The DOM id of the key name box, so the page can focus it when it opens the form. */
export const NEW_API_KEY_NAME_ID = 'new-api-key-name';

export function NewApiKey({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useObjectTranslation();
  const [keyName, setKeyName] = useState('');
  const [minting, setMinting] = useState(false);
  const [minted, setMinted] = useState<{ name: string; key: string } | null>(null);
  const [mintError, setMintError] = useState<string | null>(null);
  const [headersOpen, setHeadersOpen] = useState(false);
  // The name the open confirm asks about; `null` = no confirm open. Captured
  // when the confirm opens so the name posted is the name the dialog showed.
  const [confirmName, setConfirmName] = useState<string | null>(null);
  const trimmedKeyName = keyName.trim();

  const mintKey = async (name: string) => {
    // A key is always minted under the name the person typed — never a
    // default one (the route would otherwise store an anonymous key).
    if (!name) return;
    setMinting(true);
    setMintError(null);
    try {
      const res = await authFetch(`${SERVER_URL}/api/v1/keys`, {
        method: 'POST',
        credentials: 'include',
        headers: withEnvAuth({ 'content-type': 'application/json' }),
        body: JSON.stringify({ name }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error?.message ?? json?.error ?? `HTTP ${res.status}`);
      }
      const data = json?.data ?? json;
      setMinted({ name: data?.name ?? name, key: data?.key ?? '' });
      setHeadersOpen(false);
      setKeyName('');
      notifyDataChanged({ objectName: 'sys_api_key' });
    } catch (e: unknown) {
      setMintError(e instanceof Error ? e.message : String(e));
    } finally {
      setMinting(false);
    }
  };

  if (minted) {
    return (
      <div className="space-y-2 rounded-md border p-3 text-sm" data-testid="new-api-key">
        <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
          {t('connectAgent.apiKey.showOnce', { name: minted.name })}
        </p>
        <div className="flex items-start gap-2">
          <pre dir="ltr" className="min-w-0 flex-1 whitespace-pre-wrap break-all rounded-md bg-muted px-3 py-2 text-xs">
            <code>{minted.key}</code>
          </pre>
          <CopyButton text={minted.key} variant="default" />
        </div>
        <Button
          variant="link"
          size="sm"
          className="h-auto px-0 text-xs"
          aria-expanded={headersOpen}
          onClick={() => setHeadersOpen((v) => !v)}
        >
          {t(headersOpen ? 'connectAgent.apiKey.hideHeaders' : 'connectAgent.apiKey.showHeaders')}
        </Button>
        {headersOpen ? (
          <div className="space-y-1.5">
            <Snippet text={`Authorization: Bearer ${minted.key}`} />
            <Snippet text={`x-api-key: ${minted.key}`} />
          </div>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setMinted(null);
            onOpenChange(false);
          }}
        >
          {t('connectAgent.apiKey.done')}
        </Button>
      </div>
    );
  }

  if (!open) {
    return (
      <Button variant="outline" size="sm" className="w-full gap-1" onClick={() => onOpenChange(true)}>
        <Plus className="h-3.5 w-3.5" />
        {t('connectAgent.access.newKey')}
      </Button>
    );
  }

  return (
    <div className="space-y-2 rounded-md border p-3 text-sm" data-testid="new-api-key">
      <p className="font-medium">{t('connectAgent.access.newKey')}</p>
      <p className="text-xs text-muted-foreground">{t('connectAgent.apiKey.railBody')}</p>
      <Input
        id={NEW_API_KEY_NAME_ID}
        value={keyName}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setKeyName(e.target.value)}
        placeholder={t('connectAgent.apiKey.namePlaceholder')}
        className="h-8"
      />
      <div className="flex justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setKeyName('');
            setMintError(null);
            onOpenChange(false);
          }}
        >
          {t('common.cancel')}
        </Button>
        <Button size="sm" onClick={() => setConfirmName(trimmedKeyName)} disabled={minting || !trimmedKeyName}>
          {minting ? t('connectAgent.apiKey.minting') : t('connectAgent.apiKey.mint')}
        </Button>
      </div>
      {mintError ? (
        <p className="flex items-center gap-1 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5" /> {mintError}
        </p>
      ) : null}
      <AlertDialog
        open={confirmName !== null}
        onOpenChange={(next) => {
          if (!next) setConfirmName(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('connectAgent.apiKey.confirmTitle', { name: confirmName ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{t('connectAgent.apiKey.railBody')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const name = confirmName ?? '';
                setConfirmName(null);
                void mintKey(name);
              }}
            >
              {t('connectAgent.apiKey.mint')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
