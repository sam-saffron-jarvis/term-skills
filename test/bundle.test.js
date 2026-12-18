import test from 'node:test';
import assert from 'node:assert/strict';
import {
  load,
  ensure,
  createDraft,
  changed,
  materialize,
  save,
  validPath,
  validName,
} from '../src/bundle.js';

const encoder = new TextEncoder();
const bytes = (text) => encoder.encode(text);
const file = (path, revision, executable = false) => ({
  path,
  kind: 'file',
  size: 1,
  executable,
  revision,
});
const dir = (path) => ({ path, kind: 'directory', size: 0, executable: false });

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeApi({ tree, read, create, update } = {}) {
  const calls = { files: [], read: [], create: [], update: [] };
  const value = (handler, ...args) => (typeof handler === 'function' ? handler(...args) : handler);
  return {
    calls,
    api: {
      async files(name) {
        calls.files.push(name);
        return value(tree, name);
      },
      async read(name, path, options) {
        calls.read.push({ name, path, options });
        return value(read, name, path, options);
      },
      async create(name, files) {
        calls.create.push({ name, files });
        return value(create, name, files);
      },
      async update(name, files, options) {
        calls.update.push({ name, files, options });
        return value(update, name, files, options);
      },
    },
  };
}

test('module exports exactly the required API', async () => {
  const module = await import('../src/bundle.js');
  assert.deepEqual(Object.keys(module).sort(), [
    'changed',
    'createDraft',
    'ensure',
    'load',
    'materialize',
    'save',
    'validName',
    'validPath',
  ]);
});

test('validPath and validName enforce native bundle restrictions', () => {
  for (const path of [
    'SKILL.md',
    'scripts/run.sh',
    'a/b/c.txt',
    '.hidden',
    'dir/.env',
    'with space/and-dash.md',
    'ünïcode/文件.md',
  ]) {
    assert.equal(validPath(path), true, path);
  }
  for (const path of [
    '',
    '.',
    '..',
    '../escape',
    'a/../b',
    'a/./b',
    '/absolute',
    'trailing/',
    'a//b',
    'a\\b',
    'a\0b',
    'lone\ud800',
    null,
    undefined,
    42,
  ]) {
    assert.equal(validPath(path), false, String(path));
  }
  for (const name of ['a', 'lint', 'my-skill', 'a1-b2-c3', '0', 'a'.repeat(64)]) {
    assert.equal(validName(name), true, name);
  }
  for (const name of [
    '',
    '-lint',
    'lint-',
    'lint--skill',
    'Lint',
    'lint_skill',
    'lint skill',
    'a'.repeat(65),
    'a/b',
    null,
  ]) {
    assert.equal(validName(name), false, String(name));
  }
});

test('load reads only SKILL.md and builds null-prototype lazy maps', async () => {
  const tree = {
    revision: 'tree-1',
    files: [
      dir('scripts'),
      dir('assets'),
      file('SKILL.md', 'rev-skill'),
      file('scripts/run.sh', 'rev-run', true),
      file('notes.txt', 'rev-notes'),
      file('assets/logo.bin', 'rev-bin'),
    ],
  };
  const manifest = '\uFEFF---\nname: demo\n---\nBody\n';
  const { api, calls } = makeApi({
    tree,
    read: (name, path, options) => {
      assert.deepEqual(
        { name, path, options },
        { name: 'demo', path: 'SKILL.md', options: { encoding: 'bytes' } },
      );
      return { content: bytes(manifest), revision: 'rev-skill', executable: false };
    },
  });
  const s = await load(api, {
    name: 'demo',
    source: 'user',
    editable: true,
    description: 'Demo',
    error: 'malformed',
  });
  assert.equal(Object.getPrototypeOf(s), Object.prototype);
  for (const key of ['files', 'saved', 'exec', 'savedExec', 'refs']) {
    assert.equal(Object.getPrototypeOf(s[key]), null, `${key} prototype`);
  }
  assert.equal(s.name, 'demo');
  assert.equal(s.editable, true);
  assert.equal(s.source, 'user');
  assert.equal(s.revision, 'tree-1');
  assert.equal(s.fresh, false);
  assert.equal(s.description, 'Demo');
  assert.equal(s.error, 'malformed');
  assert.equal(calls.files.length, 1);
  assert.equal(calls.files[0], 'demo');
  assert.equal(calls.read.length, 1);
  assert.deepEqual(Object.keys(s.files).sort(), [
    'SKILL.md',
    'assets/logo.bin',
    'notes.txt',
    'scripts/run.sh',
  ]);
  assert.deepEqual(Object.keys(s.saved).sort(), Object.keys(s.files).sort());
  assert.equal(s.files['SKILL.md'], manifest);
  assert.equal(s.saved['SKILL.md'], manifest);
  for (const path of ['assets/logo.bin', 'notes.txt', 'scripts/run.sh']) {
    assert.equal(s.files[path], null);
    assert.equal(s.saved[path], null);
  }
  assert.equal(Object.hasOwn(s.files, 'scripts'), false);
  assert.equal(Object.hasOwn(s.files, 'assets'), false);
  assert.deepEqual(
    { ...s.exec },
    {
      'SKILL.md': false,
      'assets/logo.bin': false,
      'notes.txt': false,
      'scripts/run.sh': true,
    },
  );
  assert.deepEqual({ ...s.savedExec }, { ...s.exec });
  assert.deepEqual(
    { ...s.refs },
    {
      'SKILL.md': 'rev-skill',
      'assets/logo.bin': 'rev-bin',
      'notes.txt': 'rev-notes',
      'scripts/run.sh': 'rev-run',
    },
  );
});

