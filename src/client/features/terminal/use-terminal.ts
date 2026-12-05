import { useEffect, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

const THEME = { background: '#000000', foreground: '#ededed', cursor: '#ededed', selectionBackground: '#333333' };

interface SessionMessage { t: string; msg?: string }

function sessionMessageIn(data: string): SessionMessage | null {
  if (!data.startsWith('{"t":')) return null;
  try { return JSON.parse(data) as SessionMessage; } catch { return null; }
}

export function useTerminal(id: string) {

  const [el, setEl] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!el) return;
    const term = new Terminal({ fontSize: 13, cursorBlink: true, theme: THEME });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${scheme}://${location.host}/pty?id=${encodeURIComponent(id)}&cols=${term.cols}&rows=${term.rows}`);
    let ended = false;
    const sendWhenConnected = (data: string) => { if (socket.readyState === WebSocket.OPEN) socket.send(data); };

    socket.onmessage = (e) => {
      const data = String(e.data);
      const control = sessionMessageIn(data);
      if (!control) { term.write(data); return; }
      ended = true;
      term.write(control.t === 'fatal' ? `\r\n${control.msg || 'The terminal could not start.'}\r\n` : '\r\n— detached. The session keeps running. —\r\n');
    };

    socket.onopen = () => sendWhenConnected(`\x00resize:${term.cols},${term.rows}`);
    socket.onclose = () => { if (!ended) term.write('\r\nDisconnected.\r\n'); };
    const typed = term.onData(sendWhenConnected);
    const resized = new ResizeObserver(() => { fit.fit(); sendWhenConnected(`\x00resize:${term.cols},${term.rows}`); });
    resized.observe(el);
    term.focus();

    return () => { socket.onclose = null; socket.onmessage = null; resized.disconnect(); typed.dispose(); socket.close(); term.dispose(); };
  }, [id, el]);

  return setEl;
}
