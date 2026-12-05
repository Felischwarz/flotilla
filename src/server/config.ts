import path from 'node:path';
import os from 'node:os';
import url from 'node:url';

export const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '../..');
export const HOME = os.homedir();
export const CLAUDE_DIR = path.join(HOME, '.claude');
export const JOBS_DIR = path.join(CLAUDE_DIR, 'jobs');
export const PROJECTS_DIR = path.join(CLAUDE_DIR, 'projects');
export const PUBLIC_DIR = path.join(ROOT, 'dist', 'public');

export const PORT = Number(process.env.FLOTILLA_PORT || 4823);
export const HOST = '127.0.0.1'; // localhost only, never exposed

// ---------------------------------------------------------------------------
// Our own data dir. This is the ONLY place this program writes, and it is
// deliberately outside ~/.claude so the read-only guarantee toward Claude Code
// stays a property of the layout, not of my care.
// ---------------------------------------------------------------------------
/* FLOTILLA_DATA_DIR exists for exactly one case: a second instance on another
   port, to try a change while the real one keeps running. Sharing this dir
   would make two servers overwrite each other's read/archive state and answer
   the same phone reply twice. */
export const DATA_DIR = process.env.FLOTILLA_DATA_DIR || path.join(HOME, '.flotilla');
