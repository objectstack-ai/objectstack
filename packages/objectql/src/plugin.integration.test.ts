// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '../src/plugin';
import { ObjectSchema } from '@objectstack/spec/data';
import { readServiceSelfInfo } from '@objectstack/spec/api';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import type { IMetadataService } from '@objectstack/spec/contracts';
import type { ObjectQL } from './engine';

describe('ObjectQLPlugin - Metadata Service Integration', () => {
  let kernel: ObjectKernel;

  beforeEach(() => {
    // logger.level — NOT `logLevel`, which ObjectKernelConfig never had: every
    // kernel here logged its whole bootstrap at info while declaring itself
    // silent, ~40 boots' worth of noise per run in the Test Core log (#4250).
    // gracefulShutdown:false — a test kernel must not install process-wide
    // SIGINT/SIGTERM handlers: vitest recycles each fork worker with SIGTERM,
    // and a kernel that intercepts it makes worker exit depend on the kernel's
    // async shutdown race instead of Node's default die-on-signal.
    kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  });

  afterEach(async () => {
    // Shut down what we booted: a kernel left running defers its plugins'
    // stop() work (engine destroy, driver disconnect) to worker teardown,
    // where nothing awaits or reports it.
    if (kernel.getState() === 'running') await kernel.shutdown();
  });

  describe('Simple Mode (ObjectQL-only)', () => {
    it('should register objectql, data, and protocol services', async () => {
      // Arrange
      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert — ObjectQL no longer registers metadata (kernel provides fallback)
      const objectql = kernel.getService('objectql');
      expect(objectql).toBeDefined();
      expect(kernel.getService('data')).toBeDefined();
      expect(kernel.getService('protocol')).toBeDefined();
      // metadata is provided by kernel's core fallback, not ObjectQL —
      // identified by its standard D12 self-description (#4058; it used to
      // carry a non-standard `_fallback: true` no consumer recognized).
      const metadataService = kernel.getService('metadata');
      expect(metadataService).toBeDefined();
      expect(readServiceSelfInfo(metadataService)?.status).toBe('degraded');
    });

    // #4089 — the self-description above only helps if the builder reads it.
    // On this boot path (no MetadataPlugin) the whole chain runs for real:
    // the kernel injects `createMemoryMetadata`, the protocol shim walks the
    // live service registry, and discovery must say `degraded` — it used to
    // hardcode `available` for the slot and report a registry that never
    // reaches disk as fully real.
    it('should report the kernel metadata fallback as degraded in discovery', async () => {
      await kernel.use(new ObjectQLPlugin());
      await kernel.bootstrap();

      const protocol = kernel.getService('protocol') as any;
      const discovery = await protocol.getDiscovery();

      expect(discovery.services.metadata.enabled).toBe(true);
      expect(discovery.services.metadata.status).toBe('degraded');
      expect(discovery.services.metadata.message).toContain('MetadataPlugin');
      // Serving is unaffected — `/api/v1/meta` is the protocol's route.
      expect(discovery.services.metadata.handlerReady).toBe(true);
      expect(discovery.routes.metadata).toBe('/api/v1/meta');

      // …and on the same boot, `data` — derived from its slot too now (#4130)
      // — is unchanged: ObjectQLPlugin registers the real engine there and it
      // carries no marker, so the derivation reproduces the old hardcode.
      expect(discovery.services.data.status).toBe('available');
      expect(discovery.services.data.handlerReady).toBe(true);
      expect(discovery.services.data.message).toBeUndefined();
    });

    it('should serve in-memory metadata definitions', async () => {
      // Arrange
      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);
      await kernel.bootstrap();

      const objectql = kernel.getService('objectql') as any;
      const testObject: ObjectSchema = {
        name: 'test_object',
        label: 'Test Object',
        fields: {
          name: {
            name: 'name',
            label: 'Name',
            type: 'text'
          }
        }
      };

      // Act - Register object programmatically via the SchemaRegistry API
      objectql.registry.registerObject(testObject, 'test', 'test');

      // Assert - Should be retrievable via registry (getAllObjects returns ServiceObject[])
      const objects = objectql.registry.getAllObjects();
      const fqns = objects.map((o: any) => o.name);
      expect(fqns).toContain('test_object');
    });
  });

  describe('Service Registration', () => {
    it('should register manifest service', async () => {
      // Arrange
      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert
      expect(kernel.getService('objectql')).toBeDefined();
      expect(kernel.getService('data')).toBeDefined();
      expect(kernel.getService('protocol')).toBeDefined();
      expect(kernel.getService('manifest')).toBeDefined();
    });

    it('should respect existing metadata service', async () => {
      // Arrange - Register a mock metadata service first
      const mockMetadataService = {
        load: async () => null,
        loadMany: async () => [],
        save: async () => ({ success: true }),
        exists: async () => false,
        list: async () => []
      };

      await kernel.use({
        name: 'mock-metadata',
        type: 'standard',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('metadata', mockMetadataService);
        }
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert - metadata service should be the mock, not ObjectQL
      const metadataService = kernel.getService('metadata');
      expect(metadataService).toBe(mockMetadataService);
      
      const objectql = kernel.getService('objectql');
      expect(metadataService).not.toBe(objectql);
    });
  });

  describe('Driver and App Discovery', () => {
    it('should discover and register drivers from kernel services', async () => {
      // Arrange
      const mockDriver = {
        name: 'mock-driver',
        connect: async () => {},
        disconnect: async () => {},
        query: async () => ({ rows: [] }),
        insert: async () => ({ id: '1' }),
        update: async () => ({ count: 1 }),
        delete: async () => ({ count: 1 })
      };

      await kernel.use({
        name: 'mock-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.mock', mockDriver);
        }
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert
      const objectql = kernel.getService('objectql') as any;
      expect(objectql.drivers?.has('mock-driver')).toBe(true);
    });

    it('should register apps via manifest service', async () => {
      // Arrange
      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Plugin that uses the manifest service directly
      await kernel.use({
        name: 'mock-app-plugin',
        type: 'app',
        version: '1.0.0',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (ctx) => {
          ctx.getService<{ register(m: any): void }>('manifest').register({
            id: 'com.example.test-app',
            name: 'test_app',
            version: '1.0.0',
            type: 'app',
            apps: [{ name: 'Test App' }],
          });
        }
      });

      // Act
      await kernel.bootstrap();

      // Assert
      const objectql = kernel.getService('objectql') as any;
      expect(objectql.registry).toBeDefined();
      const apps = objectql.registry.getAllApps();
      expect(apps.some((a: any) => a.name === 'Test App')).toBe(true);
    });

    it('should register manifests from start() phase via manifest service', async () => {
      // Arrange — simulates SetupPlugin's pattern (registers in start, not init)
      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      await kernel.use({
        name: 'late-registerer',
        type: 'standard',
        version: '1.0.0',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async () => {},
        start: async (ctx) => {
          ctx.getService<{ register(m: any): void }>('manifest').register({
            id: 'late-app',
            name: 'late_app',
            version: '1.0.0',
            type: 'plugin',
            apps: [{ name: 'Late App' }],
          });
        }
      });

      // Act
      await kernel.bootstrap();

      // Assert
      const objectql = kernel.getService('objectql') as any;
      const apps = objectql.registry.getAllApps();
      expect(apps.some((a: any) => a.name === 'Late App')).toBe(true);
    });

    it('should still discover apps registered via legacy app.* convention', async () => {
      // Arrange — legacy pattern for backward compatibility
      const mockApp = {
        manifest: {
          id: 'com.example.test-app',
          name: 'test_app',
          version: '1.0.0',
          type: 'app'
        }
      };

      await kernel.use({
        name: 'mock-app-plugin',
        type: 'app',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('app.test', mockApp.manifest);
        }
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert — legacy pattern still works
      const objectql = kernel.getService('objectql') as any;
      expect(objectql.registry).toBeDefined();
    });
  });

  describe('Metadata Sync from External Service', () => {
    it('should load metadata from external service into ObjectQL registry', async () => {
      // Arrange - Mock external metadata service with test data
      const testObject: ObjectSchema = {
        name: 'external_object',
        label: 'External Object',
        fields: {
          title: {
            name: 'title',
            label: 'Title',
            type: 'text'
          }
        }
      };

      const mockMetadataService = {
        load: async (type: string, name: string) => {
          if (type === 'object' && name === 'external_object') {
            return testObject;
          }
          return null;
        },
        loadMany: async (type: string) => {
          if (type === 'object') {
            return [testObject];
          }
          return [];
        },
        save: async () => ({ success: true, path: '/test' }),
        exists: async () => false,
        list: async () => []
      };

      // Register mock metadata service BEFORE ObjectQL
      await kernel.use({
        name: 'mock-metadata',
        type: 'standard',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('metadata', mockMetadataService);
        }
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert - Metadata should be synced
      const metadataService = kernel.getService('metadata');
      expect(metadataService).toBe(mockMetadataService);
      
      const objectql = kernel.getService('objectql') as any;
      expect(objectql.registry).toBeDefined();
      
      // Note: The actual sync happens in start phase
      // We can verify by checking if ObjectQL detected external service
    });

    it('passes each item\'s _packageId through so synced items carry provenance', async () => {
      // Arrange — a view stamped by an artifact loader (carries _packageId)
      // and a runtime-authored view (no stamp). The sync must preserve the
      // distinction: stamped items get _provenance, unstamped stay clean.
      const packagedView = {
        name: 'pkg_view',
        label: 'Packaged View',
        _packageId: 'com.example.crm',
      };
      const runtimeView = {
        name: 'user_view',
        label: 'User View',
      };

      const mockMetadataService = {
        load: async () => null,
        loadMany: async (type: string) => (type === 'view' ? [packagedView, runtimeView] : []),
        save: async () => ({ success: true, path: '/test' }),
        exists: async () => false,
        list: async () => []
      };

      await kernel.use({
        name: 'mock-metadata',
        type: 'standard',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('metadata', mockMetadataService);
        }
      });

      await kernel.use(new ObjectQLPlugin());

      // Act
      await kernel.bootstrap();

      // Assert
      const objectql = kernel.getService('objectql') as any;
      const synced = objectql.registry.getItem('view', 'pkg_view');
      expect(synced).toBeDefined();
      expect(synced._packageId).toBe('com.example.crm');
      expect(synced._provenance).toBe('package');

      const runtime = objectql.registry.getItem('view', 'user_view');
      expect(runtime).toBeDefined();
      expect(runtime._packageId).toBeUndefined();
      expect(runtime._provenance).toBeUndefined();
    });
  });

  describe('Schema Sync on Start', () => {
    it('should call syncSchema for each registered object after init', async () => {
      // Arrange - driver that tracks syncSchema calls
      const synced: Array<{ object: string; schema: any }> = [];
      const mockDriver = {
        name: 'sync-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async (object: string, schema: any) => {
          synced.push({ object, schema });
        },
      };

      // Plugin that registers objects and a driver
      await kernel.use({
        name: 'mock-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.sync', mockDriver);
        },
      });

      const appManifest = {
        id: 'com.test.auth',
        name: 'auth',
        namespace: 'sys',
        version: '1.0.0',
        objects: [
          {
            name: 'user',
            label: 'User',
            fields: {
              name: { name: 'name', label: 'Name', type: 'text' },
            },
          },
          {
            name: 'role',
            label: 'Role',
            fields: {
              title: { name: 'title', label: 'Title', type: 'text' },
            },
          },
        ],
      };

      await kernel.use({
        name: 'mock-app-plugin',
        type: 'app',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('app.auth', appManifest);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert - syncSchema should have been called for each object
      const syncedObjects = synced.map((s) => s.object).sort();
      expect(syncedObjects).toContain('user');
      expect(syncedObjects).toContain('role');
      expect(synced.length).toBeGreaterThanOrEqual(2);
    });

    // 15.1 third-party eval: an object added while the server runs never
    // became queryable — `manager.register()` doesn't fire subscribe()
    // watchers, so the registry missed it, and tables were only created at
    // boot. The `metadata:reloaded` hook must ingest payload objects AND
    // re-run the schema sync so a hot-added object is immediately usable.
    it('ingests metadata:reloaded payload objects and syncs their tables mid-run', async () => {
      const synced: string[] = [];
      let probeCtx: any;
      const mockDriver = {
        name: 'reload-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async (object: string) => {
          synced.push(object);
        },
      };

      await kernel.use({
        name: 'mock-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          probeCtx = ctx;
          ctx.registerService('driver.sync', mockDriver);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);
      await kernel.bootstrap();
      synced.length = 0;

      // Simulate MetadataPlugin's artifact hot-reload announce.
      await probeCtx.trigger('metadata:reloaded', {
        changed: ['dist/objectstack.json'],
        metadata: {
          objects: [
            {
              name: 'hotload_widget',
              label: 'Widget',
              fields: { title: { name: 'title', label: 'Title', type: 'text' } },
            },
          ],
        },
      });

      const ql: any = kernel.getService('objectql');
      expect(ql.registry.getObject('hotload_widget')).toBeTruthy();
      expect(synced).toContain('hotload_widget');
    });

    it('should tolerate drivers without syncSchema', async () => {
      // Arrange - driver without syncSchema
      const mockDriver = {
        name: 'no-sync-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        // No syncSchema method
      };

      await kernel.use({
        name: 'mock-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.nosync', mockDriver);
        },
      });

      const appManifest = {
        id: 'com.test.simple',
        name: 'simple',
        namespace: 'test',
        version: '1.0.0',
        objects: [
          {
            name: 'item',
            label: 'Item',
            fields: {
              title: { name: 'title', label: 'Title', type: 'text' },
            },
          },
        ],
      };

      await kernel.use({
        name: 'mock-app-plugin',
        type: 'app',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('app.simple', appManifest);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act & Assert - should not throw
      await expect(kernel.bootstrap()).resolves.not.toThrow();
    });

    it('should tolerate syncSchema failures per object without aborting', async () => {
      // Arrange - driver where syncSchema fails for one object
      const synced: string[] = [];
      const mockDriver = {
        name: 'fail-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async (object: string) => {
          if (object.includes('bad')) {
            throw new Error('sync failed for bad object');
          }
          synced.push(object);
        },
      };

      await kernel.use({
        name: 'mock-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.fail', mockDriver);
        },
      });

      const appManifest = {
        id: 'com.test.mixed',
        name: 'mixed',
        namespace: 'mix',
        version: '1.0.0',
        objects: [
          {
            name: 'good',
            label: 'Good',
            fields: { a: { name: 'a', label: 'A', type: 'text' } },
          },
          {
            name: 'bad',
            label: 'Bad',
            fields: { b: { name: 'b', label: 'B', type: 'text' } },
          },
        ],
      };

      await kernel.use({
        name: 'mock-app-plugin',
        type: 'app',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('app.mixed', appManifest);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act - should not throw despite one object failing
      await expect(kernel.bootstrap()).resolves.not.toThrow();

      // Assert - the good object should still have been synced
      expect(synced).toContain('good');
    });

    it('should work without any registered objects', async () => {
      // Arrange - no objects, just a driver
      const mockDriver = {
        name: 'empty-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async () => {},
      };

      await kernel.use({
        name: 'mock-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.empty', mockDriver);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act & Assert - should not throw
      await expect(kernel.bootstrap()).resolves.not.toThrow();
    });

    it('should use the short table name (FQN namespace stripped) for syncSchema', async () => {
      // Arrange - driver that tracks syncSchema calls
      const synced: Array<{ object: string; schema: any }> = [];
      const mockDriver = {
        name: 'table-name-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async (object: string, schema: any) => {
          synced.push({ object, schema });
        },
      };

      await kernel.use({
        name: 'mock-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.table-name', mockDriver);
        },
      });

      // System objects use the literal `sys_` prefix as part of their short name
      // (no FQN namespace). Physical table name is derived from the short name.
      const appManifest = {
        id: 'com.test.system',
        name: 'system',
        namespace: 'sys',
        version: '1.0.0',
        objects: [
          {
            name: 'sys_user',
            label: 'User',
            fields: {
              email: { name: 'email', label: 'Email', type: 'text' },
            },
          },
          {
            name: 'sys_session',
            label: 'Session',
            fields: {
              token: { name: 'token', label: 'Token', type: 'text' },
            },
          },
        ],
      };

      await kernel.use({
        name: 'mock-app-plugin',
        type: 'app',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('app.system', appManifest);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert - syncSchema should be called with the short name (which IS the physical table name)
      const syncedNames = synced.map((s) => s.object).sort();
      expect(syncedNames).toContain('sys_user');
      expect(syncedNames).toContain('sys_session');
      // Should NOT contain double-underscore FQN
      expect(syncedNames).not.toContain('sys__user');
      expect(syncedNames).not.toContain('sys__session');
    });

    it('should use syncSchemasBatch when driver supports batchSchemaSync', async () => {
      // Arrange - driver that supports batch schema sync
      const batchCalls: Array<{ object: string; schema: any }[]> = [];
      const singleCalls: Array<{ object: string; schema: any }> = [];
      const mockDriver = {
        name: 'batch-driver',
        version: '1.0.0',
        supports: { batchSchemaSync: true },
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async (object: string, schema: any) => {
          singleCalls.push({ object, schema });
        },
        syncSchemasBatch: async (schemas: Array<{ object: string; schema: any }>) => {
          batchCalls.push(schemas);
        },
      };

      await kernel.use({
        name: 'mock-batch-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.batch', mockDriver);
        },
      });

      const appManifest = {
        id: 'com.test.batchapp',
        name: 'batchapp',
        namespace: 'bat',
        version: '1.0.0',
        objects: [
          {
            name: 'alpha',
            label: 'Alpha',
            fields: { a: { name: 'a', label: 'A', type: 'text' } },
          },
          {
            name: 'beta',
            label: 'Beta',
            fields: { b: { name: 'b', label: 'B', type: 'text' } },
          },
          {
            name: 'gamma',
            label: 'Gamma',
            fields: { c: { name: 'c', label: 'C', type: 'text' } },
          },
        ],
      };

      await kernel.use({
        name: 'mock-batch-app-plugin',
        type: 'app',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('app.batchapp', appManifest);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert - one syncSchemasBatch with every app object. The second pass, for objects the
      // boot reads from the database, asks for nothing here: it leaves out what the first
      // covered (#46070), and this database held none.
      expect(batchCalls.length).toBe(1);
      const allBatchedObjects = batchCalls.flat().map((s) => s.object);
      expect(allBatchedObjects).toContain('alpha');
      expect(allBatchedObjects).toContain('beta');
      expect(allBatchedObjects).toContain('gamma');
      // syncSchema should NOT have been called individually
      expect(singleCalls.length).toBe(0);
    });

    it('should fall back to sequential syncSchema when batch fails', async () => {
      // Arrange - driver where batch fails
      const singleCalls: Array<{ object: string; schema: any }> = [];
      const mockDriver = {
        name: 'fallback-driver',
        version: '1.0.0',
        supports: { batchSchemaSync: true },
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async (object: string, schema: any) => {
          singleCalls.push({ object, schema });
        },
        syncSchemasBatch: async () => {
          throw new Error('batch not supported at runtime');
        },
      };

      await kernel.use({
        name: 'mock-fallback-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.fallback', mockDriver);
        },
      });

      const appManifest = {
        id: 'com.test.fallback',
        name: 'fallback',
        namespace: 'fb',
        version: '1.0.0',
        objects: [
          {
            name: 'one',
            label: 'One',
            fields: { x: { name: 'x', label: 'X', type: 'text' } },
          },
          {
            name: 'two',
            label: 'Two',
            fields: { y: { name: 'y', label: 'Y', type: 'text' } },
          },
        ],
      };

      await kernel.use({
        name: 'mock-fallback-app-plugin',
        type: 'app',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('app.fallback', appManifest);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act - should not throw
      await expect(kernel.bootstrap()).resolves.not.toThrow();

      // Assert - sequential fallback should have been used
      const syncedObjects = singleCalls.map((s) => s.object).sort();
      expect(syncedObjects).toContain('one');
      expect(syncedObjects).toContain('two');
    });

    it('should not use batch when driver does not support batchSchemaSync', async () => {
      // Arrange - driver without batch support (but with syncSchema)
      const singleCalls: string[] = [];
      const mockDriver = {
        name: 'nobatch-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async (object: string) => {
          singleCalls.push(object);
        },
      };

      await kernel.use({
        name: 'mock-nobatch-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.nobatch', mockDriver);
        },
      });

      const appManifest = {
        id: 'com.test.nobatch',
        name: 'nobatch',
        namespace: 'nb',
        version: '1.0.0',
        objects: [
          {
            name: 'item',
            label: 'Item',
            fields: { z: { name: 'z', label: 'Z', type: 'text' } },
          },
        ],
      };

      await kernel.use({
        name: 'mock-nobatch-app-plugin',
        type: 'app',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('app.nobatch', appManifest);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert - sequential syncSchema should have been used
      expect(singleCalls).toContain('item');
    });
  });

  describe('Cold-Start Metadata Restoration', () => {
    // [#21516] A project kernel (environmentId set) gets the stored-metadata
    // family from MetadataPlugin, which these cases do not compose. Register it
    // the way that plugin does — through the manifest service, after the engine
    // plugin's init — so the engine resolves `sys_metadata` and the reads below
    // reach the driver. The engine refuses a name its registry does not hold.
    const metadataFamilyRegistrar = {
      name: 'test.metadata-family',
      type: 'standard',
      version: '1.0.0',
      dependencies: ['com.objectstack.engine.objectql'],
      init: async (ctx: any) => {
        ctx.getService('manifest').register({
          id: 'com.objectstack.metadata-objects',
          name: 'Metadata Platform Objects',
          version: '1.0.0',
          type: 'plugin',
          scope: 'system',
          objects: [SysMetadataObject, SysMetadataHistoryObject, SysMetadataCommitObject, SysMetadataAuditObject],
        });
      },
    };

    it('should restore metadata from sys_metadata via protocol.loadMetaFromDb on start', async () => {
      // Arrange — a driver whose find() returns persisted metadata records
      const findCalls: Array<{ object: string; query: any }> = [];
      const mockDriver = {
        name: 'restore-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async (object: string, query: any) => {
          findCalls.push({ object, query });
          if (object === 'sys_metadata') {
            return [
              {
                id: '1',
                type: 'apps',
                name: 'custom_crm',
                state: 'active',
                metadata: JSON.stringify({ name: 'custom_crm', label: 'Custom CRM' }),
              },
              {
                id: '2',
                type: 'object',
                name: 'invoice',
                state: 'active',
                metadata: JSON.stringify({
                  name: 'invoice',
                  label: 'Invoice',
                  fields: { amount: { name: 'amount', label: 'Amount', type: 'number' } },
                }),
                packageId: 'user_pkg',
              },
            ];
          }
          return [];
        },
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async () => {},
      };

      await kernel.use({
        name: 'mock-restore-driver',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.restore', mockDriver);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert — sys_metadata should have been queried
      const metaQuery = findCalls.find((c) => c.object === 'sys_metadata');
      expect(metaQuery).toBeDefined();
      expect(metaQuery!.query.where).toEqual({ state: 'active' });

      // Assert — items should be restored into the registry
      const registry = (kernel.getService('objectql') as any).registry;
      // [#16702] `_provenance: 'org'` is the SERVER's own sentence about every
      // `sys_metadata` row, stated by the shared hydrator — the same one the
      // `object` branch has always made. Kept as an exact-shape assertion so an
      // UNEXPECTED extra key on a restored app still reds this pin.
      expect(registry.getAllApps()).toContainEqual({
        name: 'custom_crm',
        label: 'Custom CRM',
        _provenance: 'org',
      });
    });

    // A driver that serves one runtime-created object (with inline fields)
    // from sys_metadata — models an isolated, proxy-free project kernel.
    const makeLocalMetadataDriver = (findCalls: Array<{ object: string; query?: any }>) => ({
      name: 'local-meta-driver',
      version: '1.0.0',
      connect: async () => {},
      disconnect: async () => {},
      find: async (object: string, query?: any) => {
        findCalls.push({ object, query });
        if (object === 'sys_metadata') {
          // Honour a type filter (the authored-hook resync queries
          // type='hook'); the object-hydration path queries without one.
          const typeFilter = query?.where?.type;
          if (typeFilter !== undefined && typeFilter !== 'object') return [];
          return [
            {
              id: '1',
              type: 'object',
              name: 'product',
              state: 'active',
              metadata: JSON.stringify({
                name: 'product',
                label: 'Product',
                fields: { sku: { name: 'sku', label: 'SKU', type: 'text' } },
              }),
              packageId: 'inventory_pkg',
            },
          ];
        }
        return [];
      },
      findOne: async () => null,
      create: async (_o: string, d: any) => d,
      update: async (_o: string, _i: any, d: any) => d,
      delete: async () => true,
      syncSchema: async () => {},
    });

    it('does NOT hydrate a project kernel (environmentId set) without the opt-in', async () => {
      // Default behavior: a project kernel sources metadata from the artifact /
      // control-plane proxy, so boot must not hydrate OBJECTS from a local
      // sys_metadata. The only permitted boot reads are the runtime-authored
      // re-syncs: hooks (#2588, type='hook') and actions (#2605 —
      // type='action' plus type='object' rows scanned ONLY to extract their
      // embedded `actions[]`), and the one read behind the boot notice for
      // knowledge sources no knowledge service loads (#37304,
      // type='knowledge_source'). [#46671] And the one read that answers the
      // type lists of a boot (`activeRowsOfBoot`), whose rows go only to a
      // list that asks. [#47834] And the one that lists the saved objects and
      // object extensions this kernel leaves unread, by address only, so no log
      // or command calls their columns undeclared (`savedRowsNotRead`). None
      // registers objects — the registry assertion below pins that.
      const findCalls: Array<{ object: string; query?: any }> = [];
      await kernel.use({
        name: 'mock-noopt-driver',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => ctx.registerService('driver.noopt', makeLocalMetadataDriver(findCalls)),
      });

      const plugin = new ObjectQLPlugin({ environmentId: 'env_1' });
      await kernel.use(plugin);
      await kernel.use(metadataFamilyRegistrar as any);
      await kernel.bootstrap();

      const metaReads = findCalls.filter((c) => c.object === 'sys_metadata');
      const ofEveryType = (where: unknown) => JSON.stringify(where) === JSON.stringify({ state: 'active' });
      const leftUnread = (where: any) => JSON.stringify(where?.type?.$in) === JSON.stringify(['object', 'objects', 'object_extension', 'object_extensions']);
      expect(metaReads.filter((r) => leftUnread(r.query?.where))).toHaveLength(1);
      for (const read of metaReads.filter((r) => !ofEveryType(r.query?.where) && !leftUnread(r.query?.where))) {
        expect(read.query?.where?.type).toMatch(/^(hooks?|actions?|object|knowledge_sources?|knowledgeSources)$/);
      }
      const registry = (kernel.getService('objectql') as any).registry;
      expect(registry.getObject('product')).toBeUndefined();
    });

    it('hydrates a project kernel from local sys_metadata when hydrateMetadataFromDb is set (runtime objects regain their fields)', async () => {
      // The single-env tenant runtime case: an isolated, proxy-free kernel that
      // persists its OWN sys_metadata. Objects created at runtime (here:
      // `product`, not in any boot manifest) must re-enter the registry WITH
      // their fields after a restart — otherwise registry.getObject('product')
      // is empty and the engine.find unknown-$select guard can't fire.
      const findCalls: Array<{ object: string }> = [];
      await kernel.use({
        name: 'mock-opt-driver',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => ctx.registerService('driver.opt', makeLocalMetadataDriver(findCalls)),
      });

      const plugin = new ObjectQLPlugin({ environmentId: 'env_1', hydrateMetadataFromDb: true });
      await kernel.use(plugin);
      await kernel.use(metadataFamilyRegistrar as any);
      await kernel.bootstrap();

      expect(findCalls.find((c) => c.object === 'sys_metadata')).toBeDefined();
      const registry = (kernel.getService('objectql') as any).registry;
      const product = registry.getObject('product') as any;
      expect(product).toBeDefined();
      expect(product.fields).toBeDefined();
      expect(Object.keys(product.fields)).toContain('sku');
    });

    it('should not throw when protocol.loadMetaFromDb fails (graceful degradation)', async () => {
      // Arrange — driver that throws on find('sys_metadata')
      const mockDriver = {
        name: 'failing-db-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async (object: string) => {
          if (object === 'sys_metadata') {
            throw new Error('SQLITE_ERROR: no such table: sys_metadata');
          }
          return [];
        },
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async () => {},
      };

      await kernel.use({
        name: 'mock-fail-driver',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.faildb', mockDriver);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act & Assert — should not throw
      await expect(kernel.bootstrap()).resolves.not.toThrow();
    });

    it('should restore metadata before syncRegisteredSchemas so restored objects get table sync', async () => {
      // Arrange — track the order of operations
      const operations: string[] = [];
      const mockDriver = {
        name: 'order-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async (object: string) => {
          if (object === 'sys_metadata') {
            operations.push('loadMetaFromDb');
            return [
              {
                id: '1',
                type: 'object',
                name: 'restored_obj',
                state: 'active',
                metadata: JSON.stringify({
                  name: 'restored_obj',
                  label: 'Restored Object',
                  fields: { title: { name: 'title', label: 'Title', type: 'text' } },
                }),
                packageId: 'user_pkg',
              },
            ];
          }
          return [];
        },
        findOne: async () => null,
        create: async (_o: string, d: any) => d,
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async (object: string) => {
          operations.push(`syncSchema:${object}`);
        },
      };

      await kernel.use({
        name: 'mock-order-driver',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.order', mockDriver);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);

      // Act
      await kernel.bootstrap();

      // Assert — the RESTORED object must be synced AFTER it was hydrated from
      // sys_metadata, so its table exists. (The built-in metadata-storage
      // objects — sys_metadata, … — are registered up-front by ObjectQLPlugin
      // and synced in the FIRST pass, i.e. before loadMetaFromDb; only the
      // DB-restored custom objects depend on the post-hydration second pass.)
      const loadIdx = operations.indexOf('loadMetaFromDb');
      expect(loadIdx).toBeGreaterThanOrEqual(0);

      const restoredSyncIdx = operations.indexOf('syncSchema:restored_obj');
      expect(restoredSyncIdx).toBeGreaterThan(loadIdx);
    });
  });

  describe('Audit Hook Field Awareness', () => {
    /**
     * Regression: the built-in `sys_stamp_audit_insert` hook used to
     * blindly stamp `created_by`/`updated_by`/`tenant_id` on every insert,
     * which produced `SQLITE_ERROR: table X has no column named created_by`
     * when the object schema did not declare those audit fields. The hook
     * must only stamp values for fields the user has explicitly declared.
     */
    it('should NOT stamp created_by/updated_by/tenant_id when the schema does not declare them', async () => {
      const captured: Record<string, any>[] = [];
      const mockDriver = {
        name: 'capture-driver',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => {
          captured.push({ ...d });
          return { id: 'rec-1', ...d };
        },
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async () => {},
      };

      await kernel.use({
        name: 'capture-driver-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.capture', mockDriver);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);
      await kernel.bootstrap();

      const objectql = kernel.getService('objectql') as any;
      // Opt out of auto-injected system fields so the schema authentically
      // does NOT declare created_by/updated_by/tenant_id — exercising the
      // original regression guard. (Without `systemFields:false` the
      // registry auto-injects audit fields and the hook correctly stamps
      // them; that's covered by the sibling test below.)
      const lite: ObjectSchema = {
        name: 'lite_lead',
        label: 'Lite Lead',
        datasource: 'capture-driver',
        systemFields: false,
        fields: {
          first_name: { name: 'first_name', label: 'First Name', type: 'text' },
        },
      } as any;
      objectql.registry.registerObject(lite, 'test', 'test');

      await objectql.insert(
        'lite_lead',
        { first_name: 'xxx' },
        { context: { userId: 'user-1', tenantId: 'org-1' } },
      );

      expect(captured.length).toBe(1);
      const row = captured[0];
      expect(row.first_name).toBe('xxx');
      expect(row).not.toHaveProperty('created_by');
      expect(row).not.toHaveProperty('updated_by');
      expect(row).not.toHaveProperty('tenant_id');
      expect(row.created_at).toBeTruthy();
      expect(row.updated_at).toBeTruthy();
    });

    it('should stamp created_by/updated_by/tenant_id when the schema declares them', async () => {
      const captured: Record<string, any>[] = [];
      const mockDriver = {
        name: 'capture-driver-2',
        version: '1.0.0',
        connect: async () => {},
        disconnect: async () => {},
        find: async () => [],
        findOne: async () => null,
        create: async (_o: string, d: any) => {
          captured.push({ ...d });
          return { id: 'rec-1', ...d };
        },
        update: async (_o: string, _i: any, d: any) => d,
        delete: async () => true,
        syncSchema: async () => {},
      };

      await kernel.use({
        name: 'capture-driver-2-plugin',
        type: 'driver',
        version: '1.0.0',
        init: async (ctx) => {
          ctx.registerService('driver.capture-driver-2', mockDriver);
        },
      });

      const plugin = new ObjectQLPlugin();
      await kernel.use(plugin);
      await kernel.bootstrap();

      const objectql = kernel.getService('objectql') as any;
      const audited: ObjectSchema = {
        name: 'audited_obj',
        label: 'Audited Obj',
        datasource: 'capture-driver-2',
        fields: {
          name: { name: 'name', label: 'Name', type: 'text' },
          created_by: { name: 'created_by', label: 'Created By', type: 'text' },
          updated_by: { name: 'updated_by', label: 'Updated By', type: 'text' },
          tenant_id: { name: 'tenant_id', label: 'Tenant', type: 'text' },
        },
      };
      objectql.registry.registerObject(audited, 'test', 'test');

      await objectql.insert(
        'audited_obj',
        { name: 'a' },
        { context: { userId: 'user-42', tenantId: 'org-7' } },
      );

      expect(captured.length).toBe(1);
      const row = captured[0];
      expect(row.created_by).toBe('user-42');
      expect(row.updated_by).toBe('user-42');
      expect(row.tenant_id).toBe('org-7');
    });
  });

  // #2948 — static `readonly:true` fields must not be writable via a
  // NON-system UPDATE. The strip is caller-supplied-only, so server stamps
  // (updated_by) written by the audit hook survive; system context is exempt.
  describe('Static readonly write enforcement on UPDATE (#2948)', () => {
    async function bootWithCapture() {
      const updates: Record<string, any>[] = [];
      const mockDriver = {
        name: 'ro-capture', version: '1.0.0',
        connect: async () => {}, disconnect: async () => {},
        find: async () => [],
        // [#7867] The by-id update path reads its target row before it writes;
        // `findOne: async () => null` would make this double looser than the
        // producer and every case below would die at the not-found gate instead
        // of reaching the strip it measures.
        findOne: async (_o: string, ast: any) => {
          const id = ast?.where?.id;
          return id === undefined || id === null ? null : { id, name: 'stored' };
        },
        create: async (_o: string, d: any) => ({ id: 'rec-1', ...d }),
        update: async (_o: string, _i: any, d: any) => { updates.push({ ...d }); return { id: _i, ...d }; },
        delete: async () => true, syncSchema: async () => {},
      };
      await kernel.use({
        name: 'ro-capture-plugin', type: 'driver', version: '1.0.0',
        init: async (ctx) => { ctx.registerService('driver.ro-capture', mockDriver); },
      });
      await kernel.use(new ObjectQLPlugin());
      await kernel.bootstrap();
      const objectql = kernel.getService('objectql') as any;
      const obj: ObjectSchema = {
        name: 'ro_obj', label: 'RO Obj', datasource: 'ro-capture',
        fields: {
          name: { name: 'name', label: 'Name', type: 'text' },
          // a statically read-only business column (e.g. a provenance stamp)
          locked: { name: 'locked', label: 'Locked', type: 'text', readonly: true } as any,
          updated_by: { name: 'updated_by', label: 'Updated By', type: 'text', readonly: true } as any,
        },
      };
      objectql.registry.registerObject(obj, 'test', 'test');
      return { objectql, updates };
    }

    it('drops a user-context write to a static readonly field, but keeps the server updated_by stamp', async () => {
      const { objectql, updates } = await bootWithCapture();
      await objectql.update(
        'ro_obj',
        { id: 'rec-1', name: 'new-name', locked: 'attacker-value' },
        { context: { userId: 'user-9', tenantId: 'org-1' } },
      );
      expect(updates.length).toBe(1);
      const data = updates[0];
      expect(data.name).toBe('new-name');           // editable field written
      expect(data).not.toHaveProperty('locked');    // readonly forge stripped
      expect(data.updated_by).toBe('user-9');        // server stamp survived
    });

    it('ALLOWS a system-context write to the same static readonly field', async () => {
      const { objectql, updates } = await bootWithCapture();
      await objectql.update(
        'ro_obj',
        { id: 'rec-1', locked: 'legitimate-migration-value' },
        { context: { isSystem: true } },
      );
      expect(updates.length).toBe(1);
      expect(updates[0].locked).toBe('legitimate-migration-value');
    });
  });

  // #3493 — an opt-in "historical" import (context.preserveAudit) reinstates the
  // ORIGINAL timeline on UPDATE: the audit hook keeps a client-supplied
  // updated_at/updated_by (instead of stamping now/importer), and the readonly
  // strip admits the audit family + author-declared business readonly fields
  // (closed_at) instead of dropping them. A normal write (no flag) still stamps
  // and strips. (The driver's own updated_at force-stamp is covered separately in
  // driver-sql's timestamp-format test — this mock driver echoes the data.)
  describe('preserveAudit — historical import keeps the original timeline on UPDATE (#3493)', () => {
    async function bootHistorical() {
      const updates: Record<string, any>[] = [];
      const mockDriver = {
        name: 'hist-capture', version: '1.0.0',
        connect: async () => {}, disconnect: async () => {},
        find: async () => [],
        // [#7867] The by-id update path reads its target row before it writes;
        // `findOne: async () => null` would make this double looser than the
        // producer and every case below would die at the not-found gate instead
        // of reaching the strip it measures.
        findOne: async (_o: string, ast: any) => {
          const id = ast?.where?.id;
          return id === undefined || id === null ? null : { id, name: 'stored' };
        },
        create: async (_o: string, d: any) => ({ id: 'rec-1', ...d }),
        update: async (_o: string, _i: any, d: any) => { updates.push({ ...d }); return { id: _i, ...d }; },
        delete: async () => true, syncSchema: async () => {},
      };
      await kernel.use({
        name: 'hist-capture-plugin', type: 'driver', version: '1.0.0',
        init: async (ctx) => { ctx.registerService('driver.hist-capture', mockDriver); },
      });
      await kernel.use(new ObjectQLPlugin());
      await kernel.bootstrap();
      const objectql = kernel.getService('objectql') as any;
      const obj: ObjectSchema = {
        name: 'ticket_obj', label: 'Ticket', datasource: 'hist-capture',
        fields: {
          name: { name: 'name', label: 'Name', type: 'text' },
          updated_by: { name: 'updated_by', label: 'Updated By', type: 'text', readonly: true } as any,
          // author-declared business readonly field — a case's close time
          closed_at: { name: 'closed_at', label: 'Closed At', type: 'datetime', readonly: true } as any,
        },
      };
      objectql.registry.registerObject(obj, 'test', 'test');
      return { objectql, updates };
    }

    it('KEEPS a supplied updated_at / updated_by / closed_at under preserveAudit', async () => {
      const { objectql, updates } = await bootHistorical();
      const ts = '2021-03-01T09:00:00.000Z';
      await objectql.update(
        'ticket_obj',
        { id: 'rec-1', name: 'B', updated_at: ts, updated_by: 'u_original', closed_at: ts },
        { context: { userId: 'u_import', preserveAudit: true } },
      );
      expect(updates.length).toBe(1);
      const data = updates[0];
      expect(data.name).toBe('B');
      expect(data.updated_at).toBe(ts);        // hook kept client value (not "now")
      expect(data.updated_by).toBe('u_original'); // hook kept client value (not importer)
      expect(data.closed_at).toBe(ts);          // business readonly reinstated, not stripped
    });

    it('a normal update (no preserveAudit) still overwrites updated_by and strips closed_at', async () => {
      const { objectql, updates } = await bootHistorical();
      await objectql.update(
        'ticket_obj',
        { id: 'rec-1', name: 'B', closed_at: '2021-03-01T09:00:00.000Z' },
        { context: { userId: 'u_import' } },
      );
      expect(updates.length).toBe(1);
      const data = updates[0];
      expect(data.name).toBe('B');
      expect(data.updated_by).toBe('u_import');   // server-stamped to the actor
      expect(data).not.toHaveProperty('closed_at'); // readonly business field stripped
    });
  });

  // #3042 — conditional `readonlyWhen` must be enforced on the BULK
  // (updateMany) path too, not only the single-id path. The bulk strip reads
  // the matched rows' prior state and drops a field locked in ≥1 of them.
  describe('readonlyWhen write enforcement on multi-row UPDATE (#3042)', () => {
    async function bootWithBulkCapture(priorRows: Record<string, any>[]) {
      const bulkUpdates: Record<string, any>[] = [];
      let findAst: any = null;
      const mockDriver = {
        name: 'rw-capture', version: '1.0.0',
        connect: async () => {}, disconnect: async () => {},
        find: async (_o: string, ast: any) => { findAst = ast; return priorRows; },
        findOne: async () => null,
        create: async (_o: string, d: any) => ({ id: 'rec-1', ...d }),
        update: async (_o: string, _i: any, d: any) => ({ id: _i, ...d }),
        // [#16231] `IDataDriver.updateMany` declares `Promise<number>` — the
        // affected-row count a predicate write resolves. This double answered an
        // ARRAY of rows, a shape no driver produces and one the engine used to
        // hand straight out under `Promise<any>`; the assertions here read the
        // captured payload, never the return, so the drift was invisible.
        updateMany: async (_o: string, _ast: any, d: any) => { bulkUpdates.push({ ...d }); return 1; },
        delete: async () => true, syncSchema: async () => {},
      };
      await kernel.use({
        name: 'rw-capture-plugin', type: 'driver', version: '1.0.0',
        init: async (ctx) => { ctx.registerService('driver.rw-capture', mockDriver); },
      });
      await kernel.use(new ObjectQLPlugin());
      await kernel.bootstrap();
      const objectql = kernel.getService('objectql') as any;
      const obj: ObjectSchema = {
        name: 'rw_obj', label: 'RW Obj', datasource: 'rw-capture',
        fields: {
          status: { name: 'status', label: 'Status', type: 'text' },
          note: { name: 'note', label: 'Note', type: 'text' },
          // locked once the row is paid (conditional, per-row)
          tax_rate: { name: 'tax_rate', label: 'Tax Rate', type: 'number', readonlyWhen: "record.status == 'paid'" } as any,
        },
      };
      objectql.registry.registerObject(obj, 'test', 'test');
      return { objectql, bulkUpdates, getFindAst: () => findAst };
    }

    it('drops a readonlyWhen field locked in ≥1 matched row, but keeps a sibling editable field', async () => {
      // Match set: one draft (unlocked) + one paid (locked). The bulk payload
      // cannot diverge per row, so tax_rate is fail-safe-dropped for the batch.
      const { objectql, bulkUpdates, getFindAst } = await bootWithBulkCapture([
        { id: 'a', status: 'draft', tax_rate: 5 },
        { id: 'b', status: 'paid', tax_rate: 7 },
      ]);
      await objectql.update(
        'rw_obj',
        { tax_rate: 999, note: 'bulk edit' },
        { multi: true, where: { status: { $in: ['draft', 'paid'] } }, context: { userId: 'user-9' } },
      );
      expect(bulkUpdates.length).toBe(1);
      const data = bulkUpdates[0];
      expect(data).not.toHaveProperty('tax_rate'); // conditionally-locked forge stripped
      expect(data.note).toBe('bulk edit');          // editable sibling still written
      // the pre-read was row-scoped with the same predicate the write binds
      expect(getFindAst()?.where).toEqual({ status: { $in: ['draft', 'paid'] } });
    });

    it('KEEPS the readonlyWhen field when NO matched row locks it', async () => {
      const { objectql, bulkUpdates } = await bootWithBulkCapture([
        { id: 'a', status: 'draft', tax_rate: 5 },
        { id: 'c', status: 'sent', tax_rate: 6 },
      ]);
      await objectql.update(
        'rw_obj',
        { tax_rate: 999 },
        { multi: true, where: { status: { $in: ['draft', 'sent'] } }, context: { userId: 'user-9' } },
      );
      expect(bulkUpdates.length).toBe(1);
      expect(bulkUpdates[0].tax_rate).toBe(999); // legitimate bulk edit unaffected
    });
  });

  // #3106 — object-level validation rules, `requiredWhen` and per-option
  // `visibleWhen` must be enforced on the BULK (updateMany) path too. The
  // engine reads the matched rows once (shared with the #3042 strip) and
  // evaluates the payload against each row's prior state.
  describe('validation rule enforcement on multi-row UPDATE (#3106)', () => {
    async function bootWithValidationCapture(priorRows: Record<string, any>[], obj: ObjectSchema) {
      const bulkUpdates: Record<string, any>[] = [];
      // Count only reads of the object under test — kernel bootstrap issues
      // its own driver.find calls (sys_metadata restore, authored-hook resync).
      let findCalls = 0;
      const mockDriver = {
        name: 'vr-capture', version: '1.0.0',
        connect: async () => {}, disconnect: async () => {},
        find: async (o: string) => { if (o === obj.name) { findCalls += 1; return priorRows; } return []; },
        findOne: async () => null,
        create: async (_o: string, d: any) => ({ id: 'rec-1', ...d }),
        update: async (_o: string, _i: any, d: any) => ({ id: _i, ...d }),
        // [#16231] `IDataDriver.updateMany` declares `Promise<number>` — the
        // affected-row count a predicate write resolves. This double answered an
        // ARRAY of rows, a shape no driver produces and one the engine used to
        // hand straight out under `Promise<any>`; the assertions here read the
        // captured payload, never the return, so the drift was invisible.
        updateMany: async (_o: string, _ast: any, d: any) => { bulkUpdates.push({ ...d }); return 1; },
        delete: async () => true, syncSchema: async () => {},
      };
      await kernel.use({
        name: 'vr-capture-plugin', type: 'driver', version: '1.0.0',
        init: async (ctx) => { ctx.registerService('driver.vr-capture', mockDriver); },
      });
      await kernel.use(new ObjectQLPlugin());
      await kernel.bootstrap();
      const objectql = kernel.getService('objectql') as any;
      objectql.registry.registerObject(obj, 'test', 'test');
      return { objectql, bulkUpdates, getFindCalls: () => findCalls };
    }

    it('rejects the whole batch on a prior-free format rule (#5574: the row set IS read once)', async () => {
      const { objectql, bulkUpdates, getFindCalls } = await bootWithValidationCapture([], {
        name: 'vr_acct', label: 'VR Acct', datasource: 'vr-capture',
        // `status` is the multi-write predicate below; declared so the
        // write's undeclared-field guard passes to the format rule under test.
        // (An external-datasource object that declares a schema is judged by it
        // like any other — only a schema-less object is refused as such.)
        fields: { email: { name: 'email', label: 'Email', type: 'text' }, status: { name: 'status', label: 'Status', type: 'text' } },
        validations: [{ type: 'format', name: 'email_format', message: 'email must be a valid email', field: 'email', format: 'email' }] as any,
      });
      await expect(objectql.update(
        'vr_acct',
        { email: 'not-an-email' },
        { multi: true, where: { status: 'active' }, context: { userId: 'user-9' } },
      )).rejects.toThrow(/valid email/);
      expect(bulkUpdates.length).toBe(0); // nothing written
      // ⚠️ This asserted `0` until #5574 — "format needs no prior state", and
      // nothing else on this object demanded the rows either. It is `1` now,
      // and the extra read is not slack: this is a KERNEL, so objectql's
      // `sys_stamp_audit_update` builtin is registered on `'*'` for
      // `beforeUpdate`, and ADR-0058 Addendum II dispatches `before*` once per
      // MATCHED ROW — which cannot be done without the matched rows. The ADR
      // prices this consequence in as many words ("the demand becomes
      // effectively universal"), bounded by the D6 ceiling.
      //
      // What the pin protects is unchanged and is why the number is asserted at
      // all: ONE read, not one per row and not one per consumer. The format
      // rule still rejects the whole batch before anything is written.
      expect(getFindCalls()).toBe(1);
    });

    it('evaluates a state_machine rule per matched row: one illegal row rejects, all-legal proceeds', async () => {
      const schema: ObjectSchema = {
        name: 'vr_task', label: 'VR Task', datasource: 'vr-capture',
        fields: { status: { name: 'status', label: 'Status', type: 'text' } },
        validations: [{ type: 'state_machine', name: 'status_flow', message: 'illegal status transition', field: 'status', transitions: { pending: ['in_flight'], done: ['archived'] } }] as any,
      };
      const bad = await bootWithValidationCapture(
        [{ id: 'a', status: 'pending' }, { id: 'b', status: 'done' }],
        schema,
      );
      await expect(bad.objectql.update(
        'vr_task',
        { status: 'in_flight' },
        { multi: true, where: { status: { $in: ['pending', 'done'] } }, context: { userId: 'user-9' } },
      )).rejects.toThrow(/illegal status transition \(record b\)/);
      expect(bad.bulkUpdates.length).toBe(0);
    });

    it('accepts the batch when every matched row transitions legally', async () => {
      const schema: ObjectSchema = {
        name: 'vr_task', label: 'VR Task', datasource: 'vr-capture',
        fields: { status: { name: 'status', label: 'Status', type: 'text' } },
        validations: [{ type: 'state_machine', name: 'status_flow', message: 'illegal status transition', field: 'status', transitions: { pending: ['in_flight'], done: ['archived'] } }] as any,
      };
      const ok = await bootWithValidationCapture(
        [{ id: 'a', status: 'pending' }, { id: 'b', status: 'pending' }],
        schema,
      );
      await ok.objectql.update(
        'vr_task',
        { status: 'in_flight' },
        { multi: true, where: { status: 'pending' }, context: { userId: 'user-9' } },
      );
      expect(ok.bulkUpdates.length).toBe(1);
      expect(ok.bulkUpdates[0].status).toBe('in_flight');
    });

    it('shares ONE row fetch between the readonlyWhen strip and per-row rule evaluation', async () => {
      const { objectql, bulkUpdates, getFindCalls } = await bootWithValidationCapture(
        [{ id: 'a', status: 'draft', amount: 10, limit: 100 }],
        {
          name: 'vr_invoice', label: 'VR Invoice', datasource: 'vr-capture',
          fields: {
            status: { name: 'status', label: 'Status', type: 'text' },
            amount: { name: 'amount', label: 'Amount', type: 'number', readonlyWhen: "record.status == 'paid'" } as any,
            // [#21613] Declared: the rule reads it off the prior read, which
            // carries the declared fields only.
            limit: { name: 'limit', label: 'Limit', type: 'number' },
          },
          validations: [{ type: 'cross_field', name: 'amount_cap', message: 'amount exceeds limit', condition: 'record.amount > record.limit', fields: ['amount'] }] as any,
        },
      );
      await objectql.update(
        'vr_invoice',
        { amount: 50 },
        { multi: true, where: { status: 'draft' }, context: { userId: 'user-9' } },
      );
      expect(getFindCalls()).toBe(1);         // strip + validation share the read
      expect(bulkUpdates.length).toBe(1);
      expect(bulkUpdates[0].amount).toBe(50); // unlocked row: edit goes through
    });
  });

  // #3165 — a state_machine `initialStates` rule constrains which state a record
  // may be CREATED in, enforced end-to-end on the engine insert path (AFTER field
  // defaults). Proves the FSM entry point, not just the transition check.
  describe('state_machine initialStates enforcement on INSERT (#3165)', () => {
    async function bootInsert() {
      const inserts: Record<string, any>[] = [];
      const mockDriver = {
        name: 'sm-capture', version: '1.0.0',
        connect: async () => {}, disconnect: async () => {},
        find: async () => [], findOne: async () => null,
        create: async (_o: string, d: any) => { inserts.push({ ...d }); return { id: 'rec-1', ...d }; },
        update: async (_o: string, _i: any, d: any) => ({ id: _i, ...d }),
        delete: async () => true, syncSchema: async () => {},
      };
      await kernel.use({
        name: 'sm-capture-plugin', type: 'driver', version: '1.0.0',
        init: async (ctx) => { ctx.registerService('driver.sm-capture', mockDriver); },
      });
      await kernel.use(new ObjectQLPlugin());
      await kernel.bootstrap();
      const objectql = kernel.getService('objectql') as any;
      const obj: ObjectSchema = {
        name: 'sm_request', label: 'SM Request', datasource: 'sm-capture',
        fields: {
          // approval status: a select with a draft default; readonly to users.
          approval_status: { name: 'approval_status', label: 'Status', type: 'select', defaultValue: 'draft' } as any,
        },
        validations: [{
          type: 'state_machine', name: 'approval_flow', message: 'A request must start as draft.',
          field: 'approval_status', initialStates: ['draft'],
          transitions: { draft: ['pending'], pending: ['approved', 'rejected'] },
        }] as any,
      };
      objectql.registry.registerObject(obj, 'test', 'test');
      return { objectql, inserts };
    }

    it('rejects a create born mid-flow (approval_status: approved)', async () => {
      const { objectql, inserts } = await bootInsert();
      await expect(objectql.insert(
        'sm_request',
        { approval_status: 'approved' },
        { context: { userId: 'user-9' } },
      )).rejects.toThrow(/must start as draft/);
      expect(inserts.length).toBe(0); // nothing written
    });

    it('accepts a create in the declared initial state, and the defaulted value passes', async () => {
      const { objectql, inserts } = await bootInsert();
      await objectql.insert('sm_request', { approval_status: 'draft' }, { context: { userId: 'user-9' } });
      // Omitted → defaultValue 'draft' is applied before validation and passes.
      await objectql.insert('sm_request', {}, { context: { userId: 'user-9' } });
      expect(inserts.length).toBe(2);
      expect(inserts.map((r) => r.approval_status)).toEqual(['draft', 'draft']);
    });
  });

  // Marketplace-installed template packages register through the `manifest`
  // service AFTER `start()` ran the one-shot SchemaRegistry→metadata bridge
  // (install and ledger rehydrate both happen on `kernel:ready` or an HTTP
  // request), so their objects used to land in the ObjectQL registry only —
  // invisible to every IMetadataService consumer (AI describe_object, Studio
  // object lists, metadata.listObjects; only the seed loader grew an engine
  // fallback, #3422). The manifest service now bridges each late manifest's
  // own objects incrementally.
  describe('late manifest.register bridges objects to the metadata service', () => {
    type ManifestService = { register(m: any): void | Promise<void> };

    const crmManifest = (label = 'Contact', version = '1.0.0') => ({
      id: 'com.acme.crm',
      name: 'acme_crm',
      version,
      type: 'app',
      objects: [
        {
          name: 'crm_contact',
          label,
          fields: {
            name: { name: 'name', label: 'Name', type: 'text' },
          },
        },
      ],
    });

    it('installs after bootstrap land the object in the metadata service', async () => {
      await kernel.use(new ObjectQLPlugin());
      await kernel.bootstrap();

      // Simulates marketplace install-local: register via the manifest
      // service on a fully started kernel, then read as an
      // IMetadataService consumer would.
      const manifest = kernel.getService('manifest') as ManifestService;
      await manifest.register(crmManifest());

      const metadata = kernel.getService('metadata') as any;
      const bridged = await metadata.getObject('crm_contact');
      expect(bridged).toBeDefined();
      expect(bridged.label).toBe('Contact');
      // The bridged body is the registry-resolved shape, not the raw
      // manifest fragment — provenance stamped, author fields intact.
      expect(bridged._packageId).toBe('com.acme.crm');
      expect(bridged.fields?.name?.type).toBe('text');
      const listed = await metadata.listObjects();
      expect(listed.some((o: any) => o?.name === 'crm_contact')).toBe(true);
    });

    it('re-installing the same package refreshes its bridged copy (hot upgrade)', async () => {
      await kernel.use(new ObjectQLPlugin());
      await kernel.bootstrap();
      const manifest = kernel.getService('manifest') as ManifestService;

      await manifest.register(crmManifest('Contact', '1.0.0'));
      await manifest.register(crmManifest('Contact v2', '2.0.0'));

      const metadata = kernel.getService('metadata') as any;
      const bridged = await metadata.getObject('crm_contact');
      expect(bridged.label).toBe('Contact v2');
    });

    it('never clobbers a same-name entry it did not bridge itself', async () => {
      await kernel.use(new ObjectQLPlugin());
      await kernel.bootstrap();

      // An authored / artifact-parsed copy: no registry `_packageId` stamp.
      const metadata = kernel.getService('metadata') as any;
      await metadata.register('object', 'crm_contact', {
        name: 'crm_contact',
        label: 'Authored Contact',
      });

      const manifest = kernel.getService('manifest') as ManifestService;
      await manifest.register(crmManifest('Marketplace Contact'));

      const kept = await metadata.getObject('crm_contact');
      expect(kept.label).toBe('Authored Contact');
    });

    it('bridges late installs on project kernels too (`os dev` passes environmentId)', async () => {
      // `os dev` boots the kernel with environmentId 'env_local', so the
      // one-shot startup bridge is (correctly) skipped there — but the
      // per-manifest bridge must still arm, or marketplace install-local
      // (whose primary home IS `os dev`) never reaches the metadata
      // service. Unlike the one-shot bridge, bridging one just-registered
      // package cannot leak sibling-project objects, so the environmentId
      // gate does not apply to it.
      await kernel.use(new ObjectQLPlugin({ environmentId: 'env_local' }));
      await kernel.bootstrap();

      const manifest = kernel.getService('manifest') as ManifestService;
      await manifest.register(crmManifest());

      const metadata = kernel.getService('metadata') as any;
      const bridged = await metadata.getObject('crm_contact');
      expect(bridged).toBeDefined();
      expect(bridged.label).toBe('Contact');
    });

    // [#24182] An extender's bridge rewrites the OWNER's copy with the merged
    // body; withdrawing the extender must put the owner's definition back, or
    // `GET /meta/object/NAME` (which reads the copy first) keeps serving the
    // withdrawn field until a restart.
    describe('withdrawing an extender restores the owner\'s copy', () => {
      type WithdrawingManifestService = ManifestService & { restoreExtendedObjectCopies(id: string): Promise<void> };
      const extenderManifest = () => ({
        id: 'com.acme.crmext',
        name: 'acme_crmext',
        version: '1.0.0',
        type: 'app',
        objectExtensions: [
          { extend: 'crm_contact', fields: { ext_score: { name: 'ext_score', label: 'Score', type: 'number' } } },
        ],
      });

      async function installBoth() {
        await kernel.use(new ObjectQLPlugin());
        await kernel.bootstrap();
        const manifest = kernel.getService('manifest') as WithdrawingManifestService;
        await manifest.register(crmManifest());
        await manifest.register(extenderManifest());
        const metadata = kernel.getService<IMetadataService>('metadata');
        const registry = kernel.getService<ObjectQL>('objectql').registry;
        // Identity: the extender's bridge rewrote the owner's copy.
        const extended = await metadata.getObject('crm_contact') as any;
        expect(extended._packageId).toBe('com.acme.crm');
        expect(Object.keys(extended.fields)).toEqual(expect.arrayContaining(['name', 'ext_score']));
        return { manifest, metadata, registry };
      }

      it('serves the owner\'s body without the withdrawn field, its own fields kept', async () => {
        const { manifest, metadata, registry } = await installBoth();

        registry.uninstallPackage('com.acme.crmext');
        // The registry already serves the owner's body; only the copy lags.
        expect(Object.keys(registry.getObject('crm_contact')!.fields ?? {})).not.toContain('ext_score');
        await manifest.restoreExtendedObjectCopies('com.acme.crmext');

        const restored = await metadata.getObject('crm_contact') as any;
        expect(restored._packageId).toBe('com.acme.crm');
        expect(restored.label).toBe('Contact');
        // The registry's own body, field for field (its injected system fields
        // included): the owner's `name` kept, the extension's `ext_score` gone.
        expect(Object.keys(restored.fields)).toEqual(Object.keys(registry.getObject('crm_contact')!.fields ?? {}));
        expect(Object.keys(restored.fields)).toContain('name');
        expect(Object.keys(restored.fields)).not.toContain('ext_score');
      });

      it('CONTROL: a package the registry still holds is not withdrawn — the copy keeps its field', async () => {
        const { manifest, metadata } = await installBoth();

        await manifest.restoreExtendedObjectCopies('com.acme.crmext');

        expect(Object.keys(((await metadata.getObject('crm_contact')) as any).fields)).toContain('ext_score');
      });
    });

    it('boot-time registrations still flow through the one-shot startup bridge', async () => {
      await kernel.use(new ObjectQLPlugin());
      await kernel.use({
        name: 'boot-app',
        type: 'app',
        version: '1.0.0',
        dependencies: ['com.objectstack.engine.objectql'],
        init: async (ctx) => {
          ctx.getService<ManifestService>('manifest').register(crmManifest());
        },
      });
      await kernel.bootstrap();

      const metadata = kernel.getService('metadata') as any;
      expect(await metadata.getObject('crm_contact')).toBeDefined();
    });
  });
});
