// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import pg from 'pg';
import type { Plugin, PluginContext } from '@objectstack/core';
import type { IEmbedder, IKnowledgeService } from '@objectstack/spec/contracts';
import { EMBEDDER_SERVICE, KNOWLEDGE_SERVICE } from '@objectstack/spec/contracts';
import { DEFAULT_STATEMENT_TIMEOUT_MS, PgvectorKnowledgeAdapter, type PgPoolLike } from './pgvector-adapter.js';
import { storeError } from './errors.js';

/** The setting that sizes the store's pool: connections per process (per replica). */
export const POOL_MAX_ENV = 'OS_KNOWLEDGE_POOL_MAX';
/** The setting that limits a search statement, in milliseconds. */
export const STATEMENT_TIMEOUT_ENV = 'OS_KNOWLEDGE_STATEMENT_TIMEOUT_MS';
/**
 * The store's pool size when neither `poolMax` nor {@link POOL_MAX_ENV} is
 * set. Raised from 4 on a measurement (PostgreSQL 17 + pgvector 0.8.7, 59,949
 * indexed passages, hybrid search): a pool of 4 left a third of the searches
 * at 20 concurrent callers waiting past `connectTimeoutMs`, and a pool of 20
 * left none. It is a ceiling, not a count: `pg.Pool` opens a connection only
 * when a search finds none idle, and closes idle ones again. Every deployment
 * that sets nothing may now reach 20 per replica under load instead of 4; the
 * README shows that this fits up to 6 replicas against `max_connections=200`,
 * and that a smaller server or more replicas lowers it, since a server out of
 * connection slots refuses searches `SERVICE_UNAVAILABLE` (class 53).
 */
export const DEFAULT_POOL_MAX = 20;

/** Options of {@link KnowledgePgvectorPlugin}. */
export interface KnowledgePgvectorPluginOptions {
  /** Adapter id, the value of `KnowledgeSource.adapter`. @default 'pgvector' */
  id?: string;
  /**
   * The PostgreSQL URL of the store; when given, it is used. Absent: the
   * platform database's URL (`OS_DATABASE_URL`, else the legacy
   * `DATABASE_URL`) when it is a PostgreSQL one. Absent both, the adapter
   * registers and answers every call `SERVICE_UNAVAILABLE`, saying so.
   */
  url?: string;
  /** The schema the store's tables live in. @default 'os_knowledge' */
  schema?: string;
  /**
   * Connections in the store's own pool, per process. Absent: the setting
   * `OS_KNOWLEDGE_POOL_MAX`, else 20. A search waits for a free one at most
   * `connectTimeoutMs`, and is refused `SERVICE_UNAVAILABLE` past it.
   */
  poolMax?: number;
  /**
   * How long a new connection may take before it fails, in milliseconds. Boot
   * waits on the store's first check, so an unreachable host costs boot this
   * long, once, and each later call as long. @default 5000
   */
  connectTimeoutMs?: number;
  /**
   * The longest a search statement may run, in milliseconds (PostgreSQL's
   * `statement_timeout`, see the adapter's option). Absent: the setting
   * `OS_KNOWLEDGE_STATEMENT_TIMEOUT_MS`, else 10000.
   */
  statementTimeoutMs?: number;
  /** Text put before every query before it is embedded (see the adapter's option). */
  queryPrefix?: string;
  /** The embedder to call. Absent: the kernel's `embedder` service, read at each call. */
  embedder?: IEmbedder;
  /** The environment the URL and the settings are read from. @default process.env */
  env?: Record<string, string | undefined>;
}

/** The PostgreSQL URL the store connects to, and where it was read from. */
export function resolveStoreUrl(
  opts: Pick<KnowledgePgvectorPluginOptions, 'url' | 'env'>,
): { url: string; from: string } | { url?: undefined; reason: string } {
  if (opts.url !== undefined && opts.url.trim() !== '') {
    const url = opts.url.trim();
    if (!isPostgresUrl(url)) {
      return { reason: "its `url` option is not a postgres:// or postgresql:// URL." };
    }
    return { url, from: 'the plugin option `url`' };
  }
  const env = opts.env ?? process.env;
  for (const name of ['OS_DATABASE_URL', 'DATABASE_URL']) {
    const value = env[name]?.trim();
    if (!value) continue;
    if (isPostgresUrl(value)) return { url: value, from: name };
    return {
      reason:
        `the platform database (${name}) is not PostgreSQL, and the plugin was given no \`url\` of a PostgreSQL ` +
        'database with the pgvector extension.',
    };
  }
  return { reason: 'it was given no `url`, and the platform database URL (OS_DATABASE_URL) is not set.' };
}

