import { useState } from 'react';
import { api, errorText, type Agent, type AgentAction } from '@/api/client';
import { agentKey } from '@/state/agent-helpers';

export function useAgentActions(agent: Agent, onAgentChanged: () => void) {
  const [busy, setBusy] = useState<'command' | 'reply' | null>(null);
  const [error, setError] = useState('');

  const run = async (kind: 'command' | 'reply', action: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(kind);
    setError('');
    try {
      await action();
      onAgentChanged();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const command = (name: AgentAction) => () =>
    run('command', async () => {
      if (!agent.id) throw new Error('This session has no id to act on.');
      const result = await api.action(name, agent.id);
      if (!result.ok) throw new Error(result.stderr || `claude ${name} failed.`);
    });

  return {
    busy: busy !== null,
    sending: busy === 'reply',
    error,
    stop: command('stop'),
    restart: command('respawn'),
    remove: command('rm'),
    archive: () => run('command', () => api.archive(agentKey(agent))),
    reply: (text: string) =>
      run('reply', async () => {
        if (!agent.id) throw new Error('This session cannot be replied to from here.');
        const sent = await api.reply(agent.id, text);
        if (!sent.ok) throw new Error(sent.error || 'Not sent.');
      }),
  };
}

export type AgentActions = ReturnType<typeof useAgentActions>;
