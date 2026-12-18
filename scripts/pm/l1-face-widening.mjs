/**
 * l1-face-widening — the diff against a `Clause-②: no` line: what the patch text alone can show widened a
 * published surface (#40445). A sibling of `l1-face.mjs`, which imports it for its declarations item and its
 * self-test; nothing here reads the network.
 */

/** The directories from a path's own up to the root (`''`), deepest first. */
export function dirsUp(path) {
  const parts = String(path).split('/').slice(0, -1);
  const out = [];
  for (let k = parts.length; k >= 0; k--) out.push(parts.slice(0, k).join('/'));
  return out;
}

// ---------------------------------------------------------------------------
// The diff against a `Clause-②: no` line — what the patch text alone can show widened a published surface
// ---------------------------------------------------------------------------

/**
 * The `@object-ui/i18n` pack catalogues: an added key line in one is a new pack key. Two homes — the language packs
 * (`src/locales/<tag>.ts`) and the lazy namespaces' partial packs (`src/namespaces/<ns>/<tag>.ts`, published through
 * the `./namespaces/*` exports and merged into the same `TranslationKeys` face). Any `<ns>` directory reads, so a new
 * namespace needs no edit here; a namespace's `index.ts` (its loader, an entry read for exports) and a module at the
 * `namespaces/` root (the `packNamespace.ts` runtime) are no catalogue. The same holds in `locales/`: `index.ts` (the
 * all-packs door), `registry.ts` (the lazy loaders, whose `'zh-Hans': () => import(…)` lines read as keys) and `rtl.ts`
 * (text direction) are no catalogue — each is still a `./locales/*` entry, read for exports.
 */
export const I18N_LOCALE_FILE = /^ui\/packages\/i18n\/src\/(?:locales\/(?!(?:index|registry|rtl)\.ts$)[^/]+|namespaces\/[^/]+\/(?!index\.ts$)[^/]+)\.ts$/;
const CODE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const DECLARATION_FILE = /\.d\.[mc]?ts$/;

/** One unified-diff patch as hunks of two streams — the old side (context + removed), the new side (context + added). */
export function patchSides(patch) {
  const hunks = [];
  for (const raw of String(patch ?? '').split('\n')) {
    if (raw.startsWith('@@')) hunks.push([]);
    else if (hunks.length && !raw.startsWith('\\')) hunks.at(-1).push({ sign: raw[0] ?? ' ', text: raw.slice(1) });
  }
  return hunks.map((h) => ({ old: h.filter((l) => l.sign !== '+'), new: h.filter((l) => l.sign !== '-') }));
}

/** The names the new side's added lines carry, net of the old side's removed ones one for one (a reworded or moved line is no new name). */
function netAdded(patch, extract) {
  const added = [];
  const removed = new Map();
  for (const side of patchSides(patch)) {
    added.push(...extract(side.new, '+'));
    for (const n of extract(side.old, '-')) removed.set(n, (removed.get(n) ?? 0) + 1);
  }
  return added.filter((n) => !(removed.get(n) > 0 && removed.set(n, removed.get(n) - 1)));
}

