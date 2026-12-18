# Skills for term-llm

Open **Skills** in the Web sidebar to edit a `SKILL.md` alongside its scripts, examples and assets. Switch between the structured editor, raw Markdown and preview without losing your draft. The files on disk are the source of truth.

![A sample weather skill in the editor, with its file tree and invocation settings](.github/skills.png)

## Install

Use [term-llm](https://github.com/term-llm/term-llm) with [#1530](https://github.com/term-llm/term-llm/pull/1530) or later. Tested on [7b688b7a](https://github.com/term-llm/term-llm/commit/7b688b7a63a1e861aa69cfc4d98f3a76a669c2af). The **v0.9.154 release** predates the required `ui.skills` and `ui.ai.generate` APIs.

In **Settings → Extensions → Install from GitHub**, enter `sam-saffron-jarvis/term-skills`. Or run this as the Web server user:

```sh
term-llm extensions install sam-saffron-jarvis/term-skills
```

Review the code and scan results before installing. After a CLI install, select **Rescan files**. Enable **Skills**, save and reload. No build step, widget or extra service is needed. To recover from a broken extension, open the Web UI with `?safe-mode=1` and disable it.

**Trust:** Web extensions run with your signed-in access. This one can edit real skills, including executable scripts. The static scan may flag `eval` in the bundled editor: [CodeMirror's Python completion list](https://github.com/codemirror/lang-python) includes the *name* of that Python built-in. The readable source is in `src/`, the prebuilt assets in `dist/` and third-party notices in `dist/NOTICE.txt`.

## Try it

- **New skill → Draft with AI:** try “Turn meeting notes into a list of decisions and open questions. Put a worked example in `references/example.md`.” Review each file, open the draft, then save explicitly. **Ask AI** on an existing skill sends your request, skill name, path and open file contents to the configured fast model. Don't send sensitive files.
- **Try skill:** enter arguments to see the expanded instructions without calling a model or running any scripts. Use **Raw** for custom frontmatter. Markdown the rich editor cannot represent opens as source.
- **Save** with Ctrl/Cmd+S. You can switch skills or go back to chat without losing edits in that tab. Reloading the page loses unsaved drafts. Revision conflicts keep your draft; copy your work before reloading from disk.

The [native skills API](https://github.com/term-llm/term-llm/blob/main/docs-site/content/guides/extensions.md#skill-files) edits the server user's `~/.config/term-llm/skills`. Other user-scope skills are read-only; project skills are excluded. New chats see saved changes.

## Development

With a recent Node.js and npm, run `npm ci`, `npm run build` and `npm test`. Commit the rebuilt `dist/` with source changes. For a manual install, copy `extension.yaml` and the `dist/` directory together into a `term-skills` extension directory.

The browser tests require `term-llm` on PATH, Python Playwright and Chromium at `/usr/bin/chromium`. They start a disposable loopback Web host with synthetic skills. AI responses are stubbed. The 409 in `flows` is intentional: a file changes on disk before saving.

```sh
for mode in flows ai inspect phone dark; do python test/browser.py "$mode" || exit 1; done
```

For `python test/browser.py webkit`, supply a Node Playwright installation via `PLAYWRIGHT_MODULE` and optionally a matching executable via `WEBKIT_PATH`. Test screenshots and logs go to `tmp/`.
