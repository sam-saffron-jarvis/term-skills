import { TableKit } from '@tiptap/extension-table';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import {
  EditorView,
  drawSelection,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
} from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import {
  HighlightStyle,
  syntaxHighlighting,
  bracketMatching,
  indentOnInput,
} from '@codemirror/language';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { searchKeymap } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { yaml, yamlFrontmatter } from '@codemirror/lang-yaml';
import { parseDocument } from 'yaml';
import { marked } from 'marked';
import purify from 'dompurify';

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)(\r?\n)?/m;
const FRONTMATTER_HEAD = /^(---[ \t]*)(\r?\n)([\s\S]*?)^(---[ \t]*)(\r?\n|$)(\r?\n)?/m;
const FRONTMATTER_START = /^---[ \t]*\r?\n[\s\S]*?^---[ \t]*(?:\r?\n|$)/m;

export const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const PREVIEW_TAGS =
  'p h1 h2 h3 h4 h5 h6 em strong del code pre ul li ol a blockquote hr br table thead tbody th td tr'.split(
    ' ',
  );

// Sanitized preview: no images, scripts, event handlers or other raw HTML survive.
export function html(s) {
  const src = String(s ?? '');
  let out;
  try {
    out = marked.parse(src, { async: false, gfm: true });
  } catch {
    out = `<p>${esc(src)}</p>`;
  }
  return purify.sanitize(out, {
    ALLOWED_TAGS: PREVIEW_TAGS,
    ALLOWED_ATTR: ['href', 'start', 'title'],
    ALLOW_DATA_ATTR: false,
  });
}

export function read(src) {
  if (typeof src !== 'string') return { error: 'Frontmatter must be text.', meta: {} };
  const m = src.match(FRONTMATTER);
  if (!m || m.index !== 0)
    return { error: 'Start and end the YAML frontmatter with --- on its own line.', meta: {} };
  try {
    const doc = parseDocument(m[1]);
    if (doc.errors.length) throw doc.errors[0];
    const meta = doc.toJS({ maxAliasCount: 10 });
    if (!meta || typeof meta !== 'object' || Array.isArray(meta))
      throw new Error('Frontmatter must be a YAML mapping.');
    return { doc, meta, head: m[0], body: src.slice(m[0].length) };
  } catch (e) {
    return { error: String(e?.message ?? e).split('\n')[0], meta: {} };
  }
}

export function patch(src, key, value) {
  const { doc, head, body, error } = read(src);
  if (error || typeof key !== 'string' || !key) return src;
  try {
    if (value === undefined) {
      if (!doc.has(key)) return src;
      doc.delete(key);
    } else {
      if (doc.has(key) && doc.get(key) === value) return src;
      doc.set(key, value);
    }
    const m = head.match(FRONTMATTER_HEAD);
    if (!m) return src;
    const [, openDelim, openEol, oldInner, closeDelim, closeEol, blank] = m;
    const eol = openEol === '\r\n' ? '\r\n' : '\n';
    const old = oldInner.replace(/\r\n/g, '\n');
    const lines = (old.endsWith('\n') ? old.slice(0, -1) : old).split('\n');
    let lead = 0,
      trail = 0;
    while (lead < lines.length && !lines[lead].trim()) lead++;
    while (trail < lines.length - lead && !lines[lines.length - 1 - trail].trim()) trail++;
    let out = doc.toString({ lineWidth: 0 }).replace(/\n+$/, '');
    if (!out) out = '{}';
    const inner = '\n'.repeat(lead) + out + '\n'.repeat(trail + 1);
    return (
      openDelim + openEol + inner.replace(/\n/g, eol) + closeDelim + closeEol + (blank || '') + body
    );
  } catch {
    return src;
  }
}

const RICH_TOKENS = new Set([
  'table',
  'space',
  'paragraph',
  'heading',
  'blockquote',
  'list',
  'list_item',
  'code',
  'hr',
  'text',
  'strong',
  'em',
  'codespan',
  'link',
  'br',
  'del',
  'escape',
]);

