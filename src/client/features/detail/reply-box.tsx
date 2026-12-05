import { useEffect, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

interface Props {
  placeholder: string;
  disabled: boolean;
  busy: boolean;
  error: string;
  onSend: (text: string) => Promise<boolean>;
}

export function WaitingOnYouBanner({
  reason,
  answerInTerminal,
  onOpenTerminal,
}: {
  reason: string;
  answerInTerminal: boolean;
  onOpenTerminal: () => void;
}) {
  return (
    <div role="status" className="flex items-center gap-3 rounded-lg border border-foreground px-3 py-2 text-sm">
      <p className="min-w-0 flex-1">
        <span className="font-medium">Waiting on you.</span> <span className="font-mono text-xs">{reason}</span>
      </p>
      <Button size="sm" variant={answerInTerminal ? 'default' : 'outline'} onClick={onOpenTerminal}>
        Answer in terminal
      </Button>
    </div>
  );
}

export function ReplyBox({ placeholder, disabled, busy, error, onSend }: Props) {
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  const body = text.trim();

  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => setSent(false), 4000);
    return () => clearTimeout(timer);
  }, [sent]);

  const send = async () => {
    if (!body || busy || disabled) return;
    if (await onSend(body)) {
      setText('');
      setSent(true);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void send();
  };

  return (
    <>
      <div className="flex items-end gap-2">
        <Textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSent(false);
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label="Reply"
          rows={2}
          disabled={disabled}
          className="max-h-60 min-h-16 resize-none"
        />
        <Button onClick={send} disabled={busy || !body || disabled}>
          {busy ? 'Sending…' : 'Send'}
        </Button>
      </div>
      {error && (
        <p className="text-xs font-medium" role="alert">
          {error}
        </p>
      )}
      {sent && !error && (
        <p className="text-xs text-muted-foreground" role="status">
          Sent.
        </p>
      )}
    </>
  );
}
