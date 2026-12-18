import { i, fileIcon, weatherArt } from './art.js';
import { read, patch, rich, canRich, code, esc as e, html } from './editors.js';
import {
  load,
  ensure,
  materialize,
  createDraft,
  changed,
  save as writeBundle,
  validName,
  validPath,
} from './bundle.js';
import { propose } from './assistant.js';
import { diffLines } from 'diff';
import base from './base.css';
import design from './design.css';
import syntax from './editor.css';

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl',
  count = (x) => Object.keys(x).length,
  simple = (s) => s.split('/').pop();
const button = (a, c, cls = '', title = '', v = '') =>
  `<button type="button" data-a="${a}" ${v !== '' ? `data-v="${e(v)}"` : ''} class="${cls}" ${title ? `title="${e(title)}" aria-label="${e(title)}"` : ''}>${c}</button>`;
const ib = (a, n, title, cls = '', v = '', size = 17) =>
  button(a, i(n, size), 'ib ' + cls, title, v);
const opt = (a, n, label, val = '', cls = '') =>
  button(a, i(n, 16) + e(label), 'option ' + cls, '', val);
const help = (t) => ib('help', 'Info', t, 'help', t, 14);
const size = (s) => new TextEncoder().encode(s).length;
const tokens = (s) => '~' + Math.ceil((s || '').length / 4).toLocaleString() + ' tokens';
function decode(x) {
  try {
    return decodeURIComponent(x);
  } catch {
    return x;
  }
}
const tools = [
  ['Heading2', 'Heading', 'heading'],
  null,
  ['Bold', 'Bold', 'bold'],
  ['Italic', 'Italic', 'italic'],
  ['Code', 'Inline code', 'code'],
  ['Link2', 'Insert link', 'link'],
  null,
  ['List', 'Bullet list', 'bulletList'],
  ['ListOrdered', 'Numbered list', 'orderedList'],
  ['Quote', 'Quote', 'blockquote'],
  ['SquareCode', 'Code block', 'codeBlock'],
];
function toolbar() {
  return `<div class="bar">${tools.map((t) => (t ? ib('format', t[0], t[1], 'format', t[2], 16) : '<span class="divider"></span>')).join('')}${button('insert', i('Paperclip', 15) + '<span>Insert file</span>' + i('ChevronDown', 13), 'insert push', 'Insert a link to a bundled file')}</div>`;
}
function fit(t) {
  t.style.height = 'auto';
  t.style.height = t.scrollHeight + 2 + 'px';
}
const textField = (label, id, value = '', holder = '', extra = '') =>
  `<label class="field">${e(label)}<input id="${id}" value="${e(value)}" placeholder="${e(holder)}" ${extra}></label>`;
const sample = (v, tag = 'sample') =>
  button(tag, e(v) + i('ArrowUpRight', 15, 'push'), 'example', '', v);
const nativePath = (s) =>
  s.editable ? '~/.config/term-llm/skills/' + s.name : s.source + ' / ' + s.name;
const manifest = (s) =>
  Object.hasOwn(s.files, 'SKILL.md')
    ? 'SKILL.md'
    : Object.keys(s.files).find((k) => k.toLowerCase() === 'skill.md');
