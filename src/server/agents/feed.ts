import type { IncomingMessage, ServerResponse } from 'node:http';
import { agentKey } from '../../shared/agent.ts';
import type { AgentService } from './service.ts';

interface SseClient {
  res: ServerResponse;
  seq: number | null;
}

const FEED_FULL_EVERY = 20;

export class AgentFeed {
  private readonly agents: AgentService;
  private readonly clients = new Set<SseClient>();
  private readonly prev = new Map<string, string>();
  private seqNum = 1;
  private tick = 0;
  private timers: NodeJS.Timeout[] = [];

  constructor(agents: AgentService) {
    this.agents = agents;
  }

  get seq(): number {
    return this.seqNum;
  }

  subscribe(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    res.write(`event: ping\ndata: ${Date.now()}\n\n`);

    const client: SseClient = { res, seq: null };
    this.clients.add(client);
    req.on('close', () => this.clients.delete(client));
  }

  start(): void {
    this.timers.push(
      setInterval(() => { void this.broadcast(); }, 1500),
      setInterval(() => { this.ping(); }, 15000),
      setInterval(() => { if (!this.clients.size) void this.agents.sync().catch(() => {}); }, 12000),
    );
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  private async broadcast(): Promise<void> {
    if (!this.clients.size) return;
    try {
      const list = await this.agents.sync();
      const changed: string[] = [];
      const here = new Set<string>();

      for (const a of list) {
        const k = agentKey(a);
        here.add(k);
        const j = JSON.stringify(a);
        if (this.prev.get(k) !== j) {
          this.prev.set(k, j);
          changed.push(j);
        }
      }

      const gone: string[] = [];
      for (const k of this.prev.keys()) {
        if (!here.has(k)) {
          gone.push(k);
          this.prev.delete(k);
        }
      }

      const moved = changed.length > 0 || gone.length > 0;
      if (moved) this.seqNum++;

      const resync = (this.tick++ % FEED_FULL_EVERY) === 0;
      let full: string | null = null;
      let delta: string | null = null;

      for (const c of this.clients) {
        if (c.seq === this.seqNum && !resync) continue;
        try {
          if (c.seq === this.seqNum - 1 && moved && !resync) {
            delta ??= `{"changed":[${changed.join(',')}],"gone":${JSON.stringify(gone)}}`;
            c.res.write(`id: ${this.seqNum}\nevent: agents-delta\ndata: ${delta}\n\n`);
          } else {
            full ??= JSON.stringify(list);
            c.res.write(`id: ${this.seqNum}\nevent: agents\ndata: ${full}\n\n`);
          }
          c.seq = this.seqNum;
        } catch {
          this.clients.delete(c);
        }
      }
    } catch {}
  }

  private ping(): void {
    const line = `event: ping\ndata: ${Date.now()}\n\n`;
    for (const c of this.clients) {
      try {
        c.res.write(line);
      } catch {
        this.clients.delete(c);
      }
    }
  }
}
