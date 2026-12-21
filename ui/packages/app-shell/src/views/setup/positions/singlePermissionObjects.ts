/**
 * objectstack#42595 — the objects 「只加单项权限」 offers on a position.
 *
 * The same objects the permission-set page's 「添加对象」 offers an app's set
 * (objectstack#41801): no platform object (the reserved `sys_` / `cloud_` /
 * `ai_` namespaces, where the platform's own tables live) and not the
 * all-objects entry. A label two offered objects share is told apart by the
 * object's API name, so the admin can see which one they pick.
 */
import { hasPlatformObjectPrefix } from '@objectstack/spec/browser-safe';

export interface SinglePermissionObjectOption {
  name: string;
  label: string;
}

export function singlePermissionObjectOptions(items: unknown): SinglePermissionObjectOption[] {
  const offered = (Array.isArray(items) ? items : [])
    .filter((o): o is { name: string; label?: unknown } => !!o && typeof (o as { name?: unknown }).name === 'string')
    .filter((o) => o.name !== '*' && !hasPlatformObjectPrefix(o.name))
    .map((o) => ({ name: o.name, label: typeof o.label === 'string' && o.label.trim() ? o.label : o.name }));
  const counts = new Map<string, number>();
  for (const o of offered) counts.set(o.label, (counts.get(o.label) ?? 0) + 1);
  return offered
    .map((o) => ((counts.get(o.label) ?? 0) > 1 ? { name: o.name, label: `${o.label} (${o.name})` } : o))
    .sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name));
}
