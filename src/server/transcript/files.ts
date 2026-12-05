import fsp from 'node:fs/promises';
import path from 'node:path';

export class TranscriptFiles {
  private readonly projectsDir: string;
  private readonly pathCache = new Map<string, string>();
  private readonly missCache = new Map<string, number>();

  constructor(projectsDir: string) {
    this.projectsDir = projectsDir;
  }

  async find(sessionId: string): Promise<string | null> {
    if (!/^[0-9a-fA-F-]{8,64}$/.test(sessionId)) return null;
    const hit = this.pathCache.get(sessionId);
    if (hit) {
      try {
        await fsp.access(hit);
        return hit;
      } catch {
        this.pathCache.delete(sessionId);
      }
    }

    const missUntil = this.missCache.get(sessionId);
    if (missUntil && Date.now() < missUntil) return null;

    let dirs;
    try {
      dirs = await fsp.readdir(this.projectsDir, { withFileTypes: true });
    } catch {
      return null;
    }

    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const p = path.join(this.projectsDir, d.name, `${sessionId}.jsonl`);
      try {
        await fsp.access(p);
        this.pathCache.set(sessionId, p);
        return p;
      } catch {}
    }

    this.missCache.set(sessionId, Date.now() + 20000);
    return null;
  }
}

export async function readFrom(file: string, from: number): Promise<{ text: string; offset: number; size: number }> {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    if (from >= size) return { text: '', offset: size, size };
    const len = size - from;
    const buf = Buffer.allocUnsafe(len);
    await fh.read(buf, 0, len, from);
    const text = buf.toString('utf8');
    const cut = text.lastIndexOf('\n');
    if (cut < 0) return { text: '', offset: from, size };
    const chunk = text.slice(0, cut + 1);
    return { text: chunk, offset: from + Buffer.byteLength(chunk), size };
  } finally {
    await fh.close();
  }
}

export async function readTail(file: string, maxBytes: number): Promise<{ text: string; truncated: boolean; size: number }> {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const start = Math.max(0, size - maxBytes);
    const len = size - start;
    const buf = Buffer.allocUnsafe(len);
    await fh.read(buf, 0, len, start);
    let text = buf.toString('utf8');
    if (start > 0) {
      const nl = text.indexOf('\n');
      text = nl >= 0 ? text.slice(nl + 1) : '';
    }
    return { text, truncated: start > 0, size };
  } finally {
    await fh.close();
  }
}
