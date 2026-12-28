// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The server doors the sync screens ask beside the metadata ones: a
 * datasource's tables and drafts, the connectors and their test read, the
 * automation service's schedule switch, and the start of a sync.
 */

import * as React from 'react';
import { createAuthenticatedFetch } from '@object-ui/auth';
import type { ConnectorSourceTrialReport, ConnectorSourceTrialRequest } from '@objectstack/spec/api';

import type { Service } from './connectorSource.js';

/** The capability `POST /automation/_sync-run` asks for, in the caller's current organization. */
export const SYNC_START_CAPABILITY = 'setup.write';

const SERVER = ((import.meta as { env?: Record<string, string> }).env?.VITE_SERVER_URL || '').replace(/\/+$/, '');

/** A refused request: the server's sentence, with its code and details as data. */
export class SyncDoorError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly details?: { reason?: string; runId?: string }) {
    super(message);
    this.name = 'SyncDoorError';
  }
}

export type SyncApi = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;

export function useSyncApi(): SyncApi {
  return React.useMemo(() => {
    const authFetch = createAuthenticatedFetch();
    return async <T,>(path: string, init: { method?: string; body?: unknown } = {}) => {
      const res = await authFetch(`${SERVER}/api/v1${path}`, {
        method: init.method ?? 'GET',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const error = body?.error;
        throw new SyncDoorError(
          error?.userMessage ?? error?.message ?? (typeof error === 'string' ? error : `HTTP ${res.status}`),
          res.status, error?.code, error?.details,
        );
      }
      return (body?.data ?? body) as T;
    };
  }, []);
}

/** Start one sync job now; answers its run while the copy goes on. */
export const startSync = (api: SyncApi, packageId: string, job: string) =>
  api<{ runId: string; scheduled: boolean }>('/automation/_sync-run', { method: 'POST', body: { package: packageId, job } });

/** The registered connectors. */
export const readServices = (api: SyncApi): Promise<Service[]> =>
  api<{ connectors?: Service[] }>('/automation/connectors').then((d) => d.connectors ?? []);

/** Read a connector source once, before a mapping is saved; resolves whenever the source was asked. */
export const testSource = (api: SyncApi, body: ConnectorSourceTrialRequest) =>
  api<ConnectorSourceTrialReport>('/automation/_source-trial', { method: 'POST', body });

/**
 * Whether this deployment runs jobs on their schedule. `hostOff` is the host's
 * reason where the host turned them off itself: then no sync is started by hand either.
 */
export interface ScheduleState { on?: boolean; hostOff?: string }

/** Read {@link ScheduleState}; empty where the deployment does not say. */
export const readSchedule = (api: SyncApi): Promise<ScheduleState> =>
  api<{ scheduledWork?: { enabled?: boolean; reason?: string; hostDisabled?: boolean } }>('/automation/_status').then(
    ({ scheduledWork: s }) => ({ on: s?.enabled, ...(s?.hostDisabled ? { hostOff: s.reason } : {}) }),
    () => ({}),
  );
