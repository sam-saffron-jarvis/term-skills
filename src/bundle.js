// Native skill bundle state for term-skills. Every server interaction goes
// through ui.skills; this module never fetches and never mutates the server
// unless save is explicitly called.

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();
const MAX_FILE_BYTES = 16 << 20; // filebundle.MaxFileBytes
const MAX_REQUEST_BYTES = 50 << 20; // skillfiles.maxRequestBytes
const MAX_TREE_ENTRIES = 5000; // filebundle.MaxTreeEntries
const pendingReads = new WeakMap();

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isContent = (value) => typeof value === 'string' || value instanceof Uint8Array;
const setKey = (object, key, value) =>
  Object.defineProperty(object, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });

function conflictError(path) {
  const error = new Error(
    `"${path}" changed since it was loaded. Reload the skill to see the latest version.`,
  );
  error.code = 'conflict';
  error.status = 409;
  return error;
}

function decodeContent(content) {
  if (typeof content === 'string') {
    return content.includes('\0') ? encoder.encode(content) : content;
  }
  if (!(content instanceof Uint8Array)) {
    throw new TypeError('Skill file content must be text or bytes.');
  }
  // NUL is valid UTF-8, but a NUL byte means asset/binary data, not text.
  if (content.includes(0)) return content;
  try {
    return decoder.decode(content);
  } catch {
    return content;
  }
}

function manifestPath(files) {
  if (hasOwn(files, 'SKILL.md')) return 'SKILL.md';
  if (hasOwn(files, 'skill.md')) return 'skill.md';
  return (
    Object.keys(files).find((path) => !path.includes('/') && path.toLowerCase() === 'skill.md') ??
    null
  );
}

export function validPath(path) {
  if (
    typeof path !== 'string' ||
    !path ||
    path === '.' ||
    path.includes('\\') ||
    path.includes('\0')
  ) {
    return false;
  }
  for (let i = 0; i < path.length; i++) {
    const code = path.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = path.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return path.split('/').every((part) => part && part !== '.' && part !== '..');
}

export function validName(name) {
  return (
    typeof name === 'string' &&
    name.length >= 1 &&
    name.length <= 64 &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name) &&
    !name.includes('--')
  );
}

export async function load(api, entry) {
  const tree = await api.files(entry.name);
  const files = Object.create(null);
  const saved = Object.create(null);
  const exec = Object.create(null);
  const savedExec = Object.create(null);
  const refs = Object.create(null);
  for (const file of tree.files ?? []) {
    if (file.kind === 'directory') continue;
    const path = file.path;
    files[path] = null;
    saved[path] = null;
    exec[path] = Boolean(file.executable);
    savedExec[path] = Boolean(file.executable);
    refs[path] = file.revision ?? null;
  }
  const s = {
    ...entry,
    name: entry.name,
    editable: Boolean(entry.editable),
    source: entry.source,
    revision: tree.revision ?? null,
    fresh: false,
    files,
    saved,
    exec,
    savedExec,
    refs,
  };
  const manifest = manifestPath(files);
  if (manifest) await ensure(api, s, manifest);
  return s;
}

async function readBaseline(api, s, path) {
  const expected = s.refs[path];
  const baseExec = s.savedExec[path];
  const result = await api.read(s.name, path, { encoding: 'bytes' });
  if (!result || result.revision !== expected || s.refs[path] !== expected) {
    throw conflictError(path);
  }
  const content = decodeContent(result.content);
  const executable = Boolean(result.executable);
  if (hasOwn(s.saved, path) && s.saved[path] === null) s.saved[path] = content;
  if (hasOwn(s.savedExec, path)) s.savedExec[path] = executable;
  if (hasOwn(s.exec, path) && s.exec[path] === baseExec) s.exec[path] = executable;
  // A local edit or deletion while the read was in flight wins over the cache.
  if (hasOwn(s.files, path) && s.files[path] === null) s.files[path] = content;
  return hasOwn(s.files, path) && s.files[path] !== null ? s.files[path] : content;
}

export async function ensure(api, s, path) {
  if (!validPath(path)) throw new Error(`Invalid file path: ${JSON.stringify(path)}`);
  if (!hasOwn(s.files, path)) {
    throw new Error(`"${path}" does not exist in this skill.`);
  }
  const current = s.files[path];
  if (current !== null) {
    if (!isContent(current)) throw new TypeError(`"${path}" must contain text or bytes.`);
    return current;
  }
  if (!hasOwn(s.saved, path) || typeof s.refs[path] !== 'string') {
    throw new Error(`"${path}" has not been loaded and has no saved version to read.`);
  }
  let reads = pendingReads.get(s);
  if (!reads) pendingReads.set(s, (reads = new Map()));
  let pending = reads.get(path);
  if (!pending) {
    pending = readBaseline(api, s, path).finally(() => {
      const map = pendingReads.get(s);
      if (map?.get(path) === pending) {
        map.delete(path);
        if (!map.size) pendingReads.delete(s);
      }
    });
    reads.set(path, pending);
  }
  return pending;
}

