import { useEffect, useState } from 'react';
import { api, type Agent } from '@/lib/api';
import { Conversation } from '@/features/conversation/conversation';
import { TerminalDialog } from '@/features/terminal/terminal-dialog';
import { usePageVisible } from '@/hooks/use-page-visible';
import { keyOf, needsTerminal, titleOf } from './agents';
import { AgentHeader } from './agent-header';
import { Composer } from './composer';
import { useAgentActions } from './use-agent-actions';
import { WaitingBanner } from './waiting-banner';

interface Props { agent: Agent; onReplied: (agent: Agent) => void; onChanged: () => void; onBack?: () => void }

export function AgentView({ agent, onReplied, onChanged, onBack }: Props) {
  const actions = useAgentActions(agent, onChanged);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const key = keyOf(agent);
  const terminalOnly = needsTerminal(agent);
  const placeholder = terminalOnly ? 'This one is answered in the terminal' : agent.id ? `Reply to ${titleOf(agent)}` : 'This session cannot be replied to from here';

  const visible = usePageVisible();
  useEffect(() => { if (agent.unread && visible) api.read(key).catch(() => {}); }, [key, agent.unread, visible]);

  const reply = async (text: string) => {
    const sent = await actions.reply(text);
    if (sent) onReplied(agent);
    return sent;
  };

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col" aria-label={titleOf(agent)}>
      <AgentHeader agent={agent} actions={actions} onOpenTerminal={() => setTerminalOpen(true)} onBack={onBack} />
      <Conversation sessionId={agent.sessionId} />
      <footer className="border-t px-6 py-4">
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          {agent.waitingFor && <WaitingBanner reason={agent.waitingFor} terminalOnly={terminalOnly} onOpenTerminal={() => setTerminalOpen(true)} />}
          <Composer placeholder={placeholder} disabled={!agent.id || terminalOnly || (actions.busy && !actions.sending)} busy={actions.sending} error={actions.error} onSend={reply} />
        </div>
      </footer>
      {terminalOpen && agent.id && <TerminalDialog id={agent.id} name={titleOf(agent)} onClose={() => setTerminalOpen(false)} />}
    </section>
  );
}
