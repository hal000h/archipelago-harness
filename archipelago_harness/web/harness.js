// The chat beside the panel.
//   import { mount } from '/harness/harness.js';
//   mount({ chat: document.querySelector('#chat'), panel: document.querySelector('#panel') });
import { MINIMISE_ICON, PanelHost } from './panel-host.js';

export function mount({ chat, panel, url, title = 'Assistant', emptyPanelText = 'Ask the assistant, and it can draw here.' }) {
  chat.classList.add('hc');
  chat.innerHTML = `
    <div class="hc-head">
      <div class="hc-titlebar"><span class="hc-title"></span><span class="hc-active" aria-live="polite"></span>
        <button type="button" class="hc-restore" hidden></button>
        <button type="button" class="hc-min" aria-label="Minimise the chat" title="Minimise">${MINIMISE_ICON}</button></div>
      <div class="hc-bots" role="toolbar" aria-label="Assistants"></div>
    </div>
    <div class="hc-log" role="log" aria-live="polite"></div>
    <div class="hc-typing" hidden><span></span><span></span><span></span><em></em></div>
    <section class="hc-tasks" hidden>
      <button type="button" class="hc-tasks-head" aria-expanded="true"><span class="hc-tasks-title">Checklist</span><span class="hc-tasks-count"></span></button>
      <ol class="hc-tasks-list"></ol>
    </section>
    <form class="hc-form"><input class="hc-input" autocomplete="off" placeholder="Message" aria-label="Message">
      <button class="hc-send" type="submit">Send</button></form>`;
  const $ = sel => chat.querySelector(sel);
  $('.hc-title').textContent = title;
  $('.hc-tasks-head').addEventListener('click', () => {
    const open = $('.hc-tasks-head').getAttribute('aria-expanded') !== 'true';
    $('.hc-tasks-head').setAttribute('aria-expanded', String(open));
    $('.hc-tasks-list').hidden = !open;
  });
  const log = $('.hc-log');
  const scroll = () => { log.scrollTop = log.scrollHeight; };
  const listeners = {};
  const fire = (type, ev) => (listeners[type] || []).forEach(fn => fn(ev));

  const state = { ws: null, bots: [], active: null, bubbles: new Map(), queue: [], retry: 0, lastSpeaker: null };
  const botName = id => state.bots.find(b => b.id === id)?.name || id;

  const host = new PanelHost(panel, {
    emptyText: emptyPanelText,
    onAction: (panel_id, action, args) => send({ type: 'user.action', panel_id, action, args }),
    onSay: text => sendText(text),
    onMinimise: (panel_id, title) => { send({ type: 'user.minimise_panel', panel_id }); offerRestore(panel_id, title); },
  });

  // A panel the visitor minimised is kept: a button in the chat's header brings it back.
  const restore = $('.hc-restore');
  let minimisedPanel = null;
  function offerRestore(panel_id, name) {      // a falsy panel_id: nothing to offer
    minimisedPanel = panel_id || null;
    restore.hidden = !minimisedPanel;
    if (!minimisedPanel) return;
    restore.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg><span></span>';
    restore.lastChild.textContent = name;
    restore.setAttribute('aria-label', `Restore ${name}`);
    restore.title = `Restore ${name}`;
  }
  restore.addEventListener('click', () => { if (minimisedPanel) send({ type: 'user.restore_panel', panel_id: minimisedPanel }); });

  // --- minimising the chat: it shrinks to its header bar, and clicking the bar brings it back ---
  // The visitor can do it with the header's button. On phones an open panel fills the screen and does
  // it too; the chat, brought back over the panel, then has a bar at the bottom, named after the panel,
  // that goes back to it. When that panel goes, the chat comes back (unless the visitor minimised it).
  const narrow = matchMedia('(max-width: 760px)');
  const head = $('.hc-head');
  const toPanel = document.createElement('button');
  toPanel.type = 'button';
  toPanel.className = 'hc-topanel';
  toPanel.hidden = true;
  document.body.append(toPanel);
  const panelOpen = () => panel.classList.contains('open');
  const panelTitle = () => panel.querySelector('.hp-title')?.textContent || 'Panel';
  const minimised = () => chat.classList.contains('hc-minimised');
  let byPanel = false;                // minimised because a panel opened on a phone, not by the visitor
  function minimise() {
    chat.classList.add('hc-minimised');
    document.body.classList.add('hc-chat-minimised');
    document.body.classList.remove('hc-chat-over-panel');
    head.setAttribute('role', 'button');
    head.setAttribute('aria-label', 'Restore the chat');
    head.tabIndex = 0;
    toPanel.hidden = true;
  }
  function expand({ focus = true } = {}) {
    byPanel = false;
    chat.classList.remove('hc-minimised');
    document.body.classList.remove('hc-chat-minimised');
    for (const a of ['role', 'aria-label', 'tabindex']) head.removeAttribute(a);
    const over = narrow.matches && panelOpen();
    document.body.classList.toggle('hc-chat-over-panel', over);
    toPanel.hidden = !over;
    if (over) {
      toPanel.textContent = panelTitle();
      toPanel.setAttribute('aria-label', `Back to ${panelTitle()}`);
    }
    if (focus) $('.hc-input').focus();
    scroll();
  }
  function makeRoomForPanel() {       // phones: the panel takes the screen, the chat becomes its bar
    if (minimised()) return;
    minimise();
    byPanel = true;
  }
  toPanel.addEventListener('click', makeRoomForPanel);
  $('.hc-min').addEventListener('click', e => { e.stopPropagation(); minimise(); head.focus(); });
  head.addEventListener('click', e => { if (minimised() && !e.target.closest('button')) expand(); });
  head.addEventListener('keydown', e => {
    if (minimised() && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); expand(); }
  });
  let wasOpen = false;
  function syncPanel() {
    const open = panelOpen();
    document.body.classList.toggle('hc-panel-open', open);
    if (open && !wasOpen && narrow.matches) makeRoomForPanel();   // not on every change: the chat may be up over it
    if (!open && wasOpen) {
      document.body.classList.remove('hc-chat-over-panel');     // nothing left to go back to
      toPanel.hidden = true;
      if (byPanel) expand({ focus: false });
    }
    if (open && wasOpen && !toPanel.hidden) toPanel.textContent = panelTitle();
    wasOpen = open;
  }
  new MutationObserver(syncPanel).observe(panel, { attributes: true, attributeFilter: ['class'] });
  narrow.addEventListener('change', () => {
    if (narrow.matches && panelOpen()) makeRoomForPanel();
    else if (byPanel) expand({ focus: false });
  });

  // --- rendering ---------------------------------------------------------------
  function bubble(kind, bot) {
    if (kind === 'bot' && state.lastSpeaker !== bot) {
      const who = document.createElement('div');
      who.className = 'hc-who';
      who.textContent = botName(bot);
      log.append(who);
    }
    state.lastSpeaker = kind === 'bot' ? bot : null;
    const el = document.createElement('div');
    el.className = `hc-msg hc-${kind}`;
    log.append(el);
    scroll();
    return el;
  }
  function notice(text, cls = '') {
    const el = document.createElement('div');
    el.className = `hc-notice ${cls}`;
    el.textContent = text;
    log.append(el);
    state.lastSpeaker = null;
    scroll();
    return el;
  }
  function renderBots() {
    $('.hc-active').textContent = state.active ? `· ${botName(state.active)}` : '';
    const bar = $('.hc-bots');
    bar.replaceChildren(...state.bots.map(b => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = b.name;
      btn.title = b.description;
      btn.setAttribute('aria-pressed', String(b.id === state.active));
      btn.addEventListener('click', () => send({ type: 'user.open', bot: b.id }));
      return btn;
    }));
  }
  function renderTasks(items) {
    $('.hc-tasks').hidden = !items.length;
    $('.hc-tasks-count').textContent = `${items.filter(t => t.status === 'done').length} of ${items.length} done`;
    $('.hc-tasks-list').replaceChildren(...items.map(t => {
      const li = document.createElement('li');
      li.className = `hc-task hc-${t.status}`;
      li.textContent = t.title;
      return li;
    }));
  }
  function disableChips() {
    log.querySelectorAll('.hc-chip').forEach(b => { b.disabled = true; });
  }
  function chips(ev) {
    const box = document.createElement('div');
    box.className = 'hc-chips';
    const picked = new Set();
    const answer = value => { disableChips(); send({ type: 'user.answer', ask_id: ev.ask_id, value }); bubble('user').textContent = [].concat(value).join(', '); };
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', ev.question);
    const ok = document.createElement('button');
    for (const c of ev.choices) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hc-chip';
      b.textContent = c;
      if (ev.multi) b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => {
        if (!ev.multi) return answer(c);
        picked.has(c) ? picked.delete(c) : picked.add(c);
        b.setAttribute('aria-pressed', String(picked.has(c)));
        ok.disabled = !picked.size;
      });
      box.append(b);
    }
    if (ev.multi) {
      ok.type = 'button';
      ok.className = 'hc-chip hc-ok';
      ok.textContent = 'OK';
      ok.disabled = true;
      ok.addEventListener('click', () => answer([...picked]));
      box.append(ok);
    }
    log.append(box);
    scroll();
  }

  // --- server events ---------------------------------------------------------------
  const HANDLERS = {
    'hello': ev => {
      state.bots = ev.bots;
      state.retry = 0;
      renderBots();
      state.queue.splice(0).forEach(m => state.ws.send(JSON.stringify(m)));
    },
    'bot.active': ev => { state.active = ev.bot; renderBots(); },
    'text.delta': ev => {
      const el = state.bubbles.get(ev.message_id) || bubble('bot', ev.bot);
      state.bubbles.set(ev.message_id, el);
      el.textContent += ev.text;
      scroll();
    },
    'text.done': ev => {
      const el = state.bubbles.get(ev.message_id) || bubble('bot', ev.bot);
      state.bubbles.delete(ev.message_id);
      el.innerHTML = markdown(ev.text);
      scroll();
    },
    'ask': ev => { bubble('bot', ev.bot).innerHTML = markdown(ev.question); chips(ev); },
    'panel.open': ev => { offerRestore(null); host.open(ev); },
    'panel.minimised': ev => { host.close(); offerRestore(ev.panel_id, ev.title); },
    'panel.update': ev => host.update(ev),
    'panel.close': ev => { host.close(ev.panel_id); if (ev.panel_id === minimisedPanel) offerRestore(null); },
    'tasks': ev => renderTasks(ev.items),
    'handoff': ev => notice(`${botName(ev.from)} → ${botName(ev.to)}${ev.reason ? `: ${ev.reason}` : ''}`, 'hc-handoff'),
    'status': ev => {
      $('.hc-typing').hidden = ev.state === 'idle';
      $('.hc-typing em').textContent = ev.state === 'thinking' ? `${botName(ev.bot)} is thinking…`
        : `${botName(ev.bot)} is using ${ev.state.slice(5)}…`;
      scroll();
    },
    'open_url': ev => { if (/^https?:\/\//.test(ev.url)) window.open(ev.url, '_blank', 'noopener'); },
    'download': ev => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([ev.text], { type: ev.mime }));
      a.download = ev.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    'error': ev => { notice(ev.message, 'hc-error'); $('.hc-typing').hidden = true; },
    'restored': ev => {
      log.replaceChildren();
      state.lastSpeaker = null;
      for (const m of ev.transcript) {
        if ('user' in m) bubble('user').textContent = m.user;
        else bubble('bot', m.bot).innerHTML = markdown(m.text);
      }
      state.active = ev.active;
      renderBots();
    },
  };

  // --- sending -----------------------------------------------------------------------
  function send(msg) {
    if (state.ws?.readyState === WebSocket.OPEN && state.bots.length) state.ws.send(JSON.stringify(msg));
    else state.queue.push(msg);
  }
  function sendText(text) {
    text = String(text).trim();
    if (!text) return;
    disableChips();
    bubble('user').textContent = text;
    send({ type: 'user.message', text });
  }
  $('.hc-form').addEventListener('submit', e => {
    e.preventDefault();
    sendText($('.hc-input').value);
    $('.hc-input').value = '';
  });

  // --- connection ------------------------------------------------------------------
  // A reconnect starts a new session for now; a session store will bring the conversation back.
  function connect() {
    const ws = new WebSocket(url || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    state.ws = ws;
    state.bots = [];
    ws.addEventListener('message', e => {
      const ev = JSON.parse(e.data);
      (HANDLERS[ev.type] || (() => console.warn('unhandled event', ev)))(ev);
      fire(ev.type, ev);
    });
    ws.addEventListener('close', () => {
      if (state.ws !== ws) return;
      notice('Connection lost. Reconnecting…', 'hc-error');
      setTimeout(connect, Math.min(10000, 500 * 2 ** state.retry++));
    });
  }
  connect();

  return {
    open: bot => send({ type: 'user.open', bot }),
    send: sendText,
    /** Also run fn for each server event of this type, e.g. on('bot.active', ev => …). */
    on(type, fn) { (listeners[type] ||= []).push(fn); return this; },
    get bots() { return state.bots; },
    get active() { return state.active; },
  };
}

// A small, safe Markdown subset: **bold**, `code`, [text](https://…), bare https links, "- " lists.
export function markdown(src) {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const inline = s => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  const out = [];
  let list = null;
  for (const line of String(src).split('\n')) {
    const item = line.match(/^\s*[-*] (.*)$/);
    if (item) { (list ||= []).push(`<li>${inline(item[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('');
}