export function createDraft(name, files = {}, exec = {}) {
  const current = Object.create(null);
  const flags = Object.create(null);
  const overrides = exec ?? {};
  for (const [path, input] of Object.entries(files ?? {})) {
    if (!validPath(path)) throw new Error(`Invalid file path: ${JSON.stringify(path)}`);
    const wrapped = input !== null && typeof input === 'object' && !(input instanceof Uint8Array);
    const content = wrapped ? input.content : input;
    if (!isContent(content)) throw new TypeError(`"${path}" must contain text or bytes.`);
    current[path] = content;
    flags[path] = Boolean(
      hasOwn(overrides, path) ? overrides[path] : wrapped ? input.executable : false,
    );
  }
  return {
    name,
    editable: true,
    source: 'user',
    revision: null,
    fresh: true,
    files: current,
    saved: Object.create(null),
    exec: flags,
    savedExec: Object.create(null),
    refs: Object.create(null),
  };
}

function sameContent(a, b) {
  if (a === b) return true;
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function changed(s) {
  const paths = new Set([...Object.keys(s.files), ...Object.keys(s.saved)]);
  const result = [];
  for (const path of paths) {
    const present = hasOwn(s.files, path);
    const baseline = hasOwn(s.saved, path);
    if (!present) {
      if (baseline) result.push(path); // absent key means deleted
    } else if (
      !baseline ||
      !sameContent(s.files[path], s.saved[path]) ||
      Boolean(s.exec[path]) !== Boolean(s.savedExec[path])
    ) {
      result.push(path);
    }
  }
  return result.sort();
}

export async function materialize(api, s) {
  const paths = Object.keys(s.files).sort();
  if (paths.length > MAX_TREE_ENTRIES) {
    throw new Error(`This skill is too large to duplicate (more than ${MAX_TREE_ENTRIES} files).`);
  }
  const draft = {};
  let requestBytes = 0;
  for (const path of paths) {
    const content = await ensure(api, s, path);
    const bytes = typeof content === 'string' ? encoder.encode(content) : content;
    if (bytes.length > MAX_FILE_BYTES) {
      throw new Error(
        `"${path}" is too large to duplicate (larger than ${MAX_FILE_BYTES >> 20} MiB). Edit it locally instead.`,
      );
    }
    // Match the base64 JSON request shape used by create/update.
    requestBytes += Math.ceil(bytes.length / 3) * 4 + encoder.encode(path).length + 64;
    if (requestBytes > MAX_REQUEST_BYTES) {
      throw new Error(
        `This skill is too large to duplicate (over the ${MAX_REQUEST_BYTES >> 20} MiB upload limit).`,
      );
    }
    setKey(draft, path, { content, executable: Boolean(s.exec[path]) });
  }
  return draft;
}

async function snapshotChanges(api, s, paths) {
  const changes = {};
  const ifMatch = {};
  const snapshot = [];
  for (const path of paths) {
    const present = hasOwn(s.files, path);
    setKey(ifMatch, path, s.refs[path] ?? null);
    if (!present) {
      setKey(changes, path, null);
      snapshot.push({ path, content: null, executable: false });
      continue;
    }
    const content = await ensure(api, s, path);
    const executable = Boolean(s.exec[path]);
    setKey(changes, path, { content, executable });
    snapshot.push({ path, content, executable });
  }
  return { changes, ifMatch, snapshot };
}

function commit(s, result, snapshot) {
  const revisions =
    result && typeof result.revisions === 'object' && result.revisions ? result.revisions : {};
  if (result && typeof result.name === 'string' && result.name) s.name = result.name;
  for (const { path, content, executable } of snapshot) {
    if (content === null) {
      delete s.saved[path];
      delete s.savedExec[path];
    } else {
      s.saved[path] = content;
      s.savedExec[path] = executable;
    }
    s.refs[path] = hasOwn(revisions, path) ? (revisions[path] ?? null) : null;
  }
  s.fresh = false;
  // Saves do not return the new tree revision; the caller reloads to get it.
  s.revision = null;
}

export async function save(api, s) {
  const paths = changed(s);
  if (s.fresh) {
    if (!paths.length) throw new Error('Add SKILL.md before saving this skill.');
    const { changes, snapshot } = await snapshotChanges(api, s, paths);
    const result = await api.create(s.name, changes);
    commit(s, result, snapshot);
    return result;
  }
  if (!paths.length) return { name: s.name, revisions: {} };
  const { changes, ifMatch, snapshot } = await snapshotChanges(api, s, paths);
  const result = await api.update(s.name, changes, { ifMatch });
  commit(s, result, snapshot);
  return result;
}