const unsaved = (s) => s?.files && (s.fresh || changed(s).length > 0);
const icons = [
  ['weather', 'CloudSun', '#e18b18'],
  ['repo|git|code', 'GitBranch', '#895bcf'],
  ['playwright|browser', 'PanelsTopLeft', '#18856b'],
  ['calendar', 'CalendarDays', '#cb5060'],
  ['maps', 'MapPin', '#298960'],
  ['podcast|music', 'Headphones', '#c44480'],
  ['ai-papers|literature', 'BookOpen', '#477ac7'],
  ['wine', 'Wine', '#ae4d64'],
  ['mail', 'Mail', '#5c74cd'],
  ['sonos', 'Music', '#11878f'],
  ['jobs', 'Clock3', '#8159dc'],
  ['memory', 'Layers', '#5174c2'],
  ['video|remotion|image', 'Image', '#8856be'],
  ['mini|lab', 'Cpu', '#188976'],
  ['social|twitter|search', 'MessageCircle', '#4977cc'],
  ['widget', 'LayoutGrid', '#c07434'],
];
const colors = ['#3172ba', '#bd6f2a', '#18866c', '#8055ca', '#277e91', '#bd4a74'];
function symbol(s, hero = false) {
  const hit = icons.find(([pattern]) => new RegExp(pattern).test(s.name));
  const icon =
    hit?.[1] ||
    ['ScrollText', 'FileStack', 'Box', 'Blocks', 'Terminal', 'BookMarked'][s.name.length % 6];
  const color = hit?.[2] || colors[(s.name.charCodeAt(0) + s.name.length) % colors.length];
  if (hero)
    return icon === 'CloudSun'
      ? weatherArt
      : `<div class="otherArt" style="--ink:${color}">${i(icon, 33)}</div>`;
  return `<span class="skill-icon" style="color:${color}">${i(icon, 17)}</span>`;
}
function newPath(s, path, except = '') {
  if (!validPath(path) || /^skill\.md$/i.test(path))
    throw Error('Use a relative file path, such as references/notes.md.');
  if (
    Object.keys(s.files).some(
      (p) => p !== except && (p === path || p.startsWith(path + '/') || path.startsWith(p + '/')),
    )
  )
    throw Error('A file or folder already uses that path.');
}
function difference(s, proposed) {
  const rows = proposed ? Object.keys(proposed) : changed(s),
    before = proposed ? s.files : s.saved,
    after = proposed || s.files;
  return rows
    .map((f) => {
      const left = before[f] ?? '',
        right = after[f] ?? '';
      const label = !Object.hasOwn(after, f)
        ? 'Removed'
        : !Object.hasOwn(before, f)
          ? 'Added'
          : 'Modified';
      let output = '';
      if (typeof left !== 'string' || typeof right !== 'string') output = 'Binary file';
      else if (left.length + right.length > 300000)
        output = 'Large file · review in the source editor';
      else {
        const parts = diffLines(left, right, { timeout: 90 });
        output = parts
          ? parts
              .map((c) => {
                const lines = c.value.replace(/\n$/, '').split('\n');
                if (!c.added && !c.removed && lines.length > 6)
                  lines.splice(2, lines.length - 4, '…');
                return lines
                  .map(
                    (t) =>
                      `<span class="${c.added ? 'added' : c.removed ? 'removed' : ''}">${c.added ? '+' : c.removed ? '−' : ' '} ${e(t)}\n</span>`,
                  )
                  .join('');
              })
              .join('')
          : 'Open the source to review this large change.';
      }
      const mode =
        !proposed && !!s.exec[f] !== !!s.savedExec[f]
          ? s.exec[f]
            ? ' · executable'
            : ' · not executable'
          : '';
      return `<div class="diff"><div>${fileIcon(f)}<b>${e(f)}</b><span class="push sub">${label}${mode}</span></div><pre>${output}</pre></div>`;
    })
    .join('');
}
function remember(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}
function recall(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function studio(ui, signalDirty) {
  const api = ui.skills,
    win = document.createElement('dialog');
  win.id = 'termSkillsWindow';
  win.setAttribute('aria-label', 'Skills');
  const shell = document.createElement('div'),
    dom = shell.attachShadow({ mode: 'open' });
  win.append(shell);
  ui.mount.append(win);
  const style = document.createElement('style');
  style.textContent = base + '\n' + design + '\n' + syntax;
  dom.innerHTML = `<div id="app"><aside id="side"></aside><button id="overlay" aria-label="Dismiss sidebar" data-a="dismiss"></button><main><header id="top"></header><div id="scroll"><div id="sheet"><div id="hero"></div><section id="editor"><div id="tabs"></div><div id="body"></div></section><aside id="inspector"></aside></div></div><footer id="status"></footer></main></div><div id="pop" hidden></div><dialog id="dialog" aria-labelledby="dialogTitle"></dialog><div id="toast" role="status" hidden></div>`;
  dom.prepend(style);
  const $ = (q, el = dom) => el.querySelector(q),
    $$ = (q, el = dom) => [...el.querySelectorAll(q)],
    app = $('#app'),
    side = $('#side'),
    pop = $('#pop'),
    dialog = $('#dialog');
  const media = matchMedia('(prefers-color-scheme: dark)');
  const theme = () => shell.toggleAttribute('data-dark', media.matches);
  theme();
  media.addEventListener('change', theme);
  const key = 'term-skills:' + location.pathname + ':',
    savedPins = recall(key + 'pins', []),
    pins = new Set(Array.isArray(savedPins) ? savedPins : []);
  let data = [],
    cur,
    root = 'SKILL.md',
    filter = 'all',
    query = '',
    editor,
    noticeTimer,
    modalAction,
    checkTimer,
    previewTimer,
    aiRequest,
    busy = false,
    nested = true,
    validation,
    checkId = 0,
    previewId = 0,
    dialogId = 0;
  const name = (s) => s.name;
  const dirty = () => data.some(unsaved);
  const warn = (ev) => {
    ev.preventDefault();
    ev.returnValue = true;
  };
  function track() {
    const d = dirty();
    signalDirty(d);
    window[d ? 'addEventListener' : 'removeEventListener']('beforeunload', warn);
  }
  function toast(msg) {
    clearTimeout(noticeTimer);
    const t = $('#toast');
    t.innerHTML = `${i('CircleCheck', 17)}<span>${e(msg)}</span>`;
    t.hidden = false;
    noticeTimer = setTimeout(() => (t.hidden = true), 3000);
  }
  function closePop() {
    pop.hidden = true;
    pop.innerHTML = '';
  }
  function menu(at, txt) {
    pop.innerHTML = txt;
    pop.hidden = false;
    const r = at.getBoundingClientRect(),
      w = pop.offsetWidth,
      h = pop.offsetHeight;
    pop.style.left =
      Math.max(
        8,
        Math.min(innerWidth - w - 8, r.left + w > innerWidth - 8 ? r.right - w : r.left),
      ) + 'px';
    pop.style.top =
      Math.max(
        6,
        Math.min(
          innerHeight - h - 8,
          r.bottom + h + 6 > innerHeight && r.top > h ? r.top - h - 6 : r.bottom + 5,
        ),
      ) + 'px';
  }
  function modal(title, body, action = '', handler, cls = '', icon = '') {
    closePop();
    dialogId++;
    dialog.className = cls;
    dialog.innerHTML = `<div><div class="dhead"><h2 id="dialogTitle">${icon ? i(icon, 21, icon === 'Sparkles' ? 'violet' : '') : ''}${e(title)}</h2>${ib('close', 'X', 'Close')}</div><div class="dbody">${body}<div id="err" role="alert"></div></div>${action ? `<div class="dfoot">${action === 'Done' || action === 'Close' ? '' : button('close', 'Cancel', 'btn')}<button type="button" data-a="confirm" class="btn primary ${cls.includes('delete') ? 'red' : ''}">${e(action)}</button></div>` : ''}</div>`;
    modalAction = handler;
    if (!dialog.open) dialog.showModal();
    const focus = $('[autofocus]', dialog);
    if (focus) focus.focus();
    dialog.scrollTop = 0;
  }
  function close() {
    closePop();
    previewId++;
    dialogId++;
    clearTimeout(previewTimer);
    aiRequest?.abort();
    aiRequest = null;
    dialog.close();
    modalAction = null;
  }
  function clearPanels() {
    app.classList.remove('mobile-side', 'mobile-files');
    closePop();
  }
  function fail(msg) {
    $('#err').textContent = msg;
    $('#err').scrollIntoView({ block: 'nearest' });
  }
  function error(err) {
    const msg = err?.message || 'Something went wrong.';
    if (err?.status === 409) {
      modal(
        'Changed on disk',
        `<p>${e(msg)}</p><p class="note">Your edits are still here. Copy anything you want to keep before reloading from disk.</p>`,
        'Keep editing',
        close,
        '',
        'GitCompareArrows',
      );
      if (cur && !cur.fresh)
        $('.dfoot').innerHTML =
          button('revert', 'Reload from disk', 'btn') +
          button('close', 'Keep editing', 'btn primary');
      return;
    }
    if (dialog.open) fail(msg);
    else modal('Skills', `<p>${e(msg)}</p>`, 'Close', close, '', 'CircleAlert');
  }
  async function run(fn) {
    if (busy) return;
    try {
      await fn();
    } catch (err) {
      error(err);
    }
  }
  async function locked(fn) {
    if (busy) return;
    busy = true;
    app.inert = true;
    dialog.inert = true;
    win.setAttribute('aria-busy', 'true');
    try {
      return await fn();
    } finally {
      busy = false;
      app.inert = false;
      dialog.inert = false;
      win.removeAttribute('aria-busy');
    }
  }
  function exit() {
    if (busy) return;
    if (dialog.open) {
      close();
      return;
    }
    clearPanels();
    win.close();
    const url = new URL(location.href);
    if (url.searchParams.has('skills')) {
      url.searchParams.delete('skills');
      history.replaceState(history.state, '', url);
    }
  }
  function destroy() {
    editor?.destroy();
    editor = null;
    clearTimeout(checkTimer);
    checkId++;
  }
  function blank(msg, canCreate = false) {
    destroy();
    cur = null;
    clearPanels();
    app.classList.remove('focus', 'collapsed');
    list();
    $('#top').innerHTML =
      button('chat', i('ArrowLeft') + 'Back to chat', 'back') +
      button('library', i('PanelLeft') + 'Skills', 'back');
    $('#hero').innerHTML = '';
    $('#tabs').innerHTML = '';
    $('#body').innerHTML =
      `<div class="start">${i('Layers', 34)}<h2>${e(msg)}</h2>${canCreate ? button('create', i('Plus') + 'New skill', 'btn primary') : ''}</div>`;
    $('#inspector').innerHTML = '';
    $('#status').innerHTML = button('refresh', i('RotateCcw', 15) + 'Refresh skills', 'link');
    track();
  }
  async function catalog() {
    const entries = await api.catalog();
    const drafts = data.filter(unsaved);
    const held = new Set(drafts.map(name));
    data = [...drafts, ...entries.filter((x) => !held.has(x.name))].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }
  async function pick(s, path, view) {
    if (!s) {
      blank('Create your first skill', true);
      return;
    }
    if (!s.files) {
      Object.assign(s, await load(api, s));
    }
    const main = manifest(s);
    if (!main) throw Error('No SKILL.md in this skill.');
    const target = path && Object.hasOwn(s.files, path) ? path : s.open || main;
    await ensure(api, s, target);
    if (!s.fold)
      s.fold = new Set(
        Object.keys(s.files).flatMap((k) =>
          k
            .split('/')
            .flatMap((p, j, a) =>
              /^(node_modules|vendor|__pycache__|dist|build|\.venv|target|\.git)$/.test(p)
                ? [a.slice(0, j + 1).join('/')]
                : [],
            ),
        ),
      );
    s.root = main;
    s.open = target;
    s.view = view || s.view || (s.editable ? 'editor' : 'preview');
    cur = s;
    root = main;
    app.classList.remove('focus');
    nested = true;
    remember(key + 'last', s.name);
    render();
    $('.skill.active')?.scrollIntoView({ block: 'nearest' });
  }
  async function refresh(prefer, path, view) {
    await catalog();
    const s =
      data.find((s) => s.name === prefer) ??
      data.find((s) => pins.has(s.name)) ??
      data.find((s) => s.name === 'weather') ??
      data.find((s) => !s.error) ??
      data[0];
    try {
      await pick(s, path, view);
    } catch (err) {
      blank('Could not open ' + (s?.name || 'skill'));
      throw err;
    }
  }
  async function select(id) {
    const s = data.find((s) => s.name === id);
    if (!s) return;
    if (s === cur) {
      if (innerWidth >= 700 && innerWidth < 1050) {
        nested = !nested;
        list();
        return;
      }
      return openFile(root);
    }
    await locked(() => pick(s));
  }
  async function openFile(f) {
    const s = cur;
    if (!Object.hasOwn(s.files, f)) throw Error('File not found in this skill.');
    if (s.open === f) {
      clearPanels();
      return;
    }
    await locked(async () => {
      await ensure(api, s, f);
      s.modes ??= new Map();
      s.modes.set(s.open, s.view);
      s.open = f;
      s.view = s.modes.get(f) || (s.editable ? 'editor' : 'preview');
      render();
    });
  }
  function render(reset = true) {
    const y = reset ? 0 : $('#scroll').scrollTop;
    clearPanels();
    list();
    top();
    hero();
    inspector();
    renderBody();
    $('#scroll').scrollTop = y;
    track();
  }
  function sidebar() {
    side.innerHTML = `<div class="brand"><div class="logomark">${i('Terminal', 19)}</div><b>term-llm</b>${ib('toggle', 'PanelLeft', 'Collapse sidebar', 'push', '', 18)}</div>
<div class="library"><div class="libtitle"><h2>Skills</h2>${button('create', i('Plus', 15) + 'New skill', 'btn dark small', 'New skill')}</div><div class="search">${i('Search', 16)}<input id="query" placeholder="Search skills" aria-label="Search skills" value="${e(query)}" autocomplete="off"><span id="clearfilter"></span></div></div>
<nav id="skillList" aria-label="Skills"></nav><div class="sfoot">${button('chat', i('ArrowLeft') + 'Back to chat', 'back')} ${ib('keys', 'Keyboard', 'Keyboard shortcuts')}</div>`;
    list();
  }
  function row(s) {
    return (
      button(
        'select',
        `${symbol(s)}<span class="truncate">${e(s.name)}</span>${unsaved(s) ? '<em class="dot"></em>' : ''}${s.error ? i('CircleAlert', 14, 'bad') : !s.editable ? i('Eye', 14, 'muted') : ''}${s === cur ? i('ChevronRight', 15, 'push currentarrow') + i(nested ? 'ChevronDown' : 'ChevronRight', 15, 'push medarrow') : ''}`,
        'skill ' + (s === cur ? 'active' : ''),
        '',
        s.name,
      ) + (s === cur && nested ? '<div id="miniTree"></div>' : '')
    );
  }
  const filters = {
    all: 'All skills',
    changed: 'Unsaved changes',
    manual: 'Slash commands',
    auto: 'Model activation',
    readonly: 'Read-only',
    invalid: 'Needs repair',
  };
  function list() {
    const q = query.toLowerCase().trim(),
      matches = data.filter(
        (s) =>
          ({
            all: true,
            changed: unsaved(s),
            manual: s.userInvocable,
            auto: s.modelInvocable,
            readonly: !s.editable,
            invalid: s.error,
          })[filter] &&
          [s.name, s.description, ...Object.keys(s.files || {})]
            .join(' ')
            .toLowerCase()
            .includes(q),
      );
    const stuck = matches.filter((s) => pins.has(s.name)),
      rest = matches.filter((s) => !pins.has(s.name));
    $('#clearfilter').innerHTML = query
      ? ib('clear', 'X', 'Clear search', '', '', 14)
      : '<kbd>/</kbd>';
    $('#skillList').innerHTML =
      (stuck.length
        ? `<div class="group">${i('Pin', 13)}Pinned</div>${stuck.map(row).join('')}`
        : '') +
      `<div class="group">${stuck.length && filter === 'all' ? 'Other skills' : filters[filter]}<span class="num">${rest.length}</span>${ib('filter', 'SlidersHorizontal', 'Filter skills', 'push ' + (filter !== 'all' ? 'blue' : ''), '', 14)}</div>` +
      rest.map(row).join('') +
      (!matches.length && data.length
        ? `<div class="empty">No matching skills.${button('resetfilter', 'Clear filters', 'link')}</div>`
        : '');
    miniTree();
  }
  function top() {
    const s = cur;
    $('#top').innerHTML =
      `<div class="crumbs">${ib('chat', 'ArrowLeft', 'Back to chat', 'smallback')}${button('toggle', i('PanelLeft', 18) + '<span>Skills</span>', 'ib expand', 'Show skills')} ${button('library', 'Skills', 'clib')}<span class="sep">/</span>${button('root', e(name(s)), 'truncate cname')}<span class="sep">/</span><b class="truncate">${e(simple(s.open))}</b></div><div class="actions">${ib('files', 'FolderTree', 'Skill files and invocation', 'compactfiles')} ${button('try', i('Play', 14) + '<span>Try skill</span>', 'btn try', 'Try skill')}<span id="save"></span>${ib('more', 'Ellipsis', 'More actions', 'more', '', 19)}</div>`;
  }
  function hero() {
    const s = cur;
    $('#hero').innerHTML =
      `${symbol(s, true)}<div class="identity"><h1>${s.editable ? button('rename', e(s.name), 'truncate', 'Rename skill') + ib('rename', 'Pencil', 'Edit skill name', '', '', 15) : `<span class="truncate">${e(s.name)}</span>`}</h1><div class="path"><span class="phonepath">${s.fresh ? 'New draft' : s.editable ? 'User skill' : 'Read-only'}</span><span class="widepath" dir="ltr">${e(nativePath(s))}</span>${ib('copy', 'Copy', 'Copy skill path', '', '', 14)}</div></div>${s.editable ? button('assist', i('Sparkles', 16) + '<span>Ask AI</span>', 'btn ai push', 'Ask AI to edit this skill') : button('duplicate', i('Copy', 15) + 'Duplicate', 'btn push')}`;
  }
  function miniTree() {
    const el = $('#miniTree');
    if (!el || !cur) return;
    el.innerHTML =
      Object.keys(cur.files)
        .slice(0, 10)
        .map((k) =>
          button(
            'open',
            fileIcon(k, 14) + '<span class="truncate">' + e(simple(k)) + '</span>',
            'minirow ' + (cur.open === k ? 'current' : ''),
            k,
            k,
          ),
        )
        .join('') + button('files', i('FolderTree', 13) + 'All files', 'minirow miniadd');
  }
  function files() {
    miniTree();
    const dirty = new Set(changed(cur));
    let keys = Object.keys(cur.files).sort((a, b) =>
        a === root ? -1 : b === root ? 1 : a.localeCompare(b),
      ),
      tree = Object.create(null);
    for (const f of keys) {
      let p = tree;
      for (const t of f.split('/').slice(0, -1)) p = p[t] ??= Object.create(null);
      p[simple(f)] = f;
    }
    const treeHtml = (obj, d = 0, base = '') =>
      Object.entries(obj)
        .map(([f, entry]) => {
          const p = base + f,
            fold = cur.fold.has(p),
            file = typeof entry === 'string';
          return file
            ? `<div class="frow ${cur.open === p ? 'selected' : ''}"><button data-a="open" data-v="${e(p)}" title="${e(p)}" style="padding-left:${10 + d * 20}px">${fileIcon(p, 16)}<span class="truncate">${e(f)}</span>${dirty.has(p) ? '<em class="dot"></em>' : ''}</button>${p !== root ? ib('filemenu', 'Ellipsis', 'Actions for ' + p, 'fopts', p, 15) : ''}</div>`
            : `<button class="folder" data-a="fold" data-v="${e(p)}" style="padding-left:${4 + d * 20}px" aria-expanded="${!fold}">${i(fold ? 'ChevronRight' : 'ChevronDown', 13)}${i('Folder', 16)}<span class="truncate">${e(f)}</span></button>${fold ? '' : treeHtml(entry, d + 1, p + '/')}`;
        })
        .join('');
    $('#tree').innerHTML =
      `<div class="sectionhead"><h3>Skill files</h3><span class="num">${keys.length}</span>${cur.editable ? ib('add', 'FilePlus2', 'Add a file', 'push', '', 17) : ''}</div><div class="tree">${treeHtml(tree)}</div>`;
  }
  function invocation() {
    const { meta: m, error } = parsed(),
      ctx = m.context === 'fork';
    const toggle = (k, label, on) =>
      `<label class="switchrow"><span>${label}</span><input type="checkbox" role="switch" data-prop="${k}" ${on ? 'checked' : ''}></label>`;
    $('#invoke').innerHTML =
      `<div class="sectionhead"><h3>Invocation</h3>${help('Control who can activate this skill and where it runs. These options map directly to SKILL.md frontmatter.')}</div>` +
      (error
        ? `<div class="sub">Fix the YAML to edit invocation settings.</div>`
        : `${toggle('user-invocable', 'Slash command', m['user-invocable'] !== false)}${toggle('disable-model-invocation', 'Model activation', m['disable-model-invocation'] !== true)}<label class="fld">Context<select data-prop="context"><option value="main">Current chat</option><option value="fork" ${ctx ? 'selected' : ''}>Forked agent</option></select></label>${ctx ? `<label class="fld">Agent<input data-prop="agent" value="${e(m.agent)}" placeholder="developer"></label>` : ''}<label class="fld">Argument hint<input data-prop="argument-hint" value="${e(m['argument-hint'])}" placeholder="[arguments]"></label>${button('advanced', i('Settings2', 15) + 'Advanced settings', 'adv')}`);
    if (!cur.editable) for (const t of $$('#invoke :is(input,select,button)')) t.disabled = true;
  }
  function inspector() {
    $('#inspector').innerHTML =
      `<div class="mobtitle"><b>${e(name(cur))}</b>${ib('dismiss', 'X', 'Close files')}</div><div id="tree"></div><div id="invoke"></div>`;
    files();
    invocation();
  }
  function parsed(s = cur) {
    return typeof s.files[s.root] === 'string'
      ? read(s.files[s.root])
      : { meta: {}, error: 'The manifest is not valid UTF-8 text.' };
  }
  // Native draft inspection needs the manifest and paths, not the bytes of
  // unedited supporting files. Never pull a whole dependency tree into memory.
  function inspectFiles(s, replace = {}) {
    const draft = Object.create(null);
    for (const f of Object.keys(s.files)) draft[f] = f === s.root ? s.files[f] : '';
    Object.assign(draft, replace);
    if (s.root !== 'SKILL.md') {
      draft['SKILL.md'] = draft[s.root];
      delete draft[s.root];
    }
    const info = typeof draft['SKILL.md'] === 'string' && read(draft['SKILL.md']);
    if (info && !info.error && info.meta.name === undefined)
      draft['SKILL.md'] = patch(draft['SKILL.md'], 'name', s.name);
    return draft;
  }
  async function validate(s, replace = {}) {
    const result = await api.validate(inspectFiles(s, replace));
    if (result.valid && s.editable && result.skill.name !== s.name)
      return {
        valid: false,
        error: `The name must match “${s.name}”. Use Rename skill to change both.`,
      };
    return result;
  }
  function check(delay = 250) {
    clearTimeout(checkTimer);
    const id = ++checkId,
      s = cur;
    validation = null;
    status();
    checkTimer = setTimeout(async () => {
      try {
        const result = await validate(s);
        if (id !== checkId) return;
        validation = result;
        if (result.valid) {
          Object.assign(s, {
            description: result.skill.description,
            modelInvocable: result.skill.modelInvocable,
            userInvocable: result.skill.userInvocable,
          });
          delete s.error;
        } else s.error = result.error;
      } catch (err) {
        if (id !== checkId) return;
        validation = { error: err.message, offline: true };
      }
      status();
      if (s.view === 'raw' && s.open === s.root && !dom.activeElement?.closest('#invoke'))
        invocation();
    }, delay);
  }
  function status() {
    const diff = changed(cur),
      raw = parsed(),
      dirty = unsaved(cur);
    const sav = $('#save');
    sav.innerHTML = !cur.editable
      ? '<span class="saved">Read-only</span>'
      : dirty
        ? button(
            'save',
            (cur.fresh ? 'Create skill' : 'Save') + `<kbd>${mod === '⌘' ? '⌘S' : 'Ctrl S'}</kbd>`,
            'btn primary',
            cur.fresh ? 'Create skill' : 'Save changes',
          )
        : button('saved', i('Check', 15) + 'Saved', 'saved', 'No unsaved changes');
    const bad = validation && !validation.valid;
    $('#status').innerHTML =
      button(
        'validate',
        i(bad ? 'CircleAlert' : !validation ? 'Clock3' : 'CircleCheck', 14) +
          (!validation
            ? 'Checking…'
            : bad
              ? validation.offline
                ? 'Check failed'
                : 'Needs attention'
              : 'Valid skill'),
        bad ? 'bad' : validation ? 'ok' : 'muted',
        'Check skill structure',
      ) +
      `<span class="divider"></span><span class="estimate" title="Estimated from Markdown length, excluding bundled files">${tokens(raw.body || '')}</span>` +
      (dirty
        ? button(
            'diff',
            i('GitCompareArrows', 14) + `${diff.length} changed`,
            'link push',
            'Review changes',
          )
        : `<span class="push scope">${i('User', 13)}${cur.editable ? 'User skill' : 'Read-only'}</span>`) +
      button('invoke', i('SlidersHorizontal', 14) + 'Invocation', 'link compactfiles');
    const c = $('#dc');
    if (c) {
      const n = size($('#desc').value);
      c.textContent = n.toLocaleString() + ' / 1,024';
      c.classList.toggle('bad', n > 1024);
    }
    const st = $('.rawstat'),
      value = cur.files[cur.open];
    if (st && typeof value === 'string')
      st.textContent = `${value.split('\n').length} lines · ${size(value).toLocaleString()} bytes`;
    const fileNum = $('#filecount');
    if (fileNum) fileNum.textContent = count(cur.files);
    const errorBox = $('#rawerror');
    if (errorBox) {
      errorBox.textContent = validation?.error || '';
      errorBox.hidden = !errorBox.textContent;
    }
    track();
  }
  function update(f, value) {
    if (!cur.editable || cur.files[f] === value) return;
    const was = unsaved(cur),
      wasFile = changed(cur).includes(f);
    cur.files[f] = value;
    if (was !== unsaved(cur)) list();
    if (wasFile !== changed(cur).includes(f)) files();
    if (f === root) check();
    else status();
  }
  function setMeta(k, v) {
    update(root, patch(cur.files[root], k, v));
  }
  function renderBody() {
    destroy();
    const s = cur,
      f = s.open,
      main = f === root,
      obj = parsed(),
      m = obj.meta,
      binary = typeof s.files[f] !== 'string',
      md = !binary && /\.md$/i.test(f);
    if (!md || (main && obj.error)) s.view = 'raw';
    if (!s.editable && s.view === 'editor') s.view = 'preview';
    const modes = binary
      ? [['raw', 'File', 'Binary']]
      : md
        ? [
            ...(s.editable ? [['editor', 'Settings2', 'Editor']] : []),
            ['raw', 'CodeXml', 'Raw'],
            ['preview', 'Eye', 'Preview'],
          ]
        : [['raw', 'CodeXml', 'Source']];
    $('#tabs').innerHTML =
      (!main
        ? `<span class="fname">${fileIcon(f)}<b class="truncate">${e(simple(f))}</b></span>`
        : '') +
      modes
        .map(([val, ic, l]) =>
          button(
            'view',
            i(ic, 16) + `<span>${l}</span>`,
            'tab ' + (val === s.view ? 'chosen' : ''),
            l,
            val,
          ),
        )
        .join('') +
      `<div class="push tabend">${button('files', i('FolderTree', 15) + '<span>Files</span><span id="filecount" class="num"></span>', 'compactfiles filebtn', 'Skill files')}${!main ? ib('filemenu', 'Ellipsis', 'File actions', '', f) : ''}${ib('focus', app.classList.contains('focus') ? 'Minimize2' : 'Maximize2', app.classList.contains('focus') ? 'Exit focus mode' : 'Focus editor', '', '', 15)}</div>`;
    const target = $('#body'),
      src = main ? obj.body : s.files[f];
    if (binary) {
      target.innerHTML = `<div class="start">${fileIcon(f, 38)}<h2>${e(simple(f))}</h2><p>${s.files[f].length.toLocaleString()} bytes · Binary file</p><div class="actions">${button('download', 'Download', 'btn', 'Download file', f)}${s.editable ? button('replace', 'Replace file', 'btn primary', 'Replace file', f) : ''}</div></div>`;
    } else if (s.view === 'editor') {
      const formatted = canRich(src);
      target.innerHTML =
        (main
          ? `<div class="fieldhead"><label for="desc">Description</label>${help('The model sees this before activation. Say what the skill does and when to use it.')}<span id="dc" class="push"></span></div><textarea id="desc" rows="2" spellcheck="true" placeholder="What does this skill do, and when should it be used?">${e(m.description)}</textarea>`
          : '') +
        `<div class="fieldhead instructions"><b>${main ? 'Instructions' : 'Markdown'}</b>${main ? help('Markdown instructions are loaded on activation. Link a file to point the model to additional material.') : ''}</div>${formatted ? `<div class="rich">${toolbar()}<div id="prose" class="prose"></div></div>` : `<div class="sourcehint">${i('CodeXml', 14)} Markdown source · preserves advanced formatting</div><div id="cm"></div>`}`;
      if (main) {
        const d = $('#desc');
        fit(d);
        d.oninput = () => {
          fit(d);
          setMeta('description', d.value);
        };
      }
      const edit = (val) => {
        if (cur !== s || s.open !== f) return;
        const info = parsed(s);
        if (main && info.error) return;
        update(f, (main ? info.head : '') + val);
      };
      if (formatted) {
        const ending = src.includes('\r\n') ? '\r\n' : '\n';
        editor = rich(
          $('#prose'),
          src,
          (val) => edit(val.replace(/\r?\n/g, ending) + (val.endsWith('\n') ? '' : ending)),
          (ed) => $$('.format').forEach((b) => b.classList.toggle('on', ed.isActive(b.dataset.v))),
        );
      } else editor = code($('#cm'), 'instructions.md', src, edit);
    } else if (s.view === 'raw') {
      target.innerHTML = `<div class="rawhead">${fileIcon(f, 16)}<strong class="truncate">${e(f)}</strong><span class="rawstat push"></span>${ib('copycode', 'Copy', 'Copy source', '', '', 15)}</div><div id="rawerror" hidden></div><div id="cm"></div>`;
      editor = code(
        $('#cm'),
        f,
        s.files[f],
        (val) => {
          if (cur === s && s.open === f) update(f, val);
        },
        !s.editable,
      );
    } else
      target.innerHTML = `${main ? `<div class="discovery"><span class="overline">${i('Eye', 15)} Before activation</span><div><code>/${e(m.name || s.name)} ${e(m['argument-hint'])}</code> ${e(m.description)}</div><span class="sub">${m['disable-model-invocation'] ? 'Hidden from model discovery' : 'Discoverable by the model'} · ${m['user-invocable'] === false ? 'No slash command' : 'Slash command enabled'}</span></div><div class="overline">${i('BookOpen', 15)} On activation</div>` : ''}<article class="prose preview">${html(src || '')}</article>`;
    check(30);
  }
  async function showCheck() {
    const result = await validate(cur);
    modal(
      result.valid ? 'Skill checks passed' : 'Check this skill',
      result.valid
        ? `<div class="pass">${i('CircleCheck', 18, 'green')} ${e(cur.name)} · Native validation passed</div><p class="note">The server parsed the manifest and checked file paths. No scripts were run.</p>`
        : `<p class="bad">${e(result.error)}</p>`,
      result.valid ? 'Done' : 'Open raw',
      async () => {
        close();
        if (!result.valid) {
          await openFile(root);
          cur.view = 'raw';
          renderBody();
        }
      },
      '',
      'ShieldCheck',
    );
  }
  function chooseView(v) {
    if (v !== 'raw' && cur.open === root && parsed().error) throw Error(parsed().error);
    cur.view = v;
    renderBody();
    $('#scroll').scrollTop = 0;
  }
  async function save() {
    if (!cur || !cur.editable || !unsaved(cur)) return;
    const s = cur;
    await locked(async () => {
      const checkResult = await validate(s);
      if (!checkResult.valid) throw Error(checkResult.error);
      const fresh = s.fresh;
      try {
        await writeBundle(api, s);
      } catch (err) {
        if (!err.status || err.status >= 500)
          throw Error(
            `Save could not be confirmed. Your draft is still here. Check the files on disk before trying again. ${err.message}`,
          );
        throw err;
      }
      track();
      status();
      list();
      files();
      hero();
      try {
        await refresh(s.name, s.open, s.view);
        toast(fresh ? 'Created ' + s.name : 'Saved ' + s.name);
      } catch {
        toast('Saved. Refresh to see the latest files.');
      }
    });
  }
  function diff() {
    modal(
      'Unsaved changes',
      difference(cur),
      cur.fresh ? 'Create skill' : 'Save changes',
      () => {
        close();
        return save();
      },
      'wide',
      'GitCompareArrows',
    );
    $('.dfoot').insertAdjacentHTML('afterbegin', button('revert', 'Discard', 'ghost danger'));
  }
  function discard() {
    const s = cur;
    modal(
      s.fresh ? 'Discard draft?' : 'Reload from disk?',
      `<p>Discard all unsaved changes to <b>${e(s.name)}</b>${s.fresh ? '' : ' and reopen the saved files'}?</p>`,
      s.fresh ? 'Discard draft' : 'Discard and reload',
      () =>
        locked(async () => {
          const entries = await api.catalog();
          const match = entries.find((x) => x.name === s.name);
          if (match) Object.assign(match, await load(api, match));
          data = data.filter((x) => x !== s);
          if (match) data.push(match);
          close();
          await pick(match || data[0]);
          track();
        }),
      'delete',
      'RotateCcw',
    );
  }
  function checkName(n, except) {
    if (!validName(n)) throw Error('Use 1–64 lowercase letters, digits and single hyphens.');
    if (data.some((s) => s !== except && s.name === n))
      throw Error('A skill or draft already uses that name.');
  }
  async function addDraft(n, files, exec) {
    checkName(n);
    const draft = createDraft(n, files, exec);
    data.unshift(draft);
    query = '';
    $('#query').value = '';
    filter = 'all';
    close();
    await pick(draft);
    toast('Draft ready · not yet saved');
  }
  function rename(copy = false) {
    const s = cur;
    if (!copy && !s.fresh && unsaved(s))
      throw Error('Save or discard your edits before renaming this skill.');
    modal(
      copy ? 'Duplicate skill' : 'Rename skill',
      textField('Name', 'newName', s.name + (copy ? '-copy' : ''), 'my-skill', 'autofocus') +
        `<div class="sub">${copy ? 'Copy the current files into a new draft.' : s.fresh ? 'Change the draft name.' : 'Renames the folder and the manifest now. References in other files are not changed.'}</div>`,
      copy ? 'Open draft' : 'Rename',
      () =>
        locked(async () => {
          const n = $('#newName').value.trim();
          checkName(n, copy ? null : s);
          if (!copy && n === s.name) return close();
          if (copy) {
            const bundle = await materialize(api, s),
              files = Object.create(null),
              exec = Object.create(null);
            for (const [p, v] of Object.entries(bundle)) {
              const k = p === s.root ? 'SKILL.md' : p;
              files[k] = p === s.root ? patch(v.content, 'name', n) : v.content;
              exec[k] = v.executable;
            }
            return addDraft(n, files, exec);
          }
          if (s.fresh) {
            s.files[root] = patch(s.files[root], 'name', n);
            s.name = n;
            close();
            render();
            return;
          }
          await api.rename(s.name, n, { revision: s.revision });
          if (pins.delete(s.name)) {
            pins.add(n);
            remember(key + 'pins', [...pins]);
          }
          close();
          blank('Renamed to ' + n);
          await refresh(n);
          toast('Renamed to ' + n);
        }),
      '',
      copy ? 'Copy' : 'Pencil',
    );
    $('#newName').select();
  }
  function removeSkill() {
    const s = cur;
    if (s.fresh) return discard();
    if (unsaved(s)) throw Error('Save or discard your edits before removing this skill.');
    modal(
      'Remove skill?',
      `<p>This permanently removes <strong>${e(s.name)}</strong> and its entire directory, including scripts, hidden files and assets. This cannot be undone.</p>` +
        textField(`Type ${s.name} to confirm`, 'confirmName', '', '', 'autofocus'),
      'Remove skill',
      () =>
        locked(async () => {
          if ($('#confirmName').value !== s.name) throw Error('Type the skill name exactly.');
          await api.remove(s.name, { revision: s.revision });
          pins.delete(s.name);
          remember(key + 'pins', [...pins]);
          close();
          data = data.filter((x) => x !== s);
          blank('Skill removed');
          await refresh(data[0]?.name);
          toast('Removed ' + s.name);
        }),
      'delete',
      'Trash2',
    );
  }
  function fileForm(old = '', replace = false) {
    const s = cur;
    modal(
      replace ? 'Replace file' : old ? 'Rename file' : 'Add file',
      textField(
        'Path within this skill',
        'filename',
        old,
        'scripts/helper.py',
        replace ? 'readonly' : 'autofocus',
      ) +
        (!old
          ? `<div class="examples">${['scripts/', 'references/', 'assets/'].map((p) => button('prefix', p, 'tag', '', p)).join('')}</div>`
          : '') +
        (old && !replace
          ? '<p class="sub">Update references in your instructions separately.</p>'
          : `<label class="field">${replace ? 'Choose a replacement' : 'Upload a file'}<input type="file" id="upload"></label>${replace ? '' : '<label class="field">Or enter text<textarea id="filetext" rows="5" class="mono" placeholder="Paste code or start with a blank file…"></textarea></label>'}`) +
        `<label class="switchrow"><span>Executable</span><input role="switch" id="exec" type="checkbox" ${old && s.exec[old] ? 'checked' : ''}></label>`,
      replace ? 'Replace in draft' : old ? 'Rename' : 'Add to draft',
      () =>
        locked(async () => {
          const f = $('#filename').value.trim();
          if (!replace) newPath(s, f, old);
          if (old) await ensure(api, s, old);
          const file = $('#upload')?.files[0];
          if (replace && !file) throw Error('Choose a file.');
          if (file?.size > 16 * 1024 * 1024) throw Error('Files must be at most 16 MiB.');
          let value = old ? s.files[old] : $('#filetext').value;
          if (file) {
            const bytes = new Uint8Array(await file.arrayBuffer());
            value = bytes;
            try {
              if (!bytes.includes(0))
                value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
            } catch {}
          }
          s.files[f] = value;
          s.exec[f] = $('#exec').checked;
          if (old && old !== f) {
            delete s.files[old];
            delete s.exec[old];
          }
          s.open = f;
          s.view = 'raw';
          close();
          render();
          toast('Updated draft');
        }),
      '',
      'FilePlus2',
    );
    if ($('#upload'))
      $('#upload').onchange = () => {
        const file = $('#upload').files[0];
        if (!file || replace) return;
        const path = $('#filename');
        path.value = path.value.slice(0, path.value.lastIndexOf('/') + 1) + file.name;
        $('#filetext').disabled = true;
      };
  }
  function removeFile(f) {
    const s = cur;
    modal(
      'Remove file?',
      `<p>Remove <b>${e(f)}</b> from the draft? The file stays on disk until you save.</p>`,
      'Remove from draft',
      () =>
        locked(async () => {
          await ensure(api, s, f);
          delete s.files[f];
          delete s.exec[f];
          if (s.open === f) {
            s.open = s.root;
            s.view = 'editor';
          }
          close();
          render(false);
        }),
      'delete',
      'Trash2',
    );
  }
  async function download(f) {
    const s = cur;
    const contents = await ensure(api, s, f);
    const a = document.createElement('a');
    a.download = simple(f);
    a.href = URL.createObjectURL(new Blob([contents], { type: 'application/octet-stream' }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  const prompts = [
    'Turn a bug report into a minimal reproduction and a regression test plan.',
    'Summarize a research paper, separating evidence from speculation.',
    'Prepare a changelog from git commits, grouped by audience.',
  ];
  const ideas = [
    'Tighten the description',
    'Add two realistic examples',
    'Move the last section into a reference file',
  ];
  let pendingPrompt = '',
    newFields = {};
  function create(mode = 'ai') {
    const ai = mode === 'ai',
      raw = mode === 'raw';
    modal(
      'New skill',
      `<div class="segments">${[
        ['ai', 'Sparkles', 'Draft with AI'],
        ['blank', 'FilePlus2', 'Blank'],
        ['raw', 'CodeXml', 'Paste raw'],
      ]
        .map(([v, ic, l]) => button('createTab', i(ic, 15) + l, mode === v ? 'sel' : '', '', v))
        .join('')}</div>` +
        (ai
          ? `<label class="field">What should the skill do?<textarea id="ask" rows="4" autofocus placeholder="Describe when to use it, what to do, and what a good answer looks like…">${e(pendingPrompt)}</textarea></label><div class="sub" style="margin:14px 0 6px">Try an example</div>${prompts.map((s) => sample(s)).join('')}<p class="note">${i('Sparkles', 15)} Only your request goes to the fast model. Review the draft before saving.</p>`
          : raw
            ? `<label class="field">SKILL.md<textarea id="paste" class="mono" rows="10" autofocus placeholder="---&#10;name: my-skill&#10;description: When to use this skill&#10;---&#10;&#10;## Instructions">${e(newFields.paste)}</textarea></label>`
            : `${textField('Name', 'newName', newFields.newName, 'my-skill', 'autofocus')}<label class="field">Description<textarea id="newDesc" rows="3" placeholder="What should trigger this skill?">${e(newFields.newDesc)}</textarea></label>`) +
        (ai
          ? ''
          : `<p class="note">${i('FilePenLine', 15)} Nothing is written until you choose Create skill in the editor.</p>`),
      ai ? 'Generate draft' : 'Open draft',
      async () => {
        if (ai) return generate(null, $('#ask').value);
        const text = raw
          ? $('#paste').value
          : `---\nname: ${JSON.stringify($('#newName').value.trim())}\ndescription: ${JSON.stringify($('#newDesc').value.trim())}\n---\n\n## Instructions\n\n`;
        const obj = read(text);
        if (obj.error) throw Error(obj.error);
        const n = obj.meta.name;
        checkName(n);
        await addDraft(n, { 'SKILL.md': text });
      },
      'create',
      ai ? 'Sparkles' : 'FilePlus2',
    );
    for (const el of $$('#newName,#newDesc,#paste,#ask'))
      el.oninput = () => {
        if (el.id === 'ask') pendingPrompt = el.value;
        else newFields[el.id] = el.value;
      };
  }
  function assist(val = '') {
    if (typeof cur.files[cur.open] !== 'string') throw Error('Choose a text file first.');
    modal(
      'Ask AI',
      `<div class="sub">${e(cur.name)} / <strong>${e(cur.open)}</strong></div><label class="field">What would you like to change?<textarea autofocus rows="4" id="assist" placeholder="Describe your change…">${e(val)}</textarea></label>${(cur.open === root ? ideas : ['Explain the tricky parts in comments', 'Make this easier to follow without changing behavior']).map((s) => sample(s, 'suggest')).join('')}<p class="note">${i('Sparkles', 15)} Sends this file, its path, the skill name and your request to the fast model. Review the diff before applying.</p>`,
      'Suggest changes',
      () => generate(cur, $('#assist').value),
      '',
      'Sparkles',
    );
  }
  async function generate(s, input) {
    if (aiRequest) return;
    const request = input.trim();
    if (!request) throw Error('Describe the task or pick an example.');
    if (!s) pendingPrompt = request;
    const controller = new AbortController();
    aiRequest = controller;
    modal(
      'Drafting…',
      `<div class="generating"><div class="glow">${i('Sparkles', 24)}</div><p>${e(request.slice(0, 240))}</p></div><p class="sub">Using the configured fast model. No files will be saved.</p>`,
      'Stop',
      close,
      '',
      '',
    );
    $('.dfoot').firstElementChild.remove();
    const id = dialogId;
    function revise() {
      if (s) assist(request);
      else create('ai');
    }
    let reply;
    try {
      const { files: proposal, model } = await propose(ui.ai, request, s, controller.signal);
      if (dialogId !== id) return;
      reply = Object.entries(proposal)
        .map(([f, content]) => f + '\n' + content)
        .join('\n');
      let n = s?.name;
      if (!s) {
        const obj = read(proposal['SKILL.md']);
        if (obj.error) throw Error(obj.error);
        n = obj.meta.name;
        checkName(n);
      }
      if (s) for (const f of Object.keys(proposal)) if (f !== s.open) newPath(s, f);
      const result = s ? await validate(s, proposal) : await api.validate(proposal);
      if (id !== dialogId) return;
      if (!result.valid) throw Error(result.error);
      if (s && Object.keys(proposal).every((f) => proposal[f] === s.files[f]))
        throw Error('The suggestion is identical to the current file.');
      modal(
        s ? 'Review changes' : 'Review draft',
        `<p class="sub">${e(model)} · ${count(proposal)} proposed ${count(proposal) === 1 ? 'file' : 'files'} · nothing saved</p>${difference(s || { files: {} }, proposal)}`,
        s ? 'Apply to draft' : 'Open draft',
        async () => {
          if (!s) return addDraft(n, proposal);
          Object.assign(s.files, proposal);
          close();
          render(false);
          toast('Applied to draft · review and save when ready');
        },
        'wide',
        'Sparkles',
      );
      $('.dfoot').insertAdjacentHTML(
        'afterbegin',
        '<button type="button" class="link ghost" id="revise">Revise request</button>',
      );
      $('#revise').onclick = revise;
    } catch (err) {
      if (id !== dialogId || controller.signal.aborted) return;
      revise();
      fail(err.message || 'The draft could not be generated.');
      if (err.reply || reply)
        $('#err').insertAdjacentHTML(
          'afterend',
          `<details class=\"recovery\"><summary>View original suggestion</summary><textarea class=\"mono\" readonly rows=\"8\">${e(err.reply || reply)}</textarea></details>`,
        );
    } finally {
      if (aiRequest === controller) aiRequest = null;
    }
  }
  function trySkill() {
    const s = cur,
      info = parsed(s),
      m = info.meta,
      manual = m['user-invocable'] !== false;
    modal(
      'Try skill',
      `<div class="sub">Native preview. No model, scripts or MCP servers will run.</div><div class="cmdline"><b>${manual ? '/' : ''}${e(s.name)}</b><input id="args" placeholder="${e(m['argument-hint'] || 'Add arguments…')}" ${manual ? 'autofocus' : 'disabled'}></div><div class="contextline">${i('MessageSquare', 14)}${m.context === 'fork' ? 'Fork · ' + e(m.agent || 'developer') : 'Current chat'} · ${manual ? 'Slash command' : 'Model only'}<span class="push" id="argcost"></span></div><div class="overline">Expanded instructions</div><pre class="sampleout"></pre>`,
      'Done',
      close,
      'wide',
      'Play',
    );
    const input = $('#args'),
      out = $('.sampleout'),
      cost = $('#argcost');
    function show() {
      clearTimeout(previewTimer);
      const id = ++previewId;
      out.textContent = 'Expanding…';
      cost.textContent = '';
      previewTimer = setTimeout(async () => {
        try {
          const { instructions } = await api.preview(inspectFiles(s), input.value);
          if (id !== previewId) return;
          out.textContent = instructions;
          cost.textContent = tokens(instructions);
        } catch (err) {
          if (id === previewId) out.textContent = err.message;
        }
      }, 120);
    }
    input.oninput = show;
    show();
  }
  function advanced() {
    const { meta: m, error } = parsed();
    if (error) throw Error(error);
    const vals = [
      ['mcp', 'MCP servers', 'calendar, maps'],
      ...(m.context === 'fork' ? [['model', 'Model override', 'Agent default']] : []),
      ['compatibility', 'Compatibility', 'e.g. Python 3.12'],
      ['license', 'License', 'e.g. MIT'],
    ];
    modal(
      'Advanced settings',
      '<div class="sub">Optional SKILL.md fields. Use Raw for additional metadata.</div>' +
        vals
          .map(
            ([k, l, h]) =>
              textField(l, k, Array.isArray(m[k]) ? m[k].join(', ') : m[k], h) +
              (k === 'mcp'
                ? '<div class="sub">Comma-separated names of configured servers. Connections start on activation.</div>'
                : ''),
          )
          .join(''),
      'Apply to draft',
      () => {
        let src = cur.files[root];
        for (const [k] of vals) {
          const t = $('#' + k);
          if (t.value === t.defaultValue) continue;
          const v = t.value.trim();
          src = patch(
            src,
            k,
            !v
              ? undefined
              : k === 'mcp'
                ? v
                    .split(',')
                    .map((n) => n.trim())
                    .filter(Boolean)
                : v,
          );
        }
        update(root, src);
        close();
        render(false);
      },
      '',
      'Settings2',
    );
  }
  function format(v) {
    const c = editor.chain().focus();
    if (v === 'link') {
      modal(
        'Insert link',
        textField(
          'Link target',
          'url',
          editor.getAttributes('link').href || '',
          'https://… or references/guide.md',
          'autofocus',
        ),
        'Apply',
        () => {
          const url = $('#url').value.trim();
          if (url && !/^(https?:\/\/|[a-zA-Z.0-9_-]+\/)/.test(url))
            return fail('Use an https:// or relative file link.');
          close();
          if (!url) c.extendMarkRange('link').unsetLink().run();
          else if (editor.state.selection.empty && !editor.isActive('link')) insertLink(url, url);
          else c.extendMarkRange('link').setLink({ href: url }).run();
        },
      );
      return;
    }
    if (v === 'heading') return c.toggleHeading({ level: 2 }).run();
    c['toggle' + v.charAt(0).toUpperCase() + v.slice(1)]().run();
  }
  function insertLink(url, label) {
    editor
      .chain()
      .focus()
      .insertContent([
        { type: 'text', text: label, marks: [{ type: 'link', attrs: { href: url } }] },
        { type: 'text', text: ' ' },
      ])
      .run();
  }
  function library() {
    app.classList.remove('collapsed', 'mobile-files', 'focus');
    if (innerWidth < 700) app.classList.add('mobile-side');
    $('#query')?.focus();
    $('#query')?.select();
  }
  function toggle() {
    if (innerWidth < 700) {
      app.classList.remove('mobile-files');
      app.classList.toggle('mobile-side');
    } else app.classList.toggle('collapsed');
    requestAnimationFrame(() => {
      if ($('#desc')) fit($('#desc'));
    });
  }
  function toggleFocus() {
    app.classList.toggle('focus');
    const b = $('[data-a=focus]');
    b.title = app.classList.contains('focus') ? 'Exit focus mode' : 'Focus editor';
    b.setAttribute('aria-label', b.title);
    b.innerHTML = i(app.classList.contains('focus') ? 'Minimize2' : 'Maximize2', 15);
    $('#scroll').scrollTop = 0;
    if ($('#desc')) fit($('#desc'));
  }
  async function copy(txt) {
    try {
      await navigator.clipboard.writeText(txt);
      toast('Copied');
    } catch {
      modal(
        'Copy text',
        `<textarea class="mono" rows="5" readonly>${e(txt)}</textarea>`,
        'Done',
        close,
      );
      $('textarea', dialog).select();
    }
  }
  function more(_, b) {
    const s = cur,
      pinned = pins.has(s.name);
    menu(
      b,
      (s.editable ? opt('rename', 'Pencil', 'Rename skill') : '') +
        opt('duplicate', 'Copy', 'Duplicate skill') +
        opt('pin', pinned ? 'PinOff' : 'Pin', pinned ? 'Unpin skill' : 'Pin skill') +
        (s.editable ? opt('advanced', 'Settings2', 'Advanced settings') : '') +
        opt('refresh', 'RotateCcw', 'Refresh library') +
        (unsaved(s)
          ? '<hr>' +
            opt('diff', 'GitCompareArrows', 'Review changes') +
            opt('revert', 'RotateCcw', 'Discard changes', '', 'danger')
          : '') +
        (s.editable && !s.fresh
          ? '<hr>' + opt('remove', 'Trash2', 'Remove skill', '', 'danger')
          : ''),
    );
  }
  const actions = {
    confirm: () => modalAction?.(),
    close,
    toggle,
    library,
    dismiss: clearPanels,
    focus: toggleFocus,
    chat: exit,
    create: () => {
      pendingPrompt = '';
      newFields = {};
      create();
    },
    createTab: create,
    sample: (v) => {
      pendingPrompt = v;
      $('#ask').value = v;
      $('#ask').focus();
    },
    suggest: (v) => {
      $('#assist').value = v;
      $('#assist').focus();
    },
    clear: () => {
      query = '';
      $('#query').value = '';
      list();
      $('#query').focus();
    },
    resetfilter: () => {
      filter = 'all';
      actions.clear();
    },
    filter: (_, b) =>
      menu(
        b,
        Object.entries(filters)
          .map(([k, v]) =>
            opt('filterby', k === filter ? 'Check' : '', v, k, k === filter ? '' : 'hideicon'),
          )
          .join(''),
      ),
    filterby: (v) => {
      filter = v;
      list();
    },
    select,
    root: () => openFile(root),
    open: openFile,
    invoke: () => {
      app.classList.remove('mobile-side');
      app.classList.add('mobile-files');
      $('#invoke').scrollIntoView({ block: 'end' });
    },
    files: () => {
      app.classList.remove('mobile-side');
      app.classList.toggle('mobile-files');
      $('#inspector').scrollTop = 0;
    },
    fold: (p) => {
      if (cur.fold.has(p)) cur.fold.delete(p);
      else cur.fold.add(p);
      files();
    },
    more,
    pin: () => {
      if (!pins.delete(cur.name)) pins.add(cur.name);
      remember(key + 'pins', [...pins]);
      list();
      $('.skill.active')?.scrollIntoView({ block: 'nearest' });
    },
    rename: () => rename(),
    duplicate: () => rename(true),
    remove: removeSkill,
    save,
    saved: () => toast('All changes saved'),
    diff,
    validate: () => locked(showCheck),
    revert: discard,
    refresh: () => locked(() => refresh(cur?.name)),
    view: chooseView,
    format,
    assist: () => assist(),
    try: trySkill,
    copy: () => copy(nativePath(cur)),
    copycode: () => copy(cur.files[cur.open]),
    add: () => fileForm(),
    prefix: (v) => {
      const t = $('#filename');
      t.value = v + simple(t.value);
      t.focus();
    },
    insert: (_, b) => {
      const others = Object.keys(cur.files).filter((k) => k !== cur.open);
      menu(
        b,
        others.map((f) => button('insertfile', fileIcon(f) + e(f), 'option', '', f)).join('') +
          (others.length ? '<hr>' : '') +
          opt('add', 'Plus', 'Add file'),
      );
    },
    insertfile: (v) => insertLink(v.split('/').map(encodeURIComponent).join('/'), simple(v)),
    filemenu: (v, b) =>
      menu(
        b,
        opt('copypath', 'Copy', 'Copy relative path', v) +
          opt('download', 'FileInput', 'Download', v) +
          (cur.editable
            ? '<hr>' +
              opt('renamefile', 'Pencil', 'Rename file', v) +
              opt('replace', 'FileInput', 'Replace file', v) +
              opt(
                'chmod',
                cur.exec[v] ? 'Check' : 'SquareTerminal',
                cur.exec[v] ? 'Remove executable bit' : 'Make executable',
                v,
              ) +
              '<hr>' +
              opt('removefile', 'Trash2', 'Remove file', v, 'danger')
            : ''),
      ),
    copypath: copy,
    download,
    replace: (v) => fileForm(v, true),
    renamefile: (v) => fileForm(v),
    removefile: removeFile,
    chmod: (v) =>
      locked(async () => {
        await ensure(api, cur, v);
        cur.exec[v] = !cur.exec[v];
        list();
        files();
        status();
        toast(cur.exec[v] ? 'Marked executable' : 'Executable bit cleared');
      }),
    advanced,
    help: (v, b) => menu(b, `<div class="tip">${e(v)}</div>`),
    keys: () =>
      modal(
        'Keyboard shortcuts',
        [
          [mod + ' + S', 'Save skill'],
          ['/', 'Search skills'],
          [mod + ' + Shift + Enter', 'Try skill'],
          ['Esc', 'Close panel or return to chat'],
        ]
          .map(([k, v]) => `<div class="keyrow">${v}<kbd>${k}</kbd></div>`)
          .join(''),
        'Done',
        close,
        '',
        'Keyboard',
      ),
  };
  dom.addEventListener('pointerdown', (ev) => {
    if (!ev.target.closest('#pop')) closePop();
  });
  dom.addEventListener('mousedown', (ev) => {
    if (ev.target.closest('.bar button')) ev.preventDefault();
  });
  dom.addEventListener('click', (ev) => {
    const a = ev.target.closest('a');
    if (a) {
      ev.preventDefault();
      const f = decode(a.getAttribute('href') || '').replace(/^\.\//, '');
      if (dialog.open) return;
      if (cur && Object.hasOwn(cur.files, f)) run(() => openFile(f));
      else if (/^https?:/.test(f)) copy(f);
      else toast('File not found in this bundle');
      return;
    }
    const b = ev.target.closest('button[data-a]');
    if (!b) return;
    const { a: act, v } = b.dataset;
    if (pop.contains(b)) closePop();
    run(() => actions[act]?.(v, b));
  });
  dom.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.id === 'query') {
      query = t.value;
      list();
    }
    if (t.matches('input[data-prop]:not([type=checkbox])')) {
      run(() => {
        setMeta(t.dataset.prop, t.value || undefined);
        if (cur.view !== 'editor' && cur.open === root) renderBody();
      });
    }
  });
  dom.addEventListener('change', (ev) => {
    const t = ev.target,
      k = t.dataset.prop;
    if (!k || !t.matches('select,input[type=checkbox]')) return;
    run(() => {
      const v =
        t.type === 'checkbox'
          ? t.checked
            ? undefined
            : k === 'user-invocable'
              ? false
              : true
          : t.value === 'main'
            ? undefined
            : t.value;
      setMeta(k, v);
      if (k === 'context' && !v) {
        setMeta('agent', undefined);
        setMeta('model', undefined);
      }
      invocation();
      if (cur.view !== 'editor' && cur.open === root) renderBody();
    });
  });
  function escape() {
    if (busy) return;
    if (dialog.open) return close();
    if (!pop.hidden) closePop();
    else if (app.matches('.mobile-files,.mobile-side')) clearPanels();
    else if (app.matches('.focus')) toggleFocus();
    else if (dom.activeElement?.id === 'query' && query) actions.clear();
    else exit();
  }
  dom.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.defaultPrevented || ev.isComposing) return;
    const cmd = ev.ctrlKey || ev.metaKey;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      escape();
      return;
    }
    if (dialog.open) {
      if (ev.key === 'Enter' && (ev.target.matches('input:not([type=file])') || cmd)) {
        ev.preventDefault();
        run(() => modalAction?.());
      }
      if (cmd && ev.key.toLowerCase() === 's') ev.preventDefault();
      return;
    }
    if (cmd && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      run(save);
    }
    if (cmd && ev.shiftKey && ev.key === 'Enter' && cur) {
      ev.preventDefault();
      run(trySkill);
    }
    if (ev.key === '/' && !ev.target.closest('input,textarea,[contenteditable],select')) {
      ev.preventDefault();
      library();
    }
    if (ev.key === 'Enter' && ev.target.id === 'query') $('.skill')?.click();
  });
  for (const el of [win, dialog])
    el.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      escape();
    });
  window.addEventListener('resize', () => {
    if (!win.open) return;
    if ($('#desc')) fit($('#desc'));
    closePop();
    if (innerWidth >= 700) app.classList.remove('mobile-side');
    if (innerWidth >= 1050) app.classList.remove('mobile-files');
  });
  sidebar();
  return function open(requested) {
    if (win.open) return;
    win.showModal();
    $('#toast').hidden = true;
    if (cur && (unsaved(cur) || dirty()) && !requested) {
      if ($('#desc')) fit($('#desc'));
      return;
    }
    const preferred = requested || cur?.name || recall(key + 'last', '');
    const path = cur?.name === preferred ? cur.open : null,
      view = path ? cur.view : null;
    blank('Loading skills…');
    run(() => locked(() => refresh(preferred, path, view)));
    document.fonts.ready.then(() => {
      if ($('#desc')) fit($('#desc'));
    });
  };
}
