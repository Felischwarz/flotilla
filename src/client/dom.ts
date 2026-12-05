
/* flotilla frontend.
   Holds no truth of its own: it renders whatever the server read out of Claude
   Code's files, and every action is one server call that runs one `claude`
   command. Nothing here decides what an agent "really" is. */

/** For nodes that are in index.html: they exist, so the result is not nullable. */
export const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
export const el = <K extends keyof HTMLElementTagNameMap>(t: K, c?: string | null, x?: string | number | null): HTMLElementTagNameMap[K] => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = String(x); return n; };
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]);

/* Two icons are DRAWN, not typed. The envelope codepoint (U+2709) renders as a
   colour emoji on macOS, as a plain glyph on Windows and as a missing-glyph box
   on some Linux builds — a button whose meaning depends on the machine's font
   stack is exactly the surprise this dashboard is meant not to have. */
const SVGNS = 'http://www.w3.org/2000/svg';
const svgEl = (tag: string, attrs: Record<string, string | number>) => {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
};
const svgIcon = (cls: string, kids: SVGElement[]) => {
  const s = svgEl('svg', { class: cls, viewBox: '0 0 20 20', width: 13, height: 13, 'aria-hidden': 'true', focusable: 'false' });
  for (const k of kids) s.appendChild(k);
  return s;
};
/* Gmail's rule, because everyone already knows it: FILLED = unread, outline =
   read. The old glyphs (○ when unread, ● when read) showed the ACTION instead
   of the state, so the button contradicted the row it sat in — that is what
   made it unreadable, not the shape. Same envelope either way, so the only
   thing your eye has to compare is "solid or not". */
export const mailIcon = (unread?: boolean) => svgIcon('ico-mail' + (unread ? ' full' : ''), [
  svgEl('rect', { x: 2.5, y: 5, width: 15, height: 10, rx: 1.7,
    fill: unread ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 1.5 }),
  // the fold, drawn dark ON the fill so it survives whatever the button sits on
  svgEl('path', { d: 'M3.7 6.3 L10 11 L16.3 6.3', fill: 'none',
    stroke: unread ? 'rgba(0,0,0,.55)' : 'currentColor',
    'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
]);
/* A small screen with an even smaller one floating in its corner — the picture
   of what the button does, which "⧉" next door already spends on a new tab. */
/* A thumbtack, filled when the chat IS pinned and hollow when the button would
   pin it — the same read as the envelope beside it: solid means the mark is on. */
export const pinIcon = (on?: boolean) => svgIcon('ico-pin' + (on ? ' full' : ''), [
  svgEl('circle', { cx: 10, cy: 6.2, r: 3.6, fill: on ? 'currentColor' : 'none',
    stroke: 'currentColor', 'stroke-width': 1.5 }),
  svgEl('path', { d: 'M5.6 10.6 H14.4 M10 10.6 V17.6', fill: 'none',
    stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round' }),
]);
export const monitorIcon = () => svgIcon('ico-monitor', [
  svgEl('rect', { x: 1.6, y: 3.2, width: 16.8, height: 11.6, rx: 1.6, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4 }),
  svgEl('path', { d: 'M7 17.4 H13', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round' }),
  svgEl('rect', { x: 9.6, y: 8.4, width: 7, height: 5, rx: 1, fill: 'currentColor' }),
]);
export const locateIcon = () => svgIcon('ico-locate', [
  svgEl('circle', { cx: 10, cy: 10, r: 4, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }),
  svgEl('circle', { cx: 10, cy: 10, r: 1.3, fill: 'currentColor' }),
  svgEl('path', { d: 'M10 2.2 V4.6 M10 15.4 V17.8 M2.2 10 H4.6 M15.4 10 H17.8',
    stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round' }),
]);
/* Drawn for the same reason as the envelope: the bell, the phone and the
   paperclip are colour emoji on macOS, and this page has no colour. */
const line = (d: string) => svgEl('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
export const bellIcon = (on?: boolean) => svgIcon('ico-bell', [
  line('M5.2 14 V9.2 a4.8 4.8 0 0 1 9.6 0 V14 M3.4 14 H16.6 M8.6 16.6 a1.5 1.5 0 0 0 2.8 0'),
  ...(on ? [] : [line('M3.2 3.2 L16.8 16.8')]),
]);
export const phoneIcon = () => svgIcon('ico-phone', [
  svgEl('rect', { x: 5.8, y: 2.2, width: 8.4, height: 15.6, rx: 1.8, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }),
  line('M9 15 H11'),
]);
export const clipIcon = () => svgIcon('ico-clip', [
  line('M14.6 9.4 L9.3 14.7 a2.6 2.6 0 0 1 -3.7 -3.7 L11.6 5 a1.7 1.7 0 0 1 2.4 2.4 L8.2 13.2'),
]);