/** The key an object-literal line opens (`key:`, `'a-b':`, `group: {`), or `null` — comments, string continuations and `::` are none. */
export function packKeyOfLine(text) {
  const m = /^\s*(?:(['"])([^'"\n]+)\1|([A-Za-z_$][\w$]*))\s*:(?!:)/.exec(text);
  return m ? (m[2] ?? m[3]) : null;
}

/** The pack keys a locale patch adds, net of the keys it removes, in order. */
export const addedPackKeys = (patch) => netAdded(patch, (stream, sign) => stream.filter((l) => l.sign === sign).map((l) => packKeyOfLine(l.text)).filter(Boolean));

const exportMembers = (inner) => inner.split(',').map((s) => s.trim().replace(/^type\s+/, '')).map((s) => /\bas\s+([\w$]+)$/.exec(s)?.[1] ?? /^[\w$]+/.exec(s)?.[0]).filter(Boolean);
const EXPORT_FORMS = [
  [/^\s*export\s+default\b/, () => ['default']],
  [/^\s*export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:const\s+enum|const|let|var|function\*?|class|type|interface|enum|namespace)\s+([A-Za-z_$][\w$]*)/, (m) => [m[1]]],
  [/^\s*export\s+\*\s+as\s+([\w$]+)/, (m) => [m[1]]],
  [/^\s*export\s+\*\s+from\s+(['"][^'"]+['"])/, (m) => [`* from ${m[1]}`]],
  [/^\s*export\s+(?:type\s+)?\{([^}]*)/, (m) => exportMembers(m[1])],
];

/** The names a side's changed lines export: the one-line forms, and the members of an `export { … }` block opened inside the hunk. */
function exportNames(stream, sign) {
  const out = [];
  let block = false;
  for (const { sign: s, text } of stream) {
    let names = [];
    if (block) {
      block = !text.includes('}');
      names = exportMembers(text.split('}')[0]);
    } else if (/^\s*export\b/.test(text)) {
      const hit = EXPORT_FORMS.map(([re, of]) => [re.exec(text), of]).find(([m]) => m);
      names = hit ? hit[1](hit[0]) : [text.trim()];
      block = /^\s*export\s+(?:type\s+)?\{[^}]*$/.test(text);
    }
    if (s === sign) out.push(...names);
  }
  return out;
}

/** The names a patch newly exports, net of the ones it removes, in order (`export { A }` → `export { A, B }` adds `B`). */
export const addedExports = (patch) => netAdded(patch, exportNames);

/**
 * The source paths a manifest's `exports` / `main` name, relative to the package: `./dist/X.js` (`.mjs`, `.cjs`) is
 * `src/X.<ts|tsx|…>`, a `*` subpath matches its run, a `src/` target is itself; any other build mapping matches nothing.
 */
export function entrySourceMatchers(manifest) {
  const targets = new Set();
  const walk = (v) => (typeof v === 'string' ? targets.add(v.replace(/^\.\//, '')) : v && typeof v === 'object' && Object.values(v).forEach(walk));
  walk(manifest?.exports);
  walk(manifest?.main);
  const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.+');
  return [...targets].filter((t) => !DECLARATION_FILE.test(t)).map((t) => {
    const dist = /^dist\/(.+)\.(?:m?js|cjs)$/.exec(t);
    if (dist) return new RegExp(`^src/${esc(dist[1])}\\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$`);
    return /^src\/.+/.test(t) && CODE_FILE.test(t) ? new RegExp(`^${esc(t)}$`) : null;
  }).filter(Boolean);
}

/**
 * What the diff adds to a published surface, from the patch text alone: `{ found: [{ kind, name, file, pkg }], unread }`
 * — a key line in an `@object-ui/i18n` locale module, a name an entry source newly exports — for a file whose nearest
 * manifest is not `private: true`. `manifestAt` is the changeset walk's memoised reader, so nothing is read twice.
 */
export function publishedWidenings(files, manifestAt) {
  const found = [];
  const unread = [];
  for (const f of files.filter((x) => x.status !== 'removed' && CODE_FILE.test(x.filename) && !DECLARATION_FILE.test(x.filename))) {
    const dir = dirsUp(f.filename).find((d) => !manifestAt(d).ok || manifestAt(d).manifest);
    const m = dir === undefined ? null : manifestAt(dir);
    if (m && !m.ok) unread.push(`${f.filename} (its manifest did not read: ${m.error})`);
    if (!m?.manifest || m.manifest.private === true) continue;
    const rel = dir ? f.filename.slice(dir.length + 1) : f.filename;
    const kinds = [I18N_LOCALE_FILE.test(f.filename) && 'pack key', entrySourceMatchers(m.manifest).some((re) => re.test(rel)) && 'export'].filter(Boolean);
    if (kinds.length && typeof f.patch !== 'string') unread.push(`${f.filename} (no \`patch\` in the file listing — too large for the API's diff)`);
    else for (const kind of kinds) for (const name of kind === 'pack key' ? addedPackKeys(f.patch) : addedExports(f.patch)) found.push({ kind, name, file: f.filename, pkg: m.manifest.name ?? dir });
  }
  return { found, unread };
}

/** The sentence for what the diff widened: the first of each kind named, the rest counted. */
export const widenSentence = (found) => ['pack key', 'export'].map((kind) => found.filter((w) => w.kind === kind)).filter((of) => of.length).map((of) => `new ${of[0].kind} \`${of[0].name}\` in ${of[0].pkg} (${of[0].file}${of.length > 1 ? `; ${of.length - 1} more in ${new Set(of.map((w) => w.file)).size} file(s)` : ''})`).join(' · ');