/**
 * The store's pool size and search time limit, and where each was read from:
 * the plugin option, else its setting ({@link POOL_MAX_ENV},
 * {@link STATEMENT_TIMEOUT_ENV}), else the default. A setting that is not a
 * positive integer throws, naming it: a pool size is tuned only under load, so
 * a typo must stop the boot rather than quietly keep the default the operator
 * meant to change. A blank setting reads as unset.
 */
export function resolveStoreSettings(
  opts: Pick<KnowledgePgvectorPluginOptions, 'poolMax' | 'statementTimeoutMs' | 'env'>,
): { poolMax: number; statementTimeoutMs: number; from: { poolMax: string; statementTimeoutMs: string } } {
  const env = opts.env ?? process.env;
  const read = (option: number | undefined, optionName: string, name: string, fallback: number): [number, string] => {
    if (option !== undefined) {
      if (!Number.isSafeInteger(option) || option < 1) {
        throw new RangeError(`KnowledgePgvectorPlugin: \`${optionName}\` must be a positive integer, got ${String(option)}.`);
      }
      return [option, `the plugin option \`${optionName}\``];
    }
    const raw = env[name];
    if (raw === undefined || raw.trim() === '') return [fallback, 'the default'];
    const trimmed = raw.trim();
    const value = /^[0-9]+$/.test(trimmed) ? Number(trimmed) : NaN;
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new RangeError(
        `${name} must be a positive integer, got ${JSON.stringify(raw)}. Unset it to keep the default of ${fallback}.`,
      );
    }
    return [value, name];
  };
  const [poolMax, poolFrom] = read(opts.poolMax, 'poolMax', POOL_MAX_ENV, DEFAULT_POOL_MAX);
  const [statementTimeoutMs, timeoutFrom] = read(
    opts.statementTimeoutMs,
    'statementTimeoutMs',
    STATEMENT_TIMEOUT_ENV,
    DEFAULT_STATEMENT_TIMEOUT_MS,
  );
  return { poolMax, statementTimeoutMs, from: { poolMax: poolFrom, statementTimeoutMs: timeoutFrom } };
}

function isPostgresUrl(url: string): boolean {
  return /^postgres(ql)?:\/\//i.test(url);
}

/**
 * A `pg.Pool` seen as the adapter's {@link PgPoolLike}. Every error it or one
 * of its connections throws is marked as the database's (`storeError`), so a
 * search can answer one that carries no SQLSTATE — the pool's wait timed out,
 * the connection ended — as a coded refusal; nothing else of the error changes.
 */
export function poolFromPg(pool: pg.Pool): PgPoolLike {
  const marked = <T>(work: Promise<T>): Promise<T> =>
    work.catch((err: unknown) => {
      throw storeError(err);
    });
  return {
    query: async <R>(text: string, params?: unknown[]) => {
      const result = await marked(pool.query(text, params as unknown[] | undefined));
      return { rows: result.rows as R[] };
    },
    connect: async () => {
      const client = await marked(pool.connect());
      return {
        query: async <R>(text: string, params?: unknown[]) => {
          const result = await marked(client.query(text, params as unknown[] | undefined));
          return { rows: result.rows as R[] };
        },
        release: (err?: Error | boolean) => client.release(err),
      };
    },
    // A connection of its own, outside the pool, for a build's builder lock:
    // the pool's settings, one client, closed by `release`.
    connectSession: async () => {
      const client = new pg.Client(pool.options);
      // A session that drops lets go of its advisory lock in the server; its
      // error must not end the process, and the next query on it fails.
      client.on('error', () => undefined);
      await marked(client.connect());
      return {
        query: async <R>(text: string, params?: unknown[]) => {
          const result = await marked(client.query(text, params as unknown[] | undefined));
          return { rows: result.rows as R[] };
        },
        release: () => {
          void client.end().catch(() => undefined);
        },
      };
    },
  };
}

