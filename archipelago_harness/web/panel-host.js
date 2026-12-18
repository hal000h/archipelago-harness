// The side panel. Two kinds of content:
// - a bot's own template (trusted): rendered in a shadow root, so its styles stay inside. Buttons with
//   data-action="name" (and data-args='{"json": 1}') call the bot's @action; a <form data-action> sends
//   its fields; data-say="text" sends a chat message.
// - HTML the model wrote with draw_panel (untrusted): shown in a sandboxed iframe that can run its own
//   scripts but can't reach the network, the page, or the bot's actions. Only data-say works there.
//
// Two panes (templates only): put the template in <div data-pane="first"> and <div data-pane="second">.
// The second stays hidden until a button with data-pane-open is clicked (it can carry a data-action too,
// to fill the pane); data-pane-close hides it again. On wide screens the panel widens to show both side by
// side; where that doesn't fit (phones, landscape phones, small windows) the first slides out to the left
// and the second slides in from the right, so give the second pane a data-pane-close button to come back. The second pane stays open when the panel updates.

const SANDBOX_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:";
const BRIDGE = `<script>
document.addEventListener('click', e => {
  const el = e.target.closest && e.target.closest('[data-say]');
  if (el) parent.postMessage({ harness: 'say', text: String(el.dataset.say) }, '*');
});
</script>`;
const PANE_STYLE = `<style>
  :host(.hp-panes) { display: flex; height: 100%; }
  :host(.hp-panes) > [data-pane] { box-sizing: border-box; min-width: 0; overflow-y: auto; overscroll-behavior: contain; padding: 14px 18px 18px; }
  :host(.hp-panes) > [data-pane]:focus { outline: none; }
  /* side by side */
  :host(.hp-panes:not(.hp-slide)) > [data-pane="first"] { flex: 1; }
  :host(.hp-panes.expanded:not(.hp-slide)) > [data-pane="first"] { flex: 0 0 min(404px, 50%); }
  :host(.hp-panes:not(.hp-slide)) > [data-pane="second"] { display: none; flex: 1; border-left: 1px solid #e3e8f2; }
  :host(.hp-panes.expanded:not(.hp-slide)) > [data-pane="second"] { display: block; }
  /* one at a time: the host is twice the panel's width and slides (harness.css) */
  :host(.hp-panes.hp-slide) > [data-pane] { flex: 0 0 50%; }
</style>`;
// Two panes sit side by side only where each gets about 320px beside the chat; anywhere narrower (phones,
// phones in landscape, small windows) they slide. Templates can style either with :host(.hp-slide).
const slide = matchMedia('(max-width: 1083px)');

/** The minimise button's icon: the panel's and the chat's. */
export const MINIMISE_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 12h12"/></svg>';

const SANDBOX_BASE = '<style>html{font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#18213d}body{margin:14px 18px 18px}</style>';