function safeHref(href) {
  if (/[\s<>]/.test(href)) return false;
  let depth = 0;
  for (const ch of href) {
    if (ch === '(') depth++;
    else if (ch === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

function richSafeToken(token) {
  if (!token || typeof token !== 'object' || !RICH_TOKENS.has(token.type)) return false;
  if (token.type === 'list_item' && token.task) return false;
  if (token.type === 'heading' && !(token.depth >= 1 && token.depth <= 6)) return false;
  if (token.type === 'list' && token.ordered && token.start === 0) return false;
  if (token.type === 'code') {
    // Tiptap always serializes code blocks with ``` fences.
    if (/^[ \t]*```/m.test(String(token.text ?? ''))) return false;
    if (/[`\r\n]/.test(String(token.lang ?? ''))) return false;
  }
  if (token.type === 'link') {
    if (!safeHref(String(token.href ?? ''))) return false;
    if (token.title && /["\r\n]/.test(String(token.title))) return false;
  }
  if (token.tokens && !token.tokens.every(richSafeToken)) return false;
  if (token.items && !token.items.every(richSafeToken)) return false;
  if (token.type === 'table') {
    // Each cell is a Marked inline-token container, not itself a token.
    const cells = [...token.header, ...token.rows.flat()];
    return cells.every((cell) => !cell.text.includes('|') && cell.tokens.every(richSafeToken));
  }
  return true;
}

// Conservative: Tiptap's schema cannot represent images,
// raw HTML, reference definitions or task lists without changing/dropping data.
export function canRich(text) {
  if (typeof text !== 'string') return false;
  const fm = text.match(FRONTMATTER_START);
  if (fm && fm.index === 0) return false;
  try {
    return marked.lexer(text, { gfm: true }).every(richSafeToken);
  } catch {
    return false;
  }
}

export function rich(el, value, fn, selection) {
  return new Editor({
    element: el,
    extensions: [
      StarterKit.configure({
        link: {
          openOnClick: false,
          autolink: false,
          enableClickSelection: false,
          linkOnPaste: false,
        },
      }),
      TableKit,
      Markdown,
    ],
    content: value,
    contentType: 'markdown',
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-label': 'Markdown instructions',
        'aria-multiline': 'true',
      },
      handlePaste(view, ev) {
        const txt = ev.clipboardData?.getData('text/plain') || '';
        if (txt) view.dispatch(view.state.tr.insertText(txt));
        return true;
      },
      handleDrop(view, ev, slice, moved) {
        if (moved) return false;
        const txt = ev.dataTransfer?.getData('text/plain') || '';
        if (txt) {
          const pos =
            view.posAtCoords({ left: ev.clientX, top: ev.clientY })?.pos ??
            view.state.selection.from;
          view.dispatch(view.state.tr.insertText(txt, pos));
        }
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      fn?.(editor.getMarkdown());
      selection?.(editor);
    },
    onSelectionUpdate: ({ editor }) => selection?.(editor),
  });
}

// Colors live in editor.css so they can be overridden per theme/shadow root.
const palette = HighlightStyle.define([
  { tag: [t.heading, t.strong], class: 'cm-hl-strong' },
  { tag: t.emphasis, class: 'cm-hl-em' },
  { tag: [t.link, t.url], class: 'cm-hl-link' },
  { tag: [t.monospace, t.string, t.special(t.string)], class: 'cm-hl-string' },
  {
    tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.bool, t.null, t.atom],
    class: 'cm-hl-keyword',
  },
  {
    tag: [t.meta, t.processingInstruction, t.propertyName, t.labelName, t.typeName],
    class: 'cm-hl-meta',
  },
  { tag: t.comment, class: 'cm-hl-comment' },
  { tag: [t.number, t.constant(t.variableName)], class: 'cm-hl-number' },
  { tag: t.function(t.variableName), class: 'cm-hl-fn' },
  { tag: t.punctuation, class: 'cm-hl-punct' },
]);

function editorLanguage(filename) {
  const f = String(filename || '');
  if (f === 'SKILL.md') return yamlFrontmatter({ content: markdown() });
  const ext = f.toLowerCase().split('.').pop();
  const lang = {
    md: markdown,
    markdown,
    py: python,
    json,
    yml: yaml,
    yaml,
    js: javascript,
    mjs: javascript,
    cjs: javascript,
  }[ext];
  return lang ? lang() : [];
}

function lineEnding(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/(?:^|[^\r])\n/g) || []).length;
  return crlf && crlf >= lf ? '\r\n' : '\n';
}

export function code(parent, filename, text, onChange, readOnly = false) {
  const source = String(text ?? '');
  const sep = lineEnding(source);
  const ro = !!readOnly;
  return new EditorView({
    parent,
    doc: source,
    extensions: [
      editorLanguage(filename),
      EditorState.tabSize.of(2),
      ...(sep === '\r\n' ? [EditorState.lineSeparator.of('\r\n')] : []),
      ...(ro ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
      lineNumbers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      drawSelection(),
      history(),
      bracketMatching(),
      indentOnInput(),
      EditorView.lineWrapping,
      syntaxHighlighting(palette),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      EditorView.contentAttributes.of({
        'aria-label': 'Source code',
        ...(ro ? { 'aria-readonly': 'true' } : {}),
      }),
      EditorView.updateListener.of((v) => {
        if (v.docChanged) onChange?.(v.state.sliceDoc());
      }),
    ],
  });
}
