import { execFile } from 'node:child_process';

export interface DevServer { port: number; cmd: string; pids: number[] }

export async function devServers(): Promise<DevServer[]> {
  return new Promise<DevServer[]>((resolve) => {
    execFile('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'], { timeout: 4000 }, (err, stdout) => {
      if (err && !stdout) return resolve([]);
      const byPort = new Map<number, DevServer>();
      for (const line of String(stdout || '').split('\n').slice(1)) {
        const f = line.trim().split(/\s+/);
        if (f.length < 9) continue;
        const cmd = f[0], pid = Number(f[1]);
        const addr = f[8] || '';
        const m = /:(\d+)$/.exec(addr);
        if (!m) continue;
        const port = Number(m[1]);
        if (!/^(node|Python|python3?|deno|bun|ruby|java)/i.test(cmd)) continue;
        if (port < 1024) continue;
        const cur = byPort.get(port);
        if (!cur) byPort.set(port, { port, cmd, pids: [pid] });
        else if (!cur.pids.includes(pid)) cur.pids.push(pid);
      }
      resolve([...byPort.values()].sort((a, b) => a.port - b.port));
    });
  });
}
