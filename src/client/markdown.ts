import { esc } from './dom.ts';

/* --------------------------------------------------------------- markdown */
export function md(src?: string | null) {
  const fences: string[] = []; let s = String(src ?? '');
  // Fences are parked behind a NUL-delimited marker: it cannot occur in a
  // transcript, and unlike a space it survives the trim() further down.
  s = s.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    fences.push(`<pre>${lang ? `<span class="lang">${esc(lang)}</span>` : ''}<code>${esc(code.replace(/\n$/, ''))}</code></pre>`);
    return `\u0000F${fences.length - 1}\u0000`;
  });
  s = esc(s);
  s = s.replace(/(^\|.+\|\s*$\n^\|[-: |]+\|\s*$\n(?:^\|.*\|\s*$\n?)*)/gm, (block) => {
    const lines = block.trim().split('\n');
    const cells = (l: string) => l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    const head = cells(lines[0]), body = lines.slice(2).map(cells);
    return '<table><thead><tr>' + head.map((h) => `<th>${h}</th>`).join('') + '</tr></thead><tbody>'
      + body.map((r) => '<tr>' + r.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
  });
  s = s.replace(/^(result:)\s*(.*)$/gim, '<div class="verdict ok"><b>result</b>$2</div>')
       .replace(/^(needs input:)\s*(.*)$/gim, '<div class="verdict need"><b>needs input</b>$2</div>')
       .replace(/^(failed:)\s*(.*)$/gim, '<div class="verdict bad"><b>failed</b>$2</div>');
  s = s.replace(/^#{4,6} (.*)$/gm, '<h3>$1</h3>').replace(/^### (.*)$/gm, '<h3>$1</h3>')
       .replace(/^## (.*)$/gm, '<h2>$1</h2>').replace(/^# (.*)$/gm, '<h1>$1</h1>');
  s = s.replace(/^\s*([-*_])(?:\s*\1){2,}\s*$/gm, '<hr>');
  s = s.replace(/^&gt; ?(.*)$/gm, '<blockquote>$1</blockquote>').replace(/<\/blockquote>\n<blockquote>/g, '<br>');
  s = s.replace(/(?:^[ \t]*[-*+] .*(?:\n|$))+/gm, (b) => '<ul>' + b.trim().split('\n').map((l) => `<li>${l.replace(/^[ \t]*[-*+] /, '')}</li>`).join('') + '</ul>');
  s = s.replace(/(?:^[ \t]*\d+\. .*(?:\n|$))+/gm, (b) => '<ol>' + b.trim().split('\n').map((l) => `<li>${l.replace(/^[ \t]*\d+\. /, '')}</li>`).join('') + '</ol>');
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>')
       .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
       .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
       .replace(/\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.split(/\n{2,}/).map((p) => {
    const t = p.trim(); if (!t) return '';
    if (/^<(h[123]|ul|ol|pre|blockquote|table|hr|div)/.test(t)) return t;
    if (/^\u0000F\d+\u0000$/.test(t)) return t;
    return '<p>' + t.replace(/\n/g, '<br>') + '</p>';
  }).join('\n');
  return s.replace(/\u0000F(\d+)\u0000/g, (_, i) => fences[Number(i)]);
}
