import { PREFS } from './state.js';

export function savePrefs() {
  fetch('/api/prefs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prefs: PREFS }) }).catch(() => {});
}
