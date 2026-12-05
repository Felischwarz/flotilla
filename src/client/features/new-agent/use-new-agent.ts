import { useEffect, useState } from 'react';
import { api, type Meta } from '@/lib/api';
import { errorText } from '@/lib/format';

/** The form behind "New agent": what the server offers, what you typed, and starting it. */
export function useNewAgent(open: boolean, onStarted: () => void) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [form, setForm] = useState({ prompt: '', cwd: '', name: '', model: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    api.meta().then((m) => {
      setMeta(m);
      setForm((f) => (f.cwd ? f : { ...f, cwd: m.cwds[0] || m.home }));
    }).catch((e) => setError(errorText(e)));
  }, [open]);

  const set = (field: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [field]: value }));

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await api.start({ ...form, effort: meta?.defaultEffort || 'medium' });
      if (!result.ok) throw new Error(result.stderr || 'The agent did not start.');
      setForm((f) => ({ ...f, prompt: '', name: '' }));
      onStarted();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return {
    form, set, busy, error, start,
    folders: meta?.cwds || [],
    models: meta?.runtimes.find((r) => r.id === meta.defaultRuntime)?.models || [],
    ready: form.prompt.trim() !== '' && form.cwd.trim() !== '',
  };
}