test('load prefers SKILL.md and supports legacy manifest spelling', async () => {
  for (const [names, expected] of [
    [['skill.md', 'notes.txt'], 'skill.md'],
    [['Skill.md'], 'Skill.md'],
    [['SKILL.md', 'skill.md'], 'SKILL.md'],
  ]) {
    const { api, calls } = makeApi({
      tree: { revision: 't', files: names.map((path) => file(path, `rev-${path}`)) },
      read: (name, path) => ({
        content: bytes(`text:${path}`),
        revision: `rev-${path}`,
        executable: false,
      }),
    });
    const s = await load(api, { name: 'legacy', source: 'user', editable: true });
    assert.equal(calls.read.length, 1);
    assert.equal(calls.read[0].path, expected);
    assert.equal(s.files[expected], `text:${expected}`);
  }
});

test('ensure decodes strict UTF-8 with BOM preserved and treats NUL or invalid UTF-8 as binary', async () => {
  const tree = {
    revision: 't',
    files: [
      file('SKILL.md', 'r-skill'),
      file('text.txt', 'r-text'),
      file('bom.txt', 'r-bom'),
      file('nul.bin', 'r-nul'),
      file('invalid.bin', 'r-inv'),
      file('empty.txt', 'r-empty'),
    ],
  };
  const responses = {
    'text.txt': { content: bytes('hello'), revision: 'r-text', executable: false },
    'bom.txt': {
      content: Uint8Array.of(0xef, 0xbb, 0xbf, 0x61),
      revision: 'r-bom',
      executable: false,
    },
    'nul.bin': { content: Uint8Array.of(65, 0, 66), revision: 'r-nul', executable: false },
    'invalid.bin': { content: Uint8Array.of(0xff, 0xfe), revision: 'r-inv', executable: false },
    'empty.txt': { content: new Uint8Array(), revision: 'r-empty', executable: false },
  };
  const { api, calls } = makeApi({
    tree,
    read: (name, path, options) => {
      if (path === 'SKILL.md') {
        return { content: bytes('manifest'), revision: 'r-skill', executable: false };
      }
      assert.deepEqual(options, { encoding: 'bytes' });
      return responses[path];
    },
  });
  const s = await load(api, { name: 'decode', source: 'user', editable: true });
  assert.equal(calls.read.length, 1);
  assert.equal(await ensure(api, s, 'text.txt'), 'hello');
  assert.equal(await ensure(api, s, 'bom.txt'), '\ufeffa');
  const nul = await ensure(api, s, 'nul.bin');
  assert.ok(nul instanceof Uint8Array);
  assert.deepEqual(nul, Uint8Array.of(65, 0, 66));
  assert.deepEqual(await ensure(api, s, 'invalid.bin'), Uint8Array.of(0xff, 0xfe));
  assert.equal(await ensure(api, s, 'empty.txt'), '');
  assert.equal(s.files['text.txt'], 'hello');
  assert.equal(s.saved['text.txt'], 'hello');
  assert.equal(s.files['bom.txt'], '\ufeffa');
  assert.equal(s.saved['bom.txt'], '\ufeffa');
  assert.deepEqual(s.files['nul.bin'], Uint8Array.of(65, 0, 66));
  assert.deepEqual(s.saved['nul.bin'], Uint8Array.of(65, 0, 66));
  assert.deepEqual(s.saved['invalid.bin'], Uint8Array.of(0xff, 0xfe));
  assert.equal(s.saved['empty.txt'], '');

  const before = calls.read.length;
  assert.equal(await ensure(api, s, 'text.txt'), 'hello');
  assert.deepEqual(await ensure(api, s, 'nul.bin'), Uint8Array.of(65, 0, 66));
  assert.equal(calls.read.length, before);

  s.files['new.md'] = 'new content';
  s.exec['new.md'] = false;
  assert.equal(await ensure(api, s, 'new.md'), 'new content');
  assert.equal(calls.read.length, before);

  delete s.files['empty.txt'];
  await assert.rejects(ensure(api, s, 'empty.txt'), /does not exist/);
  await assert.rejects(ensure(api, s, 'missing.txt'), /does not exist/);
  await assert.rejects(ensure(api, s, '../bad'), /Invalid file path/);
});

