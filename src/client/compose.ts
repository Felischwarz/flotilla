import type { Agent, CommandResult, ComposeConfig } from './types.ts';
import { el, clipIcon } from './dom.ts';
import { defaultCwd, ROOT, underRoot } from './workspace.ts';
import { lastRuntime, RUNTIMES, runtimeById, rememberRuntime } from './runtimes.ts';
import { setFocus } from './schedule.ts';
import { findAgent, short, keyOf } from './format.ts';
import { lane } from './lanes.ts';
import { renderList, patchRow } from './list.ts';
import { LAYOUT, saveLayout, revealPane, locate, closePane, disposePane } from './layout.ts';
import { tightWatch } from './term-pane.ts';
import { renderPanes } from './panes.ts';
import { setDraft, drafts, autoGrow } from './drafts.ts';
import { logCmd, applyAgents } from './actions.ts';
import { ensureTerm, disarm } from './terminal.ts';
import { PD, META, AGENTS } from './state.ts';

type DispatchReply = CommandResult & { runtime?: string };
type AgentsReply = { agents: Agent[] };
type AttachReply = { error: string } | { path: string; name: string; size: number };

export function newComposePane() {
  const key = 'new:' + Math.random().toString(36).slice(2, 10);
  LAYOUT.cols.push({ w: 1, panes: [{ key, h: 1, compose: { cwd: defaultCwd(), name: '', model: '', effort: '', runtime: lastRuntime() } }] });
  /* THE BOX IS FOCUSED IN THE SAME TICK IT IS BUILT. This used to wait 60ms for
     a timer, on the far side of a pane pass that rebuilt the whole strip — so
     "new agent, start typing" meant a pane that appeared late and then swallowed
     the first characters because the caret was not in it yet. Nothing about
     starting the agent happens here: a compose pane is a text box and a form,
     and no terminal is opened until you press Start. */
  renderPanes();
  PD.get(key)?.draft?.focus();
  setFocus(key);
  saveLayout();
  requestAnimationFrame(() => revealPane(key));
}

/* AN AGENT THAT IS WAITING ON YOU IS ONE YOU OPENED IN ORDER TO ANSWER.

   `claude attach` costs a measured 4.3–8.7s before its prompt is drawn, and it
   costs that whether it starts when you touch the pane or three seconds later
   when you press Reply. So it starts here. Only on `needs`, only on a live
   agent, only once per pane, and it never steals the focus — every other lane
   keeps the old rule, which is the first keystroke in the draft box. Attaching
   sends nothing and changes nothing; it is the same client the Reply button
   opens. */
export function maybePrewarm(key: string) {
  const st = PD.get(key), a = findAgent(key);
  if (!st || st.prewarmed || !a?.alive || !a.id) return;
  if (lane(a) !== 'needs') return;
  st.prewarmed = true;
  ensureTerm(key, { focus: false }).catch(() => {});
}
function composeCfg(key: string): ComposeConfig | null {
  const at = locate(key); if (!at) return null;
  const p = LAYOUT.cols[at.ci].panes[at.pi];
  p.compose ||= { cwd: defaultCwd(), name: '', model: '', effort: '', runtime: lastRuntime() };
  /* Layouts saved before runtimes existed have no field. Defaulting on READ
     rather than migrating the file keeps one rule for both cases. */
  p.compose.runtime ||= lastRuntime();
  return p.compose;
}

