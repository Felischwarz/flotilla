import { useEffect, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

const THEME = { background: '#000000', foreground: '#ededed', cursor: '#ededed', selectionBackground: '#333333' };

interface Control { t: string; msg?: string }
/** The server sends terminal bytes, plus the odd JSON line about the session itself. */
function controlOf(data: string): Control | null {
  if (!data.startsWith('{"t":')) return null;
  try { return JSON.parse(data) as Control; } catch { return null; }
}

/** xterm is not a React component, so this is the one place the page drives a
 *  library by hand: it mounts a terminal on the returned ref and wires it to a
 *  real `claude attach <id>` over the /pty socket. Unmounting detaches. */
export function useTerminal(id: string) {
  // State, not useRef: a dialog mounts its content a beat after the dialog
  // itself, and the effect has to run again when the node finally exists.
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
    const sendIfOpen = (data: string) => { if (socket.readyState === WebSocket.OPEN) socket.send(data); };

    socket.onmessage = (e) => {
      const data = String(e.data);
      const control = controlOf(data);
      if (!control) term.write(data);
      else if (control.t === 'fatal') term.write(`\r\n${control.msg || 'The terminal could not start.'}\r\n`);
      else if (control.t === 'exit') term.write('\r\n— detached. The session keeps running. —\r\n');
    };
    // A resize that happened while the socket was still connecting was dropped: say the size again.
    socket.onopen = () => sendIfOpen(`\x00resize:${term.cols},${term.rows}`);
    socket.onerror = () => term.write('\r\nThe connection to flotilla failed.\r\n');
    const typed = term.onData(sendIfOpen);
    const resized = new ResizeObserver(() => { fit.fit(); sendIfOpen(`\x00resize:${term.cols},${term.rows}`); });
    resized.observe(el);
    term.focus();

    return () => { resized.disconnect(); typed.dispose(); socket.close(); term.dispose(); };
  }, [id, el]);

  return setEl;
}