test('ensure dedupes concurrent reads and local edits win races', async () => {
  const pending = deferred();
  const { api, calls } = makeApi({
    tree: { revision: 't', files: [file('SKILL.md', 'r-skill'), file('notes.md', 'r-notes')] },
    read: (name, path) => {
      if (path === 'SKILL.md') {
        return { content: bytes('manifest'), revision: 'r-skill', executable: false };
      }
      if (path === 'notes.md') return pending.promise;
      throw new Error(`unexpected read ${path}`);
    },
  });
  const s = await load(api, { name: 'race', source: 'user', editable: true });
  const first = ensure(api, s, 'notes.md');
  const second = ensure(api, s, 'notes.md');
  assert.equal(calls.read.filter((call) => call.path === 'notes.md').length, 1);
  s.files['notes.md'] = 'local edit';
  s.exec['notes.md'] = true;
  pending.resolve({ content: bytes('baseline'), revision: 'r-notes', executable: false });
  assert.equal(await first, 'local edit');
  assert.equal(await second, 'local edit');
  assert.equal(s.files['notes.md'], 'local edit');
  assert.equal(s.saved['notes.md'], 'baseline');
  assert.equal(s.savedExec['notes.md'], false);
  assert.equal(s.exec['notes.md'], true);
  assert.deepEqual(changed(s), ['notes.md']);
});

test('ensure respects deletion during a read and detects revision changes', async () => {
  const pending = deferred();
  const { api } = makeApi({
    tree: { revision: 't', files: [file('SKILL.md', 'r-skill'), file('notes.md', 'r-notes')] },
    read: (name, path) =>
      path === 'SKILL.md'
        ? { content: bytes('manifest'), revision: 'r-skill', executable: false }
        : pending.promise,
  });
  const s = await load(api, { name: 'race-delete', source: 'user', editable: true });
  const reading = ensure(api, s, 'notes.md');
  delete s.files['notes.md'];
  delete s.exec['notes.md'];
  pending.resolve({ content: bytes('baseline'), revision: 'r-notes', executable: false });
  assert.equal(await reading, 'baseline');
  assert.equal(Object.hasOwn(s.files, 'notes.md'), false);
  assert.equal(s.saved['notes.md'], 'baseline');
  assert.deepEqual(changed(s), ['notes.md']);

  const stale = deferred();
  const { api: staleApi } = makeApi({
    tree: { revision: 't', files: [file('SKILL.md', 'r-skill'), file('notes.md', 'r-notes')] },
    read: (name, path) =>
      path === 'SKILL.md'
        ? { content: bytes('manifest'), revision: 'r-skill', executable: false }
        : stale.promise,
  });
  const staleState = await load(staleApi, { name: 'race-stale', source: 'user', editable: true });
  const staleRead = ensure(staleApi, staleState, 'notes.md');
  stale.resolve({ content: bytes('changed elsewhere'), revision: 'r-new', executable: false });
  await assert.rejects(staleRead, /changed since it was loaded/);
  assert.equal(staleState.files['notes.md'], null);
  assert.equal(staleState.saved['notes.md'], null);
  assert.equal(staleState.refs['notes.md'], 'r-notes');

  const moved = deferred();
  const { api: movedApi } = makeApi({
    tree: { revision: 't', files: [file('SKILL.md', 'r-skill'), file('notes.md', 'r-notes')] },
    read: (name, path) =>
      path === 'SKILL.md'
        ? { content: bytes('manifest'), revision: 'r-skill', executable: false }
        : moved.promise,
  });
  const movedState = await load(movedApi, { name: 'race-moved', source: 'user', editable: true });
  const movedRead = ensure(movedApi, movedState, 'notes.md');
  movedState.refs['notes.md'] = 'r-other';
  moved.resolve({ content: bytes('baseline'), revision: 'r-notes', executable: false });
  await assert.rejects(movedRead, /changed since/);
  assert.equal(movedState.files['notes.md'], null);
  assert.equal(movedState.saved['notes.md'], null);
});