export class PanelHost {
  constructor(root, { onAction, onSay, onMinimise, emptyText = '' }) {
    this.root = root;
    this.cb = { onAction, onSay, onMinimise };
    this.emptyText = emptyText;
    this.current = null;
    this.expandedFor = null;     // the panel whose second pane is showing; kept when it updates
    this.opener = null;          // the data-pane-open button last used, to give focus back to
    slide.addEventListener('change', () => this.#syncPanes());
    window.addEventListener('message', e => {
      const frame = this.root.querySelector('iframe');
      if (!frame || e.source !== frame.contentWindow) return;      // only our sandbox
      if (e.data?.harness === 'say' && typeof e.data.text === 'string' && e.data.text.trim()) {
        this.cb.onSay(e.data.text.slice(0, 2000));
      }
    });
    this.showEmpty();
  }

  /** The template's host element (its shadow root holds the panel), if a template is showing. */
  get #content() { return this.root.querySelector('.hp-content'); }

  showEmpty() {
    this.current = null;
    this.root.classList.remove('open', 'expanded', 'hp-slide');
    this.root.innerHTML = `<div class="hp-empty"></div>`;
    this.root.firstChild.textContent = this.emptyText;
  }

  open({ panel_id, title, html, sandboxed }) {
    this.current = { panelId: panel_id, sandboxed };
    if (this.expandedFor !== panel_id) this.expandedFor = null;
    this.root.classList.remove('expanded', 'hp-slide');
    this.root.classList.add('open');
    this.root.innerHTML = `
      <div class="hp-head"><h2 class="hp-title"></h2>
        <button type="button" class="hp-min" aria-label="Minimise the panel" title="Minimise">${MINIMISE_ICON}</button></div>
      <div class="hp-body"></div>`;
    this.root.querySelector('.hp-title').textContent = title;
    this.root.querySelector('.hp-min').addEventListener('click', () => {
      this.showEmpty();
      this.cb.onMinimise(panel_id, title);
    });
    const body = this.root.querySelector('.hp-body');
    if (sandboxed) {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');               // no same-origin, forms, popups or navigation
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.title = title;
      frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">${SANDBOX_BASE}${BRIDGE}${html}`;
      body.append(frame);
      return;
    }
    const host = document.createElement('div');
    host.className = 'hp-content';
    body.append(host);
    const shadow = host.attachShadow({ mode: 'open' });
    this.#render(html);
    shadow.addEventListener('click', e => this.#click(e));
    shadow.addEventListener('submit', e => this.#submit(e));
  }

  update({ panel_id, html }) {
    if (this.current?.panelId !== panel_id || this.current.sandboxed) return;
    const body = this.root.querySelector('.hp-body');
    const shadow = this.#content?.shadowRoot;
    if (!shadow) return;
    const tops = [body, ...shadow.querySelectorAll('[data-pane]')].map(el => el.scrollTop);
    this.#render(html);
    [body, ...shadow.querySelectorAll('[data-pane]')].forEach((el, i) => { el.scrollTop = tops[i] ?? 0; });
  }

  /** Show the second pane, if this panel has one. */
  expand() {
    if (!this.current || this.expandedFor === this.current.panelId) return;
    this.expandedFor = this.current.panelId;
    this.#syncPanes();
    this.#focusPane('second');
  }

  collapse() {
    if (!this.current || this.expandedFor !== this.current.panelId) return;
    this.expandedFor = null;
    this.#syncPanes();
    (this.opener?.isConnected ? this.opener : this.#content?.shadowRoot.querySelector('[data-pane="first"]'))?.focus({ preventScroll: true });
  }

  #render(html) {
    const host = this.#content;
    const shadow = host.shadowRoot;
    shadow.innerHTML = html + PANE_STYLE;
    const panes = !!shadow.querySelector('[data-pane="first"]') && !!shadow.querySelector('[data-pane="second"]');
    host.classList.toggle('hp-panes', panes);
    this.root.querySelector('.hp-body').classList.toggle('hp-panes', panes);
    this.#syncPanes();
  }

  #syncPanes() {
    const host = this.#content;
    if (!host || !this.current) return;
    const on = this.expandedFor === this.current.panelId && host.classList.contains('hp-panes');
    const sliding = slide.matches && host.classList.contains('hp-panes');
    host.classList.toggle('hp-slide', sliding);
    host.classList.toggle('expanded', on);
    this.root.classList.toggle('hp-slide', sliding);
    this.root.classList.toggle('expanded', on);
    const first = host.shadowRoot.querySelector('[data-pane="first"]');
    const second = host.shadowRoot.querySelector('[data-pane="second"]');
    if (first) first.inert = on && sliding;                 // the pane slid off screen can't be reached
    if (second) second.inert = !on;
  }

  #focusPane(which) {
    const pane = this.#content?.shadowRoot.querySelector(`[data-pane="${which}"]`);
    if (!pane) return;
    pane.scrollTop = 0;
    pane.tabIndex = -1;
    pane.focus({ preventScroll: true });
  }

  close(panelId) {
    if (!panelId || this.current?.panelId === panelId) this.showEmpty();
  }

  #click(e) {
    if (e.target.closest('[data-pane-close]')) { this.collapse(); return; }
    const opener = e.target.closest('[data-pane-open]');
    if (opener) { this.opener = opener; this.expand(); }     // and on to its data-action, if it has one
    const say = e.target.closest('[data-say]');
    if (say) { this.cb.onSay(say.dataset.say); return; }
    const el = e.target.closest('[data-action]');
    if (!el || el.tagName === 'FORM') return;
    let args = {};
    try { args = el.dataset.args ? JSON.parse(el.dataset.args) : {}; } catch { console.warn('bad data-args', el); }
    this.cb.onAction(this.current.panelId, el.dataset.action, args);
  }

  #submit(e) {
    const form = e.target.closest('form[data-action]');
    if (!form) return;
    e.preventDefault();
    const args = {};
    for (const [k, v] of new FormData(form)) {
      if (k in args) args[k] = [].concat(args[k], v);
      else args[k] = v;
    }
    this.cb.onAction(this.current.panelId, form.dataset.action, args);
  }
}