export function buildComposePane(key: string) {
  const cfg: Partial<ComposeConfig> = composeCfg(key) || {};
  const root = el('div', 'pane-col compose'); root.dataset.key = key;

  const head = el('div', 'pane-head');
  const line1 = el('div', 'ph-line');
  line1.appendChild(el('span', 'state-chip draftchip', 'Draft'));
  line1.appendChild(el('div', 'ph-title', 'New agent'));
  const close = el('button', 'ph-close', '✕'); close.title = 'Discard';
  close.onclick = () => { setDraft(key, ''); closePane(key); };
  line1.appendChild(close);
  head.appendChild(line1);

  const form = el('div', 'compose-form');
  const field = (label: string, node: HTMLElement) => { const l = el('label', 'cf'); l.appendChild(el('span', null, label)); l.appendChild(node); form.appendChild(l); return node; };
  const save = () => saveLayout();

  /* This workspace's folder first, then the folders inside it agents have used,
     then everything else under its own heading. The folder a pane already had
     is always an option — a select cannot show a value it does not list, and
     showing the wrong folder next to Start is worse than a long list. */
  const cwd = el('select');
  const opt = (c: string) => Object.assign(el('option'), { value: c, textContent: short(c) });
  const known = [...new Set([ROOT, cfg.cwd, ...(META.cwds || [])].filter((c): c is string => Boolean(c)))];
  const here = known.filter((c) => underRoot(c, ROOT)).sort((x, y) => (x === ROOT ? -1 : y === ROOT ? 1 : x.localeCompare(y)));
  const other = known.filter((c) => !here.includes(c)).sort();
  for (const c of here) cwd.appendChild(opt(c));
  if (other.length) {
    const g = Object.assign(el('optgroup'), { label: 'Other folders' });
    for (const c of other) g.appendChild(opt(c));
    cwd.appendChild(g);
  }
  cwd.value = cfg.cwd || defaultCwd();
  cwd.onchange = () => { cfg.cwd = cwd.value; save(); };
  field('Folder', cwd);

  const name = el('input'); name.placeholder = 'optional'; name.value = cfg.name || '';
  name.oninput = () => { cfg.name = name.value; save(); };
  field('Name', name);

  const mk = (opts: [string, string][], val: string | undefined, set: (v: string) => void) => {
    const s = el('select');
    for (const [v, t] of opts) s.appendChild(Object.assign(el('option'), { value: v, textContent: t }));
    s.value = val || ''; s.onchange = () => { set(s.value); save(); };
    return s;
  };
  /* Runtime before Model, because it decides which models exist. A runtime
     without a key stays visible but unselectable — hiding it would make a
     missing key look like a missing feature. */
  const rtSel = el('select');
  for (const r of RUNTIMES()) {
    /* Spend rides on the label: the moment you pick a paid runtime is the
       moment to see how much of its budget is left. */
    const spend = r.budget ? ` · $${r.budget.spentUsd.toFixed(2)} / $${r.budget.limitUsd.toFixed(0)}` : '';
    const blocked = r.budget?.exhausted ? ' — budget exhausted' : ' — no key';
    const o = Object.assign(el('option'), { value: r.id, textContent: (r.ready ? r.label : r.label + blocked) + spend });
    o.disabled = !r.ready;
    // The reason belongs on the disabled option. Hung on the field it would be
    // invisible exactly when you need it: while pointing at what does not work.
    if (!r.ready && r.reason) o.title = r.reason;
    rtSel.appendChild(o);
  }
  if (!runtimeById(cfg.runtime)?.ready) cfg.runtime = (RUNTIMES().find((r) => r.ready) || RUNTIMES()[0]).id;
  rtSel.value = cfg.runtime || '';
  field('Runtime', rtSel);

  const modelSel = el('select');
  const fillModels = () => {
    const r = runtimeById(cfg.runtime);
    modelSel.textContent = '';
    modelSel.appendChild(Object.assign(el('option'), { value: '', textContent: 'default' }));
    for (const m of (r?.models || [])) modelSel.appendChild(Object.assign(el('option'), { value: m, textContent: m }));
    // A model from the other runtime is not a model here. Clearing it beats
    // sending a name the provider will not recognise.
    if (cfg.model && !(r?.models || []).includes(cfg.model)) cfg.model = '';
    modelSel.value = cfg.model || '';
    rtSel.title = r?.ready ? '' : (r?.reason || '');
  };
  rtSel.onchange = () => { cfg.runtime = rtSel.value; rememberRuntime(rtSel.value); fillModels(); save(); };
  modelSel.onchange = () => { cfg.model = modelSel.value; save(); };
  fillModels();
  field('Model', modelSel);
  field('Effort', mk([['', `default (${META.defaultEffort || 'medium'})`], ['low', 'low'], ['medium', 'medium'], ['high', 'high'], ['xhigh', 'xhigh'], ['max', 'max']], cfg.effort, (v) => (cfg.effort = v)));
  field('Permission', mk([['', 'default'], ['acceptEdits', 'acceptEdits'], ['plan', 'plan'], ['bypassPermissions', 'bypassPermissions']], cfg.permissionMode, (v) => (cfg.permissionMode = v)));

  const body = el('div', 'pane-body compose-body');
  body.appendChild(form);

  const draftWrap = el('div', 'pane-draft compose-draft');
  const draft = el('textarea');
  draft.placeholder = 'What should it do? Nothing is started until you press Start.';
  const bar = el('div', 'draftbar');
  const clip = el('button', 'btn ghost small'); clip.appendChild(clipIcon());
  clip.title = 'Attach a file';
  const picker = el('input'); picker.type = 'file'; picker.multiple = true; picker.hidden = true;
  const hint = el('span', 'hint');
  const start = el('button', 'btn primary small', 'Start ⌘↵');
  bar.append(clip, picker, hint, el('div', 'spacer'), start);
  draftWrap.append(draft, bar);
  root.append(head, body, draftWrap);

  tightWatch.observe(root);
  const st = { root, head, body, draft, hint, startBtn: start, compose: true };
  PD.set(key, st);
  const focusHere = () => setFocus(key);
  root.addEventListener('pointerdown', focusHere, true);
  root.addEventListener('focusin', focusHere);

  draft.value = drafts.get(key)?.text ?? '';
  const grow = () => { draft.style.height = 'auto'; draft.style.height = Math.min(420, Math.max(120, draft.scrollHeight)) + 'px'; };
  draft.addEventListener('input', () => { setDraft(key, draft.value); grow(); });
  draft.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); startAgent(key); } });
  clip.onclick = () => picker.click();
  picker.onchange = () => { attachFiles(key, [...(picker.files || [])]); picker.value = ''; };
  draft.addEventListener('dragover', (e) => { e.preventDefault(); draftWrap.classList.add('dropping'); });
  draft.addEventListener('dragleave', () => draftWrap.classList.remove('dropping'));
  draft.addEventListener('drop', (e) => {
    draftWrap.classList.remove('dropping');
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) { e.preventDefault(); attachFiles(key, files); }
  });
  draft.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); attachFiles(key, files); }
  });
  start.onclick = () => startAgent(key);
  requestAnimationFrame(grow);
  return root;
}