test('changed reports edits, executable-only changes and deletions', async () => {
  const tree = {
    revision: 't',
    files: [
      file('SKILL.md', 'r-skill'),
      file('notes.md', 'r-notes'),
      file('scripts/run.sh', 'r-run', true),
      file('assets/logo.bin', 'r-bin'),
    ],
  };
  const responses = {
    'notes.md': { content: bytes('notes'), revision: 'r-notes', executable: false },
    'scripts/run.sh': { content: bytes('run'), revision: 'r-run', executable: true },
    'assets/logo.bin': { content: Uint8Array.of(0, 1, 2), revision: 'r-bin', executable: false },
  };
  const { api } = makeApi({
    tree,
    read: (name, path) =>
      path === 'SKILL.md'
        ? { content: bytes('manifest'), revision: 'r-skill', executable: false }
        : responses[path],
  });
  const s = await load(api, { name: 'changes', source: 'user', editable: true });
  await ensure(api, s, 'notes.md');
  await ensure(api, s, 'scripts/run.sh');
  await ensure(api, s, 'assets/logo.bin');
  assert.deepEqual(changed(s), []);

  s.files['notes.md'] = 'edited';
  assert.deepEqual(changed(s), ['notes.md']);
  s.files['notes.md'] = 'notes';

  s.exec['scripts/run.sh'] = false;
  assert.deepEqual(changed(s), ['scripts/run.sh']);
  s.exec['scripts/run.sh'] = true;

  s.files['assets/logo.bin'] = Uint8Array.of(0, 1, 2);
  assert.deepEqual(changed(s), []);
  s.files['assets/logo.bin'] = Uint8Array.of(0, 1, 3);
  assert.deepEqual(changed(s), ['assets/logo.bin']);
  s.files['assets/logo.bin'] = Uint8Array.of(0, 1, 2);

  s.files['new/file.md'] = 'new';
  s.exec['new/file.md'] = true;
  assert.deepEqual(changed(s), ['new/file.md']);
  delete s.files['new/file.md'];
  delete s.exec['new/file.md'];
  assert.deepEqual(changed(s), []);

  delete s.files['notes.md'];
  assert.deepEqual(changed(s), ['notes.md']);

  const draft = createDraft('fresh', { 'SKILL.md': 'x', 'b.txt': 'y' });
  assert.deepEqual(changed(draft), ['SKILL.md', 'b.txt']);
  delete draft.files['b.txt'];
  assert.deepEqual(changed(draft), ['SKILL.md']);
  draft.exec['SKILL.md'] = true;
  assert.deepEqual(changed(draft), ['SKILL.md']);
});

