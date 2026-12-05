import { useEffect, useState } from 'react';
import { api, type Agent } from '@/api/client';
import { Conversation } from '@/features/conversation/conversation';
import { TerminalDialog } from '@/features/terminal/terminal-dialog';
import { agentKey, agentName, mustAnswerInTerminal } from '@/state/agent-helpers';
import { usePageVisible } from '@/state/use-browser';
import { AgentHeader } from './agent-header';
import { ReplyBox, WaitingOnYouBanner } from './reply-box';
import { useAgentActions } from './use-agent-actions';

interface Props {
  agent: Agent;
  onReplySent: (agent: Agent) => void;
  onAgentChanged: () => void;
  onBack?: () => void;
}

export function AgentPanel({ agent, onReplySent, onAgentChanged, onBack }: Props) {
  const actions = useAgentActions(agent, onAgentChanged);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const key = agentKey(agent);
  const answerInTerminal = mustAnswerInTerminal(agent);
  const placeholder = answerInTerminal
    ? 'This one is answered in the terminal'
    : agent.id
      ? `Reply to ${agentName(agent)}`
      : 'This session cannot be replied to from here';

  const visible = usePageVisible();
  useEffect(() => {
    if (agent.unread && visible) api.read(key).catch(() => {});
  }, [key, agent.unread, visible]);

  const reply = async (text: string) => {
    const sent = await actions.reply(text);
    if (sent) onReplySent(agent);
    return sent;
  };

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col" aria-label={agentName(agent)}>
      <AgentHeader agent={agent} actions={actions} onOpenTerminal={() => setTerminalOpen(true)} onBack={onBack} />
      <Conversation sessionId={agent.sessionId} />
      <footer className="border-t px-6 py-4">
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          {agent.waitingFor && (
            <WaitingOnYouBanner
              reason={agent.waitingFor}
              answerInTerminal={answerInTerminal}
              onOpenTerminal={() => setTerminalOpen(true)}
            />
          )}
          <ReplyBox
            placeholder={placeholder}
            disabled={!agent.id || answerInTerminal || (actions.busy && !actions.sending)}
            busy={actions.sending}
            error={actions.error}
            onSend={reply}
          />
        </div>
      </footer>
      {terminalOpen && agent.id && (
        <TerminalDialog id={agent.id} name={agentName(agent)} onClose={() => setTerminalOpen(false)} />
      )}
    </section>
  );
}