/* Start dispatches and then turns THIS pane into the agent's pane, in place —
   the window you were preparing in is the window it opens in. */
async function startAgent(key: string) {
  const st = PD.get(key), cfg = composeCfg(key);
  if (!st?.draft || !st.hint || !st.startBtn || !cfg) return;
  const prompt = st.draft.value.trim();
  if (!prompt) { st.hint.textContent = 'Write something first.'; return; }
  if (!cfg.cwd) { st.hint.textContent = 'Pick a folder.'; return; }

  st.startBtn.disabled = true;
  st.hint.textContent = 'Starting…';
  const before = new Set(AGENTS.filter((a) => a.kind === 'background').map(keyOf));

  const r: DispatchReply = await (await fetch('/api/dispatch', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, cwd: cfg.cwd, name: cfg.name || undefined, model: cfg.model || undefined, effort: cfg.effort || undefined, permissionMode: cfg.permissionMode || undefined, runtime: cfg.runtime || undefined }),
  })).json();
  logCmd(r);
  if (!r.ok) { st.hint.textContent = 'Failed — see the command log.'; st.startBtn.disabled = false; return; }
  /* The server reports WHAT it used, not what was asked for. If the two
     differ, this is the only moment anyone still sees it. */
  if (r.runtime && r.runtime !== cfg.runtime) {
    st.hint.textContent = `WARNING: requested ${runtimeById(cfg.runtime).label}, started ${runtimeById(r.runtime).label}`;
  } else {
    st.hint.textContent = `Started on ${runtimeById(r.runtime || cfg.runtime).label}`;
  }

  // Which agent is the new one? Diffing the roster is steadier than parsing
  // whatever the CLI printed.
  for (let i = 0; i < 40; i++) {
    await new Promise((res) => setTimeout(res, 500));
    let agents: Agent[];
    try { const d: AgentsReply = await (await fetch('/api/agents')).json(); agents = d.agents; } catch { continue; }
    applyAgents(agents);
    const fresh = agents.filter((a) => a.kind === 'background' && !before.has(keyOf(a)));
    if (fresh.length) {
      const at = locate(key);
      setDraft(key, '');
      if (at) {
        const pane = LAYOUT.cols[at.ci].panes[at.pi];
        pane.key = keyOf(fresh[0]); delete pane.compose;
      }
      disposePane(key);
      renderPanes(); renderList(); saveLayout();
      return;
    }
  }
  st.hint.textContent = 'Started, but it has not shown up yet — check the list.';
  st.startBtn.disabled = false;
}

/* Uploads each file and drops an `@path` reference into the draft — the same
   thing you would type yourself, and the same thing Claude Code's own remote
   attachments do. The file is written to ~/.flotilla/attachments, never
   into your project. */
export async function attachFiles(key: string, files: File[]) {
  const st = PD.get(key); if (!st?.hint || !st.draft || !files.length) return;
  for (const f of files) {
    st.hint.textContent = `Attaching ${f.name}…`;
    let r: AttachReply;
    try {
      r = await (await fetch('/api/attach', {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(f.name) },
        body: f,
      })).json();
    } catch { r = { error: 'upload failed' }; }
    if ('error' in r) { st.hint.textContent = `${f.name}: ${r.error}`; continue; }
    const ref = '@' + r.path;
    const cur = st.draft.value;
    st.draft.value = cur && !cur.endsWith('\n') ? `${cur}\n${ref}\n` : `${cur}${ref}\n`;
    setDraft(key, st.draft.value);
    autoGrow(st.draft); disarm(key);
    st.hint.textContent = `${r.name} attached (${r.size < 1024 ? r.size + ' B' : (r.size / 1024).toFixed(r.size < 102400 ? 1 : 0) + ' kB'})`;
  }
  patchRow(key);
  const hint = st.hint;
  setTimeout(() => { if (/attached/.test(hint.textContent ?? '')) hint.textContent = ''; }, 6000);
}