test('createDraft builds a fresh editable bundle with an empty baseline', () => {
  const bin = Uint8Array.of(0, 255);
  const s = createDraft(
    'new-skill',
    {
      'SKILL.md': '---\nname: new-skill\n---\n',
      'scripts/run.sh': { content: '#!/bin/sh\n', executable: true },
      'assets/logo.bin': bin,
    },
    { 'SKILL.md': false },
  );
  assert.equal(s.name, 'new-skill');
  assert.equal(s.fresh, true);
  assert.equal(s.editable, true);
  assert.equal(s.source, 'user');
  assert.equal(s.revision, null);
  for (const key of ['files', 'saved', 'exec', 'savedExec', 'refs']) {
    assert.equal(Object.getPrototypeOf(s[key]), null);
  }
  assert.equal(s.files['SKILL.md'], '---\nname: new-skill\n---\n');
  assert.equal(s.files['assets/logo.bin'], bin);
  assert.deepEqual(
    { ...s.exec },
    {
      'SKILL.md': false,
      'scripts/run.sh': true,
      'assets/logo.bin': false,
    },
  );
  for (const key of ['saved', 'savedExec', 'refs']) {
    assert.deepEqual(Object.keys(s[key]), []);
  }
  assert.deepEqual(changed(s), ['SKILL.md', 'assets/logo.bin', 'scripts/run.sh']);

  const overridden = createDraft(
    'x',
    { 'SKILL.md': { content: 'x', executable: true } },
    { 'SKILL.md': false },
  );
  assert.equal(overridden.exec['SKILL.md'], false);
  const wrapped = createDraft('x', { 'SKILL.md': { content: 'x', executable: true } });
  assert.equal(wrapped.exec['SKILL.md'], true);
  assert.throws(() => createDraft('x', { '../bad': 'x' }), /Invalid file path/);
  assert.throws(() => createDraft('x', { 'SKILL.md': null }), TypeError);
});

test('materialize hydrates current files only and returns the API draft shape', async () => {
  const bin = Uint8Array.of(0, 255, 7);
  const tree = {
    revision: 't',
    files: [
      file('SKILL.md', 'r-skill'),
      file('notes.md', 'r-notes'),
      file('assets/logo.bin', 'r-bin'),
      file('gone.md', 'r-gone'),
    ],
  };
  const { api, calls } = makeApi({
    tree,
    read: (name, path) => {
      if (path === 'SKILL.md') {
        return { content: bytes('manifest'), revision: 'r-skill', executable: false };
      }
      if (path === 'notes.md') {
        return { content: bytes('notes'), revision: 'r-notes', executable: false };
      }
      if (path === 'assets/logo.bin') {
        return { content: bin, revision: 'r-bin', executable: false };
      }
      throw new Error(`unexpected read ${path}`);
    },
  });
  const s = await load(api, { name: 'mat', source: 'user', editable: true });
  s.exec['notes.md'] = true;
  s.files['added.md'] = 'added';
  s.exec['added.md'] = true;
  delete s.files['gone.md'];
  const draft = await materialize(api, s);
  assert.equal(Object.getPrototypeOf(draft), Object.prototype);
  assert.deepEqual(Object.keys(draft), ['SKILL.md', 'added.md', 'assets/logo.bin', 'notes.md']);
  assert.deepEqual(draft['SKILL.md'], { content: 'manifest', executable: false });
  assert.deepEqual(draft['added.md'], { content: 'added', executable: true });
  assert.deepEqual(draft['assets/logo.bin'], { content: bin, executable: false });
  assert.deepEqual(draft['notes.md'], { content: 'notes', executable: true });
  assert.ok(draft['assets/logo.bin'].content instanceof Uint8Array);
  assert.deepEqual(
    calls.read.map((call) => call.path),
    ['SKILL.md', 'assets/logo.bin', 'notes.md'],
  );
  assert.equal(
    calls.read.every((call) => call.options?.encoding === 'bytes'),
    true,
  );
  assert.equal(calls.create.length, 0);
  assert.equal(calls.update.length, 0);
  assert.equal(s.files['notes.md'], 'notes');
  assert.equal(s.saved['notes.md'], 'notes');
  assert.deepEqual(s.saved['assets/logo.bin'], bin);
  assert.deepEqual(changed(s), ['added.md', 'gone.md', 'notes.md']);
});

test('materialize fails gracefully when a file or bundle is too large', async () => {
  const huge = new Uint8Array((16 << 20) + 1);
  const single = createDraft('big', { 'SKILL.md': 'x', 'huge.bin': huge });
  await assert.rejects(materialize(makeApi().api, single), /huge\.bin.*too large/);

  const overRequest = createDraft('heavy', {
    'SKILL.md': new Uint8Array(13 << 20),
    'a.bin': new Uint8Array(13 << 20),
    'b.bin': new Uint8Array(13 << 20),
  });
  await assert.rejects(materialize(makeApi().api, overRequest), /too large to duplicate/);

  const { api, calls } = makeApi({
    tree: { revision: 't', files: [file('SKILL.md', 'r-skill'), file('big.bin', 'r-big')] },
    read: (name, path) =>
      path === 'SKILL.md'
        ? { content: bytes('manifest'), revision: 'r-skill', executable: false }
        : Promise.reject(new Error('"big.bin" is larger than 16384 KiB; edit it locally')),
  });
  const loaded = await load(api, { name: 'big-read', source: 'user', editable: true });
  await assert.rejects(materialize(api, loaded), /larger than 16384 KiB/);
  assert.equal(calls.files.length, 1);
});

