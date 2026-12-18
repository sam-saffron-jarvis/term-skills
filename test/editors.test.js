import test from 'node:test';
import assert from 'node:assert/strict';
import { esc, html, read, patch, canRich, rich, code } from '../src/editors.js';

const SRC = [
  '---',
  '# keep this comment',
  'name: weather # inline',
  "argument-hint: '[location]'",
  'description: Old description',
  'custom-unknown: !keep value',
  'mcp:',
  '  - calendar',
  '  - maps',
  '---',
  '',
  '## Sydney weather',
  '',
  'Use $ARGUMENTS with **BOM**.',
  '',
].join('\n');

test('named exports are present', () => {
  for (const fn of [esc, html, read, patch, canRich, rich, code])
    assert.equal(typeof fn, 'function');
});

test('esc escapes HTML metacharacters', () => {
  assert.equal(esc(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  assert.equal(esc(null), '');
  assert.equal(esc(undefined), '');
});

test('read parses frontmatter and keeps head + body byte-exact', () => {
  const r = read(SRC);
  assert.equal(r.error, undefined);
  assert.equal(r.head + r.body, SRC);
  assert.equal(r.meta.name, 'weather');
  assert.equal(r.meta.description, 'Old description');
  assert.equal(r.meta['argument-hint'], '[location]');
  assert.deepEqual(r.meta.mcp, ['calendar', 'maps']);
  assert.equal(r.meta['custom-unknown'], 'value');
  assert.ok(r.body.startsWith('## Sydney weather'));
  assert.equal(
    r.head,
    "---\n# keep this comment\nname: weather # inline\nargument-hint: '[location]'\ndescription: Old description\ncustom-unknown: !keep value\nmcp:\n  - calendar\n  - maps\n---\n\n",
  );
  assert.ok(r.doc && typeof r.doc.toString === 'function');
});

test('read preserves CRLF frontmatter and body', () => {
  const src = '---\r\nname: crlf\r\ndescription: Line\r\n---\r\n\r\nBody\r\nmore\r\n';
  const r = read(src);
  assert.equal(r.error, undefined);
  assert.equal(r.head + r.body, src);
  assert.equal(r.meta.name, 'crlf');
  assert.equal(r.body, 'Body\r\nmore\r\n');
  assert.ok(r.head.endsWith('---\r\n\r\n'));
});

test('read handles a closing delimiter at EOF', () => {
  const src = '---\nname: edge\n---';
  const r = read(src);
  assert.equal(r.error, undefined);
  assert.equal(r.head + r.body, src);
  assert.equal(r.head, src);
  assert.equal(r.body, '');
});

test('read rejects missing, misplaced, malformed or non-mapping frontmatter', () => {
  for (const src of [
    '',
    'no frontmatter',
    'hello\n---\nname: x\n---\n',
    '\n---\nname: x\n---\nbody',
    '---\nname: [\n---\nbody',
    '---\nname: a\nname: b\n---\nbody',
    '---\n- a\n- b\n---\nbody',
    '---\njust text\n---\nbody',
    '---\n---\nbody',
    null,
  ]) {
    const r = read(src);
    assert.ok(r.error, `expected error for ${JSON.stringify(src)}`);
    assert.deepEqual(r.meta, {});
  }
});

test('read surfaces YAML syntax errors concisely', () => {
  const r = read('---\nname: [\n---\nbody');
  assert.ok(r.error);
  assert.equal(r.error.includes('\n'), false);
  const dup = read('---\nname: a\nname: b\n---\nbody');
  assert.match(dup.error, /unique/i);
});

test('patch changes only the requested field and preserves comments, unknown fields and body', () => {
  const out = patch(SRC, 'description', 'New description: with colon');
  assert.notEqual(out, SRC);
  const r = read(out);
  assert.equal(r.error, undefined);
  assert.equal(r.meta.description, 'New description: with colon');
  assert.equal(r.meta.name, 'weather');
  assert.equal(r.meta['argument-hint'], '[location]');
  assert.deepEqual(r.meta.mcp, ['calendar', 'maps']);
  assert.equal(r.meta['custom-unknown'], 'value');
  assert.match(out, /^---\n# keep this comment\n/);
  assert.match(out, /name: weather # inline\n/);
  assert.match(out, /custom-unknown: !keep value\n/);
  assert.equal(r.body, '## Sydney weather\n\nUse $ARGUMENTS with **BOM**.\n');
  assert.ok(out.endsWith(r.body));
});

test('patch keeps unrelated YAML anchors and aliases', () => {
  const src = '---\nname: x\ndefaults: &d\n  a: 1\ncopy: *d\n---\n\nBody\n';
  const out = patch(src, 'name', 'y');
  const r = read(out);
  assert.equal(r.error, undefined);
  assert.equal(r.meta.name, 'y');
  assert.deepEqual(r.meta.copy, { a: 1 });
  assert.match(out, /defaults: &d\n  a: 1\ncopy: \*d\n/);
  assert.equal(r.body, 'Body\n');
});

test('patch preserves CRLF line endings everywhere', () => {
  const src = '---\r\nname: crlf\r\ndescription: Old\r\nunknown: 1\r\n---\r\n\r\nBody\r\nline2\r\n';
  const out = patch(src, 'description', 'New');
  const r = read(out);
  assert.equal(r.error, undefined);
  assert.equal(r.meta.description, 'New');
  assert.equal(r.meta.name, 'crlf');
  assert.equal(r.meta.unknown, 1);
  assert.equal(r.head, '---\r\nname: crlf\r\ndescription: New\r\nunknown: 1\r\n---\r\n\r\n');
  assert.equal(r.body, 'Body\r\nline2\r\n');
  assert.equal(/(?:^|[^\r])\n/.test(r.head), false);
});

test('patch preserves blank lines around frontmatter fields', () => {
  const src = '---\n\nname: x\n\ndescription: y\n\n---\n\nBody\n';
  const out = patch(src, 'name', 'z');
  const r = read(out);
  assert.equal(r.error, undefined);
  assert.equal(r.meta.name, 'z');
  assert.equal(r.meta.description, 'y');
  assert.equal(r.head, '---\n\nname: z\n\ndescription: y\n\n---\n\n');
  assert.equal(r.body, 'Body\n');
});

test('patch treats undefined as delete and leave missing keys untouched', () => {
  const out = patch(SRC, 'argument-hint', undefined);
  const r = read(out);
  assert.equal(r.error, undefined);
  assert.equal(Object.hasOwn(r.meta, 'argument-hint'), false);
  assert.equal(r.meta.name, 'weather');
  assert.equal(r.meta.description, 'Old description');
  assert.equal(r.body, '## Sydney weather\n\nUse $ARGUMENTS with **BOM**.\n');
  assert.equal(patch(SRC, 'not-a-key', undefined), SRC);
});

test('patch keeps explicit empty arrays, false, zero, empty strings and null', () => {
  let out = patch(SRC, 'allowed-tools', []);
  assert.deepEqual(read(out).meta['allowed-tools'], []);
  assert.match(out, /allowed-tools: \[\]\n/);

  out = patch(out, 'user-invocable', false);
  assert.equal(read(out).meta['user-invocable'], false);
  assert.match(out, /user-invocable: false\n/);

  out = patch(out, 'disable-model-invocation', true);
  assert.equal(read(out).meta['disable-model-invocation'], true);

  out = patch(out, 'priority', 0);
  assert.equal(read(out).meta.priority, 0);
  assert.match(out, /priority: 0\n/);

  out = patch(out, 'license', '');
  assert.equal(read(out).meta.license, '');

  out = patch(out, 'model-override', null);
  assert.equal(read(out).meta['model-override'], null);
});

test('patch round-trips multiline and Unicode values without losing data', () => {
  const value = 'Line one\nLine two: café — $ARGUMENTS';
  const out = patch(SRC, 'description', value);
  const r = read(out);
  assert.equal(r.error, undefined);
  assert.equal(r.meta.description, value);
  assert.equal(r.meta.name, 'weather');
  assert.equal(r.body, '## Sydney weather\n\nUse $ARGUMENTS with **BOM**.\n');
  assert.equal(r.head.includes('\r'), false);
});

test('patch preserves missing final newline and handles deleting the last key', () => {
  const src = '---\nname: edge\n---';
  const out = patch(src, 'name', 'changed');
  assert.equal(out, '---\nname: changed\n---');
  assert.equal(read(out).error, undefined);

  const one = '---\nname: only\n---\n\nBody\n';
  const empty = patch(one, 'name', undefined);
  const r = read(empty);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.meta, {});
  assert.equal(r.body, 'Body\n');
});

test('patch is idempotent and short-circuits identical primitive values', () => {
  const once = patch(SRC, 'description', 'New description');
  assert.equal(patch(once, 'description', 'New description'), once);
  assert.equal(patch(SRC, 'name', 'weather'), SRC);
});

test('patch leaves unreadable frontmatter unchanged', () => {
  for (const src of [
    'no frontmatter',
    '---\nname: [\n---\nbody',
    '---\nname: a\nname: b\n---\nbody',
    null,
  ]) {
    assert.equal(patch(src, 'name', 'x'), src);
  }
});

test('patch adds new fields at the end of frontmatter', () => {
  const out = patch(SRC, 'license', 'MIT');
  const r = read(out);
  assert.equal(r.error, undefined);
  assert.equal(r.meta.license, 'MIT');
  assert.equal(r.meta.name, 'weather');
  assert.equal(r.body, '## Sydney weather\n\nUse $ARGUMENTS with **BOM**.\n');
});

test('canRich accepts ordinary Markdown and code containing markup or $ARGUMENTS', () => {
  const ok = [
    '## Sydney weather $ARGUMENTS',
    '',
    'Use **BOM** and *carefully*.',
    '',
    '- First',
    '- Second',
    '  - Nested',
    '',
    '1. One',
    '2. Two',
    '',
    '> Quote',
    '',
    '```sh',
    'python3 scripts/forecast.py "$ARGUMENTS" <div>| a | b |</div>',
    '```',
    '',
    'Inline `$ARGUMENTS` and `<div>literal</div>` with [guide](references/guide.md "Title"), ~~old~~, line  ',
    'break.',
    '',
    '---',
    '',
  ].join('\n');
  assert.equal(canRich(ok), true);
  assert.equal(canRich(''), true);
  assert.equal(canRich('## Review $ARGUMENTS\n\n- keep me\n'), true);
  assert.equal(canRich('[wiki](https://en.wikipedia.org/wiki/Foo_(bar))\n'), true);
});

test('canRich accepts ordinary tables but rejects unsupported cells', () => {
  assert.equal(canRich('| a | b |\n| - | - |\n| 1 | 2 |\n'), true);
  assert.equal(canRich('| a | b |\n| - | - |\n| <i>x</i> | 2 |\n'), false);
});
test('canRich rejects literal HTML, images, task lists and reference definitions', () => {
  const risky = [
    'Text <b>literal</b> html\n',
    '<div>block</div>\n',
    '<!-- comment -->\n',
    'hello <world>\n',
    '![alt](https://example.com/a.png)\n',
    '- [ ] task\n- [x] done\n',
    '[ref]: https://example.com\n\nSee [ref].\n',
    '---\ntitle: Frontmatter\n---\n\nBody\n',
    '[x](<my file.md>)\n',
    '````md\n```\ninside\n```\n````\n',
  ];
  for (const text of risky) assert.equal(canRich(text), false, JSON.stringify(text));
});

test('canRich is false for non-string input', () => {
  assert.equal(canRich(null), false);
  assert.equal(canRich(undefined), false);
  assert.equal(canRich(42), false);
});
