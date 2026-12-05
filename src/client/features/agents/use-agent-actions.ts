import { useState } from 'react';
import { api, type Agent } from '@/lib/api';
import { errorText } from '@/lib/format';
import { keyOf } from './agents';

/** Everything you can do to one agent. One at a time; a failure becomes `error`. */
export function useAgentActions(agent: Agent, onChanged: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      onChanged();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const command = (name: 'stop' | 'respawn' | 'rm') => () => (agent.id ? run(() => api.action(name, agent.id!)) : Promise.resolve(false));

  return {
    busy,
    error,
    stop: command('stop'),
    restart: command('respawn'),
    remove: command('rm'),
    archive: () => run(() => api.archive(keyOf(agent))),
    reply: (text: string) => run(async () => {
      if (!agent.id) throw new Error('This session cannot be replied to from here.');
      const sent = await api.reply(agent.id, text);
      if (!sent.ok) throw new Error(sent.error || 'Not sent.');
    }),
  };
}
export type AgentActions = ReturnType<typeof useAgentActions>;