test('save creates a fresh draft once and commits its baseline in place', async () => {
  const bin = Uint8Array.of(0, 255);
  const created = {
    name: 'fresh-skill',
    revisions: { 'SKILL.md': 'r1', 'scripts/run.sh': 'r2', 'assets/logo.bin': 'r3' },
  };
  const { api, calls } = makeApi({ create: created });
  const s = createDraft('fresh-skill', {
    'SKILL.md': '---\nname: fresh-skill\n---\n',
    'scripts/run.sh': { content: '#!/bin/sh\n', executable: true },
    'assets/logo.bin': bin,
  });
  const result = await save(api, s);
  assert.equal(result, created);
  assert.equal(calls.create.length, 1);
  assert.equal(calls.update.length, 0);
  assert.equal(calls.read.length, 0);
  assert.equal(calls.files.length, 0);
  assert.equal(calls.create[0].name, 'fresh-skill');
  const sent = calls.create[0].files;
  assert.deepEqual(Object.keys(sent), ['SKILL.md', 'assets/logo.bin', 'scripts/run.sh']);
  assert.deepEqual(sent['SKILL.md'], {
    content: '---\nname: fresh-skill\n---\n',
    executable: false,
  });
  assert.deepEqual(sent['scripts/run.sh'], { content: '#!/bin/sh\n', executable: true });
  assert.deepEqual(sent['assets/logo.bin'], { content: bin, executable: false });
  assert.equal(s.fresh, false);
  assert.equal(s.revision, null);
  assert.equal(s.saved['SKILL.md'], '---\nname: fresh-skill\n---\n');
  assert.equal(s.savedExec['scripts/run.sh'], true);
  assert.deepEqual(s.saved['assets/logo.bin'], bin);
  assert.deepEqual({ ...s.refs }, created.revisions);
  assert.deepEqual(changed(s), []);
  assert.equal(s.files['assets/logo.bin'], bin);
});

test('save uses update after create with revision conditions per path', async () => {
  const created = { name: 'fresh-skill', revisions: { 'SKILL.md': 'r1' } };
  const updated = { name: 'fresh-skill', revisions: { 'SKILL.md': 'r2', 'notes.md': 'r3' } };
  const { api, calls } = makeApi({ create: created, update: updated });
  const s = createDraft('fresh-skill', { 'SKILL.md': 'one' });
  await save(api, s);
  s.files['SKILL.md'] = 'two';
  s.files['notes.md'] = 'note';
  s.exec['notes.md'] = true;
  const result = await save(api, s);
  assert.equal(result, updated);
  assert.equal(calls.create.length, 1);
  assert.equal(calls.update.length, 1);
  assert.equal(calls.update[0].name, 'fresh-skill');
  assert.deepEqual(calls.update[0].files, {
    'SKILL.md': { content: 'two', executable: false },
    'notes.md': { content: 'note', executable: true },
  });
  assert.deepEqual(calls.update[0].options, {
    ifMatch: { 'SKILL.md': 'r1', 'notes.md': null },
  });
  assert.deepEqual(changed(s), []);
  assert.deepEqual({ ...s.refs }, { 'SKILL.md': 'r2', 'notes.md': 'r3' });
  assert.equal(s.revision, null);
});

