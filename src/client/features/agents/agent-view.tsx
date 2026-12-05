import { useEffect, useState } from 'react';
import { api, type Agent } from '@/lib/api';
import { Conversation } from '@/features/conversation/conversation';
import { TerminalDialog } from '@/features/terminal/terminal-dialog';
import { keyOf, needsTerminal, titleOf } from './agents';
import { AgentHeader } from './agent-header';
import { Composer } from './composer';
import { useAgentActions } from './use-agent-actions';
import { WaitingBanner } from './waiting-banner';

interface Props { agent: Agent; onReplied: () => void; onChanged: () => void; onBack?: () => void }

/** One agent: who it is, what was said, and where you answer. */
export function AgentView({ agent, onReplied, onChanged, onBack }: Props) {
  const actions = useAgentActions(agent, onChanged);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const key = keyOf(agent);
  const terminalOnly = needsTerminal(agent);
  const placeholder = terminalOnly ? 'This one is answered in the terminal' : agent.id ? `Reply to ${titleOf(agent)}` : 'This session cannot be replied to from here';

  // Opening an agent is reading it.
  useEffect(() => { if (agent.unread) api.read(key).catch(() => {}); }, [key, agent.unread]);

  const reply = async (text: string) => {
    const sent = await actions.reply(text);
    if (sent) onReplied();
    return sent;
  };

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col" aria-label={titleOf(agent)}>
      <AgentHeader agent={agent} actions={actions} onOpenTerminal={() => setTerminalOpen(true)} onBack={onBack} />
      <Conversation sessionId={agent.sessionId} />
      <footer className="border-t px-6 py-4">
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          {agent.waitingFor && <WaitingBanner reason={agent.waitingFor} terminalOnly={terminalOnly} onOpenTerminal={() => setTerminalOpen(true)} />}
          <Composer placeholder={placeholder} disabled={!agent.id || terminalOnly} busy={actions.busy} error={actions.error} onSend={reply} />
        </div>
      </footer>
      {terminalOpen && agent.id && <TerminalDialog id={agent.id} name={titleOf(agent)} onClose={() => setTerminalOpen(false)} />}
    </section>
  );
}
