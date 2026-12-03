export type CompanionBinding = { model: File; reference: string; file: File };

const packageRoots = new WeakMap<File, string>();
const companionBindings = new WeakMap<File, Map<string, CompanionBinding>>();
const repairOnlyFiles = new WeakSet<File>();

const referenceKey = (value: string) => value.replaceAll("\\", "/").normalize("NFC").toLowerCase();
const unsafeRelativePath = /^(?:\/|[a-z][a-z\d+.-]*:)|[\x00-\x1f\x7f]/i;

export function relativePath(file: File) {
  return (file.webkitRelativePath || file.name).replaceAll("\\", "/");
}

function relativeDir(file: File) {
  const path = relativePath(file);
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

export function isRepairOnlyFile(file: File) {
  return repairOnlyFiles.has(file);
}

export function bindCompanion(model: File, reference: string, file: File, { repairOnly = false } = {}) {
  if (repairOnly) repairOnlyFiles.add(file);
  let bindings = companionBindings.get(model);
  if (!bindings) companionBindings.set(model, bindings = new Map());
  bindings.set(referenceKey(reference), { model, reference, file });
}

export function unbindCompanion(binding: CompanionBinding) {
  const bindings = companionBindings.get(binding.model);
  const key = referenceKey(binding.reference);
  if (bindings?.get(key) === binding) bindings.delete(key);
}

export function listCompanionBindings(files: readonly File[]): CompanionBinding[] {
  const members = new Set(files);
  const result: CompanionBinding[] = [];
  for (const model of members) {
    for (const binding of companionBindings.get(model)?.values() ?? []) {
      if (members.has(binding.file)) result.push(binding);
    }
  }
  return result;
}

export function normalizeAssetPath(path: string): string | null {
  const normalized = path.replaceAll("\\", "/").normalize("NFC");
  if (unsafeRelativePath.test(normalized)) return null;
  const parts: string[] = [];
  for (const part of normalized.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

/** The same local reference is used in preflight and in GLTFLoader's URL modifier. */
export function localGltfReference(uri: string): string | null {
  if (/^(?:blob:|data:|https?:|\/\/)/i.test(uri)) return null;
  let [path] = uri.split(/[?#]/, 1);
  try { path = decodeURIComponent(path); } catch { /* Use the literal path, without the URL suffix. */ }
  // The loader also prefixes its resource path ("./") before calling the modifier.
  return path.replace(/^(?:\.\/)+/, "");
}

function decodeFilenameAlias(reference: string): string | undefined {
  if (!reference.includes("%")) return undefined;
  const parts = reference.split("/");
  try {
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part.includes("%")) continue;
      const decoded = decodeURIComponent(part);
      // A filename alias cannot introduce a new directory or traversal segment.
      if (decoded === "." || decoded === ".." || /[/\\]/.test(decoded)) return undefined;
      parts[i] = decoded;
    }
  } catch {
    return undefined;
  }
  const decoded = parts.join("/");
  return unsafeRelativePath.test(decoded) ? undefined : decoded;
}

export function withAssetPath(file: File, path: string, root?: string) {
  Object.defineProperty(file, "webkitRelativePath", { value: path, configurable: true });
  if (root) packageRoots.set(file, root);
  return file;
}

export function createCompanionIndex(files: readonly File[]) {
  const members = new Set(files);
  const byPath = new Map<string, File[]>(), byName = new Map<string, File[]>();
  function add(map: Map<string, File[]>, key: string, f: File) {
    const list = map.get(key); if (list) list.push(f); else map.set(key, [f]);
  }
  for (const f of members) {
    // A repair remains eligible for its explicit binding, but is never an automatic candidate.
    if (isRepairOnlyFile(f)) continue;
    const path = normalizeAssetPath(relativePath(f));
    if (path) add(byPath, path.toLowerCase(), f);
    add(byName, referenceKey(f.name), f);
  }
  return (model: File, reference: string) => {
    const bound = companionBindings.get(model)?.get(referenceKey(reference))?.file;
    if (bound && members.has(bound)) return { matches: [bound], fallback: false };
    const referencePath = reference.replaceAll("\\", "/");
    const isMmd = /\.(?:pmd|pmx)$/i.test(model.name);
    if (isMmd && unsafeRelativePath.test(referencePath)) return { matches: [], fallback: false };
    const directory = relativeDir(model);
    const root = packageRoots.get(model);
    const targetPath = (path: string) => normalizeAssetPath(`${directory ? `${directory}/` : ""}${path}`)?.toLowerCase();
    const target = targetPath(referencePath);
    if (!target || (root && !target.startsWith(`${referenceKey(root)}/`))) return { matches: [], fallback: false };
    const exact = byPath.get(target) ?? [];
    const samePackage = (f: File) => !root || packageRoots.get(f) === root;
    const local = exact.filter(samePackage);
    if (local.length) return { matches: local, fallback: false };
    const loose = exact.filter(f => !packageRoots.has(f));
    if (loose.length) return { matches: loose, fallback: false };
    const basenameMatches = (path: string) => byName.get(referenceKey(path.split("/").at(-1)!)) ?? [];
    const literal = basenameMatches(referencePath).filter(samePackage);
    if (literal.length || !isMmd) return { matches: literal, fallback: true };

    const alias = decodeFilenameAlias(referencePath);
    const aliasTarget = alias && targetPath(alias);
    const folder = directory.split("/", 1)[0].normalize("NFC");
    if (!alias || !aliasTarget || (folder && !aliasTarget.startsWith(`${referenceKey(folder)}/`))) {
      return { matches: [], fallback: true };
    }
    // ZIP membership is explicit; folder imports include their top-level directory.
    const sameAliasPackage = root ? samePackage : (f: File) => !packageRoots.has(f) &&
      relativeDir(f).split("/", 1)[0].normalize("NFC") === folder;
    const aliases = (byPath.get(aliasTarget) ?? []).filter(sameAliasPackage);
    if (aliases.length) return { matches: aliases, fallback: false };
    return { matches: basenameMatches(alias).filter(sameAliasPackage), fallback: true };
  };
}

export function resolveCompanion(model: File, reference: string, files: readonly File[]) {
  return createCompanionIndex(files)(model, reference);
}

export function mergeAssetFiles(previous: readonly File[], incoming: readonly File[]) {
  const files = [...previous];
  const accepted: File[] = [];
  const paths = new Map(previous.filter(file => !isRepairOnlyFile(file))
    .map((file) => [normalizeAssetPath(relativePath(file))?.toLowerCase(), file]));
  const conflicts: string[] = [];
  for (const file of incoming) {
    if (isRepairOnlyFile(file)) continue;
    const path = normalizeAssetPath(relativePath(file));
    if (!path) { conflicts.push(relativePath(file)); continue; }
    const key = path.toLowerCase();
    if (paths.has(key)) {
      if (paths.get(key) !== file) conflicts.push(path);
      continue;
    }
    paths.set(key, file);
    files.push(file);
    accepted.push(file);
  }
  return { files, conflicts, accepted };
}
