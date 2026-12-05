import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useState } from 'react';
import { formatPtyResize, parsePtyServerMessage, ptyWebSocketUrl } from '@/api/client';

const THEME = { background: '#000000', foreground: '#ededed', cursor: '#ededed', selectionBackground: '#333333' };

export function useTerminal(id: string) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!el) return;
    const term = new Terminal({ fontSize: 13, cursorBlink: true, theme: THEME });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    const socket = new WebSocket(ptyWebSocketUrl(id, term.cols, term.rows));
    let ended = false;
    const sendWhenConnected = (data: string) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(data);
    };

    socket.onmessage = (e) => {
      const data = String(e.data);
      const control = parsePtyServerMessage(data);
      if (!control) {
        term.write(data);
        return;
      }
      if (control.t === 'started') return;
      ended = true;
      term.write(
        control.t === 'fatal'
          ? `\r\n${control.msg || 'The terminal could not start.'}\r\n`
          : '\r\n— detached. The session keeps running. —\r\n',
      );
    };

    socket.onopen = () => sendWhenConnected(formatPtyResize(term.cols, term.rows));
    socket.onclose = () => {
      if (!ended) term.write('\r\nDisconnected.\r\n');
    };
    const typed = term.onData(sendWhenConnected);
    const resized = new ResizeObserver(() => {
      fit.fit();
      sendWhenConnected(formatPtyResize(term.cols, term.rows));
    });
    resized.observe(el);
    term.focus();

    return () => {
      socket.onclose = null;
      socket.onmessage = null;
      resized.disconnect();
      typed.dispose();
      socket.close();
      term.dispose();
    };
  }, [id, el]);

  return setEl;
}
