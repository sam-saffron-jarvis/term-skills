import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProposal, propose } from '../src/assistant.js';
const skill = {
  name: 'trip',
  root: 'SKILL.md',
  open: 'SKILL.md',
  files: { 'SKILL.md': 'a', 'private.txt': 'DO NOT SEND' },
  saved: { 'removed.md': 'no' },
};
test('only the selected file goes to generation and suggestions do not modify it', async () => {
  const ctl = new AbortController();
  const ask = {
    generate: async ({ input, signal }) => {
      assert.equal(signal, ctl.signal);
      assert.deepEqual(JSON.parse(input), {
        request: 'Improve',
        skill: 'trip',
        path: 'SKILL.md',
        current: 'a',
      });
      return {
        model: 'example',
        text: '```json\n{"files":{"SKILL.md":"b","references/tips.md":"try"}}\n```',
      };
    },
  };
  const proposal = await propose(ask, 'Improve', skill, ctl.signal);
  assert.equal(proposal.files['SKILL.md'], 'b');
  assert.equal(skill.files['SKILL.md'], 'a');
});
test('refuse clobbering files, unsafe paths, deletions, and incomplete replies', () => {
  for (const extra of [
    { 'private.txt': 'mine' },
    { 'removed.md': 'new' },
    { 'a/../b': 'x' },
    { '/.key': 'hi' },
    { 'SKILL.md': null },
  ])
    assert.throws(() =>
      parseProposal(JSON.stringify({ files: { 'SKILL.md': 'x', ...extra } }), skill),
    );
  assert.throws(() => parseProposal('Not a draft'));
  assert.throws(() => parseProposal('{"files":{"example":"incomplete"}}'));
});
test('framed file proposals preserve Markdown, code fences, JSON, and quoted paths', () => {
  const content =
    '---\nname: demo\ndescription: "Check the file"\n---\n\n```js\nconsole.log("test");\n```\n';
  const raw = `<<<file:SKILL.md>>>\n${content}<<<end>>>\n<<<file:assets/file.json>>>\n{"ok":true}\n<<<end>>>`;
  const files = parseProposal(raw);
  assert.equal(files['SKILL.md'], content);
  assert.equal(files['assets/file.json'], '{"ok":true}\n');
  for (const bad of [
    raw.slice(0, -5),
    raw + '\nmore',
    raw + '\n' + raw,
    raw.replace('<<<end>>>', ''),
  ])
    assert.throws(() => parseProposal(bad));
});