/**
 * `KnowledgePgvectorPlugin` — registers a {@link PgvectorKnowledgeAdapter}
 * with the host's `IKnowledgeService` during `start()`.
 *
 * It opens a small pool of its own (`poolMax`, else the setting
 * `OS_KNOWLEDGE_POOL_MAX`, default 20) to the store's
 * database: the `url` it is given, else the platform database when that is
 * PostgreSQL. A connection that takes longer than `connectTimeoutMs` (default
 * 5000) fails, so an unreachable host does not hold boot. When the database cannot hold the store yet (no pgvector
 * extension, no right to create it or the schema) the adapter still
 * registers: boot continues, the warning names the SQL to run, its
 * `healthCheck` answers `ok: false`, and every call answers
 * `SERVICE_UNAVAILABLE` until the SQL has been run.
 *
 * With separate databases per organization, the store is in the ONE database
 * this plugin connects to — never each organization's — and
 * organizations are kept apart by the `organization_id` column, which every
 * search filters on.
 */
export class KnowledgePgvectorPlugin implements Plugin {
  name = 'com.objectstack.plugin.knowledge-pgvector';
  version = '0.1.0';
  type = 'standard' as const;

  private readonly opts: KnowledgePgvectorPluginOptions;
  private pool?: pg.Pool;
  private adapter?: PgvectorKnowledgeAdapter;

  constructor(opts: KnowledgePgvectorPluginOptions = {}) {
    this.opts = opts;
  }

  async init(_ctx: PluginContext): Promise<void> {
    // No-op: registration happens in start() once IKnowledgeService is up.
  }

  async start(ctx: PluginContext): Promise<void> {
    let svc: IKnowledgeService | undefined;
    try {
      svc = ctx.getService<IKnowledgeService>(KNOWLEDGE_SERVICE);
    } catch {
      ctx.logger.warn?.(
        'KnowledgePgvectorPlugin: IKnowledgeService not registered — install KnowledgeServicePlugin first.',
      );
      return;
    }

    const target = resolveStoreUrl(this.opts);
    const settings = resolveStoreSettings(this.opts);
    if (target.url !== undefined) {
      this.pool = new pg.Pool({
        connectionString: target.url,
        max: settings.poolMax,
        connectionTimeoutMillis: this.opts.connectTimeoutMs ?? 5000,
      });
      // An idle connection's error (the server restarted) must not end the process.
      this.pool.on('error', (err) => ctx.logger.warn?.(`KnowledgePgvectorPlugin: idle connection error: ${err.message}`));
    }

    // Read at each call, never cached: the kernel's embedder may register
    // after this plugin starts, or be replaced (ADR-0161 K8, item 6), and the
    // adapter reports the embedder it will actually call.
    const embedder = (): IEmbedder | undefined => {
      if (this.opts.embedder) return this.opts.embedder;
      try {
        return ctx.getService<IEmbedder>(EMBEDDER_SERVICE);
      } catch {
        return undefined;
      }
    };

    const adapter = new PgvectorKnowledgeAdapter({
      id: this.opts.id,
      ...(this.pool ? { pool: poolFromPg(this.pool) } : { unavailable: target.url === undefined ? target.reason : undefined }),
      embedder,
      schema: this.opts.schema,
      statementTimeoutMs: settings.statementTimeoutMs,
      queryPrefix: this.opts.queryPrefix,
      logger: ctx.logger,
    });
    this.adapter = adapter;
    svc.registerAdapter(adapter.id, adapter);

    const health = await adapter.healthCheck();
    if (health.ok) {
      ctx.logger.info?.(
        `KnowledgePgvectorPlugin: adapter '${adapter.id}' registered (${health.message}; pool ${settings.poolMax} ` +
          `from ${settings.from.poolMax}, search statements limited to ${settings.statementTimeoutMs} ms from ` +
          `${settings.from.statementTimeoutMs}).`,
      );
    } else {
      ctx.logger.warn?.(
        `KnowledgePgvectorPlugin: adapter '${adapter.id}' registered but not ready; its sources answer ` +
          `SERVICE_UNAVAILABLE until this is fixed. ${health.message ?? ''}`,
      );
    }
  }

  async destroy(): Promise<void> {
    // The builder locks first: each is held on a session of its own.
    await this.adapter?.close();
    this.adapter = undefined;
    const pool = this.pool;
    this.pool = undefined;
    await pool?.end();
  }
}