test('save sends sparse updates with per-path ifMatch and preserves binary and execute bits', async () => {
  const tree = {
    revision: 'tree-original',
    files: [
      dir('scripts'),
      file('SKILL.md', 'rev-skill'),
      file('notes.md', 'rev-notes'),
      file('scripts/run.sh', 'rev-run', true),
      file('assets/logo.bin', 'rev-bin'),
      file('removed.txt', 'rev-removed'),
    ],
  };
  const originalBinary = Uint8Array.of(0, 255, 1);
  const nextBinary = Uint8Array.of(0, 255, 2);
  const responses = {
    'SKILL.md': {
      content: bytes('---\nname: demo\n---\n'),
      revision: 'rev-skill',
      executable: false,
    },
    'notes.md': { content: bytes('notes'), revision: 'rev-notes', executable: false },
    'scripts/run.sh': { content: bytes('#!/bin/sh\n'), revision: 'rev-run', executable: true },
    'assets/logo.bin': { content: originalBinary, revision: 'rev-bin', executable: false },
    'removed.txt': { content: bytes('removed'), revision: 'rev-removed', executable: false },
  };
  const updated = {
    name: 'demo',
    revisions: {
      'SKILL.md': 'rev-skill-2',
      'assets/logo.bin': 'rev-bin-2',
      'notes.md': null,
      'references/new.md': 'rev-new',
      'scripts/run.sh': 'rev-run-2',
      'removed.txt': 'external-change',
    },
  };
  const { api, calls } = makeApi({
    tree,
    read: (name, path) => {
      const response = responses[path];
      if (!response) throw new Error(`unexpected read ${path}`);
      return response;
    },
    update: updated,
  });
  const s = await load(api, { name: 'demo', source: 'user', editable: true });
  await ensure(api, s, 'scripts/run.sh');
  await ensure(api, s, 'assets/logo.bin');
  assert.deepEqual(
    calls.read.map((call) => call.path),
    ['SKILL.md', 'scripts/run.sh', 'assets/logo.bin'],
  );

  s.files['SKILL.md'] = '---\nname: demo\n---\nedited\n';
  delete s.files['notes.md'];
  delete s.exec['notes.md'];
  s.exec['scripts/run.sh'] = false;
  s.files['assets/logo.bin'] = nextBinary;
  s.files['references/new.md'] = 'new';
  s.exec['references/new.md'] = true;

  assert.deepEqual(changed(s), [
    'SKILL.md',
    'assets/logo.bin',
    'notes.md',
    'references/new.md',
    'scripts/run.sh',
  ]);
  const beforeReads = calls.read.length;
  const result = await save(api, s);
  assert.equal(result, updated);
  assert.equal(calls.update.length, 1);
  assert.equal(calls.update[0].name, 'demo');
  assert.equal(calls.read.length, beforeReads);
  const sent = calls.update[0].files;
  assert.deepEqual(Object.keys(sent), [
    'SKILL.md',
    'assets/logo.bin',
    'notes.md',
    'references/new.md',
    'scripts/run.sh',
  ]);
  assert.deepEqual(sent['SKILL.md'], {
    content: '---\nname: demo\n---\nedited\n',
    executable: false,
  });
  assert.deepEqual(sent['assets/logo.bin'], { content: nextBinary, executable: false });
  assert.ok(sent['assets/logo.bin'].content instanceof Uint8Array);
  assert.equal(sent['notes.md'], null);
  assert.deepEqual(sent['references/new.md'], { content: 'new', executable: true });
  assert.deepEqual(sent['scripts/run.sh'], { content: '#!/bin/sh\n', executable: false });
  assert.deepEqual(calls.update[0].options, {
    ifMatch: {
      'SKILL.md': 'rev-skill',
      'assets/logo.bin': 'rev-bin',
      'notes.md': 'rev-notes',
      'references/new.md': null,
      'scripts/run.sh': 'rev-run',
    },
  });

  assert.equal(s.revision, null);
  assert.equal(s.fresh, false);
  assert.deepEqual(changed(s), []);
  assert.deepEqual(
    { ...s.refs },
    {
      'SKILL.md': 'rev-skill-2',
      'notes.md': null,
      'scripts/run.sh': 'rev-run-2',
      'assets/logo.bin': 'rev-bin-2',
      'removed.txt': 'rev-removed',
      'references/new.md': 'rev-new',
    },
  );
  assert.equal(Object.hasOwn(s.saved, 'notes.md'), false);
  assert.equal(Object.hasOwn(s.savedExec, 'notes.md'), false);
  assert.equal(s.saved['SKILL.md'], '---\nname: demo\n---\nedited\n');
  assert.deepEqual(s.saved['assets/logo.bin'], nextBinary);
  assert.equal(s.saved['references/new.md'], 'new');
  assert.equal(s.savedExec['references/new.md'], true);
  assert.equal(s.savedExec['scripts/run.sh'], false);
  assert.equal(s.saved['removed.txt'], null);
  assert.equal(s.savedExec['removed.txt'], false);
  assert.equal(s.refs['removed.txt'], 'rev-removed');
});

