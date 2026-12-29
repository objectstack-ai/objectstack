import { load } from './load.mts';
import { execSync } from 'node:child_process';
const WT = '/home/user/objectstack-issue-46300';
export async function platform() {
  const files = execSync(`cd ${WT} && git grep -lE "ObjectSchema\\.create" -- 'packages/platform-objects/src/**' 'packages/plugins/*/src/**' 'packages/services/*/src/**' 'packages/apps/*/src/**' 'packages/metadata-core/src/**' 'packages/cloud-connection/src/**' ':!*.test.ts' ':!**/__tests__/**' ':!**/test/**'`).toString().trim().split('\n');
  const objects = new Map(); const failed = [];
  for (const [i, f] of files.entries()) {
    try { const { mod } = await load(`${WT}/${f}`, `p${i}`);
      const take = (v) => { if (v && typeof v === 'object' && typeof v.name === 'string' && v.fields && typeof v.fields === 'object' && !Array.isArray(v.fields) && !objects.has(v.name)) objects.set(v.name, v); };
      for (const k of Object.keys(mod)) { try { const v = mod[k]; Array.isArray(v) ? v.forEach(take) : take(v); } catch {} }
    } catch (e) { failed.push([f, String(e.message).slice(0, 160)]); } }
  const { mod } = await load(`${WT}/packages/plugins/plugin-security/src/objects/default-permission-sets.ts`, 'defsets');
  return { objects: [...objects.values()], permissions: mod.defaultPermissionSets, files: files.length, failed };
}
