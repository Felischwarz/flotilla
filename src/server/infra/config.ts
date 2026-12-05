import os from 'node:os';
import path from 'node:path';
import url from 'node:url';

export interface ServerConfig {
  root: string;
  home: string;
  claudeDir: string;
  jobsDir: string;
  projectsDir: string;
  publicDir: string;
  dataDir: string;
  host: string;
  port: number;
  claudeBinEnv?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '../../..');
  const home = os.homedir();
  const claudeDir = path.join(home, '.claude');
  return {
    root,
    home,
    claudeDir,
    jobsDir: path.join(claudeDir, 'jobs'),
    projectsDir: path.join(claudeDir, 'projects'),
    publicDir: path.join(root, 'dist', 'public'),
    dataDir: env.FLOTILLA_DATA_DIR || path.join(home, '.flotilla'),
    host: '127.0.0.1',
    port: Number(env.FLOTILLA_PORT || 4823),
    claudeBinEnv: env.CLAUDE_BIN,
  };
}
