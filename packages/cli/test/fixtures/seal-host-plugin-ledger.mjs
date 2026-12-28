// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Seals a host plugin's ledger with plugin-audit's own sealer, as a server
// would: `sealedHost()` in `src/utils/__tests__/audit-verify-host-plugin.ts`
// spawns it (#44794). It is a file here, not text in that helper, because
// `serve-audit-registration.contract.test.ts` reads every `new AuditPlugin(`
// under `src/` outside a test file as a one-shot command's, and this one runs
// the sealer on purpose.

const { ledgerPlugin } = await import(process.env.FIXTURE_PLUGIN);
const rt = await import('@objectstack/runtime');
const { PlatformObjectsPlugin } = await import('@objectstack/platform-objects/plugin');
const { AuditPlugin } = await import('@objectstack/plugin-audit');
const { LocalCryptoProvider } = await import('@objectstack/service-settings');
const stack = await rt.createStandaloneStack({
  projectRoot: process.env.FIXTURE_PROJECT,
  databaseUrl: 'file:' + process.env.FIXTURE_DB,
  skipSeedData: true,
});
const runtime = new rt.Runtime({ cluster: false });
const kernel = runtime.getKernel();
for (const plugin of stack.plugins) await kernel.use(plugin);
await kernel.use(new PlatformObjectsPlugin());
await kernel.use(ledgerPlugin());
const cryptoProvider = new LocalCryptoProvider({ mode: 'production', env: { ...process.env, OS_CRYPTO_AUTOKEY: undefined } });
const audit = new AuditPlugin({ cryptoProvider });
await kernel.use(audit);
await runtime.start();
await audit.sealer.stop(); // the pass runs here, not on the loop's clock
const ledger = process.env.FIXTURE_LEDGER;
const H = 3600000;
const settled = Math.floor(Date.now() / H) * H - 3 * H;
const at = (minute) => new Date(settled + minute * 60000).toISOString();
await kernel.getService('objectql').getDriverForObject(ledger).knex(ledger).insert([
  { id: 'p1', created_at: at(1), tenant_id: 'org_p', action: 'ask', payload: 'one' },
  { id: 'p2', created_at: at(2), tenant_id: 'org_p', action: 'ask', payload: 'two' },
  { id: 'p3', created_at: at(3), tenant_id: 'org_p', action: 'ask', payload: 'three' },
]);
const checkpoints = await audit.sealer.runPass();
await kernel.shutdown();
process.stderr.write('[fixture] sealed ' + JSON.stringify({ checkpoints }) + '\n');
process.exit(0);
