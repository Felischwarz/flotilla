import { el } from './dom.ts';

interface PushLanes { done: boolean; failed: boolean; needs: boolean }
interface PushState {
  enabled: boolean; server: string; topic: string; hasToken: boolean; lanes: PushLanes;
  replies: boolean; detail: boolean; subscribed: boolean; lastError: string | null;
}
interface PushSave {
  enabled: boolean; server: string; topic: string; replies: boolean; detail: boolean;
  lanes: PushLanes; token?: string;
}

/* ------------------------------------------------------------------- push */
/* The phone panel. Everything in here lives on the SERVER, not in this tab:
   the whole point of a push is that it goes out while no window is open, so a
   setting that only exists in a browser would be a setting that is off exactly
   when it matters. This form reads and writes /api/push, nothing else. */
export function openPush() {
  const back = el('div', 'modal');
  const sheet = el('div', 'sheet');
  back.appendChild(sheet);
  const close = () => back.remove();
  back.onclick = (e) => { if (e.target === back) close(); };

  sheet.appendChild(el('h3', null, 'Push to phone'));
  const sub = el('p', 'muted');
  sub.textContent = 'ntfy: this machine calls out, no port is opened. The topic is the password — whoever knows it reads your notifications.';
  sheet.appendChild(sub);

  const state = el('p', 'muted', 'loading…');
  sheet.appendChild(state);

  const field = (label: string, node: HTMLInputElement) => { const l = el('label', null, label); l.appendChild(node); sheet.appendChild(l); return node; };
  const inp = (v = '', ph = '') => { const n = el('input'); n.type = 'text'; n.value = v; n.placeholder = ph; n.autocomplete = 'off'; n.spellcheck = false; return n; };
  const chk = (label: string, on: boolean) => {
    const l = el('label', 'chk'); const n = el('input'); n.type = 'checkbox'; n.checked = on;
    l.append(n, document.createTextNode(' ' + label)); return { l, n };
  };

  const server = field('ntfy server', inp('', 'https://ntfy.sh'));
  const topic = field('Topic (= your password)', inp('', 'flotilla-…'));
  const token = field('Access token — needed if the topic is reserved', inp('', 'tk_… (optional)'));

  const boxes = el('div', 'pushboxes');
  const on = chk('Push on', false);
  const cDone = chk('done', true), cFail = chk('failed', true), cNeeds = chk('needs you', true);
  const detail = chk('include the last line (content leaves this machine)', false);
  const replies = chk('reply from the phone (writes into your agents!)', false);
  boxes.append(on.l, cDone.l, cFail.l, cNeeds.l, detail.l, replies.l);
  sheet.appendChild(boxes);

  const hint = el('p', 'muted');
  hint.textContent = 'Replies: write in the ntfy topic. "#<id> text" goes to that agent, plain text to the one reported last.';
  sheet.appendChild(hint);

  const foot = el('div', 'sheetfoot');
  const msg = el('span', 'muted'); msg.style.marginRight = 'auto';
  const bNew = el('button', 'btn ghost small', 'Random topic');
  const bTest = el('button', 'btn ghost small', 'Test push');
  const bSave = el('button', 'btn primary', 'Save');
  const bClose = el('button', 'btn ghost small', 'Close');
  foot.append(msg, bNew, bTest, bSave, bClose);
  sheet.appendChild(foot);
  bClose.onclick = close;

  const paint = (s: PushState) => {
    server.value = s.server || 'https://ntfy.sh';
    topic.value = s.topic || '';
    token.placeholder = s.hasToken ? '•••••• (saved — leave empty to keep)' : 'tk_… (optional)';
    on.n.checked = s.enabled; detail.n.checked = s.detail; replies.n.checked = s.replies;
    cDone.n.checked = s.lanes.done; cFail.n.checked = s.lanes.failed; cNeeds.n.checked = s.lanes.needs;
    /* The one line that answers "is it actually listening?". A form that only
       shows what you typed cannot tell you that the topic is wrong. */
    state.textContent = 'Status: ' + (!s.enabled ? 'off'
      : s.replies ? (s.subscribed ? 'on · listening for replies' : 'on · reply channel disconnected: ' + (s.lastError || '…'))
      : 'on · outbound only');
  };
  const put = async <T>(body: object): Promise<T> => {
    const r = await fetch('/api/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return r.json();
  };

  bNew.onclick = async () => { topic.value = (await put<{ topic: string }>({ suggest: true })).topic; msg.textContent = 'not saved yet'; };
  bTest.onclick = async () => {
    const r = await put<{ ok: boolean; error?: string }>({ test: true });
    msg.textContent = r.ok ? 'Test sent.' : 'Error: ' + (r.error || '?');
  };
  bSave.onclick = async () => {
    const body: PushSave = {
      enabled: on.n.checked, server: server.value, topic: topic.value,
      replies: replies.n.checked, detail: detail.n.checked,
      lanes: { done: cDone.n.checked, failed: cFail.n.checked, needs: cNeeds.n.checked },
    };
    if (token.value.trim()) body.token = token.value.trim();
    paint(await put<PushState>(body));
    token.value = '';
    msg.textContent = 'saved';
  };

  document.body.appendChild(back);
  fetch('/api/push').then((r): Promise<PushState> => r.json()).then(paint).catch(() => { state.textContent = 'Server not responding'; });
}
