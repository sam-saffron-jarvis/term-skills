// Keep the editor and its dependencies off the initial chat path.
export function activate(ui) {
  if (!ui.skills || location.pathname.includes('/widgets/')) return;
  const sidebar = ui.root.querySelector('#sidebarContent');
  if (!sidebar || sidebar.querySelector('#termSkillsButton')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'widgets-sidebar-btn';
  btn.id = 'termSkillsButton';
  btn.innerHTML = `<svg class="sidebar-action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/></svg><span>Skills</span><span hidden class="new-chat-draft-dot" aria-hidden="true"></span>`;
  const place = () => {
    const actions = sidebar.querySelector('.sidebar-actions');
    const after =
      actions?.querySelector('#widgetsOpenBtn') || actions?.querySelector('#newChatBtn');
    if (after && after.nextElementSibling !== btn) after.after(btn);
  };
  place();
  const actions = sidebar.querySelector('.sidebar-actions');
  if (actions) new MutationObserver(place).observe(actions, { childList: true });
  let module;
  async function open(requested) {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      module ??= import('./studio.js').then(({ studio }) =>
        studio(ui, (dirty) => {
          btn.lastElementChild.hidden = !dirty;
          btn.classList.toggle('has-draft', dirty);
          btn.title = dirty ? 'Skills · unsaved changes' : 'Skills';
        }),
      );
      const view = await module;
      btn.disabled = false;
      view(requested);
    } catch (err) {
      module = null;
      alert('Could not open Skills. Reload the page and try again.\n' + err.message);
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  }
  btn.onclick = () => open();
  const link = new URL(location.href).searchParams.get('skills');
  if (link !== null) open(link === '1' ? undefined : link);
}