test('save hydrates an unread file whose only change is executable', async () => {
  const tree = { revision: 't', files: [file('SKILL.md', 'r-skill'), file('notes.md', 'r-notes')] };
  const updated = { name: 'exec', revisions: { 'notes.md': 'r-notes-2' } };
  const { api, calls } = makeApi({
    tree,
    read: (name, path) =>
      path === 'SKILL.md'
        ? { content: bytes('manifest'), revision: 'r-skill', executable: false }
        : { content: bytes('notes body'), revision: 'r-notes', executable: false },
    update: updated,
  });
  const s = await load(api, { name: 'exec', source: 'user', editable: true });
  s.exec['notes.md'] = true;
  assert.deepEqual(changed(s), ['notes.md']);
  await save(api, s);
  assert.deepEqual(
    calls.read.map((call) => call.path),
    ['SKILL.md', 'notes.md'],
  );
  assert.deepEqual(calls.update[0].files, {
    'notes.md': { content: 'notes body', executable: true },
  });
  assert.deepEqual(calls.update[0].options, { ifMatch: { 'notes.md': 'r-notes' } });
  assert.equal(s.files['notes.md'], 'notes body');
  assert.equal(s.saved['notes.md'], 'notes body');
  assert.equal(s.savedExec['notes.md'], true);
  assert.equal(s.refs['notes.md'], 'r-notes-2');
  assert.equal(s.revision, null);
  assert.deepEqual(changed(s), []);
});

test('save with no changes is a no-op and an empty fresh draft fails locally', async () => {
  const emptyApi = makeApi();
  const empty = createDraft('empty', {});
  await assert.rejects(save(emptyApi.api, empty), /SKILL\.md/);
  assert.equal(emptyApi.calls.create.length, 0);

  const created = { name: 'same', revisions: { 'SKILL.md': 'r1' } };
  const { api, calls } = makeApi({ create: created });
  const draft = createDraft('same', { 'SKILL.md': 'x' });
  await save(api, draft);
  assert.equal(calls.create.length, 1);
  const result = await save(api, draft);
  assert.deepEqual(result, { name: 'same', revisions: {} });
  assert.equal(calls.update.length, 0);
  assert.equal(calls.create.length, 1);
});

test('save does not retry and keeps all state when the server rejects', async () => {
  const conflict = Object.assign(new Error('"SKILL.md" does not match the expected revision'), {
    status: 409,
  });
  const tree = { revision: 'tree-fail', files: [file('SKILL.md', 'r-skill')] };
  const { api, calls } = makeApi({
    tree,
    read: { content: bytes('manifest'), revision: 'r-skill', executable: false },
    update: () => Promise.reject(conflict),
  });
  const s = await load(api, { name: 'fail', source: 'user', editable: true });
  s.files['SKILL.md'] = 'edited';
  await assert.rejects(save(api, s), (error) => error === conflict);
  assert.equal(calls.update.length, 1);
  assert.equal(calls.create.length, 0);
  assert.equal(calls.files.length, 1);
  assert.equal(calls.read.length, 1);
  assert.equal(s.revision, 'tree-fail');
  assert.equal(s.fresh, false);
  assert.equal(s.saved['SKILL.md'], 'manifest');
  assert.deepEqual({ ...s.refs }, { 'SKILL.md': 'r-skill' });
  assert.equal(s.files['SKILL.md'], 'edited');
  assert.deepEqual(changed(s), ['SKILL.md']);

  const createError = new Error('path "draft-fail" already exists');
  const draftApi = makeApi({ create: () => Promise.reject(createError) });
  const draft = createDraft('draft-fail', { 'SKILL.md': 'x' });
  await assert.rejects(save(draftApi.api, draft), (error) => error === createError);
  assert.equal(draftApi.calls.create.length, 1);
  assert.equal(draftApi.calls.update.length, 0);
  assert.equal(draft.fresh, true);
  assert.equal(Object.hasOwn(draft.saved, 'SKILL.md'), false);
  assert.equal(Object.hasOwn(draft.refs, 'SKILL.md'), false);
  assert.equal(draft.revision, null);
  assert.deepEqual(changed(draft), ['SKILL.md']);
});
