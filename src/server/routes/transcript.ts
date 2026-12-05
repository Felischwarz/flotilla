import { sendJSON } from '../infra/http.ts';
import type { RouteTable } from '../infra/router.ts';
import { readFrom, readTail, type TranscriptFiles } from '../transcript/files.ts';
import { parseTranscript } from '../transcript/parser.ts';

export function createTranscriptRoutes(transcripts: TranscriptFiles): RouteTable {
  return {
    'GET /api/transcript': async ({ res, url }) => {
      const sid = url.searchParams.get('session') || '';
      const file = await transcripts.find(sid);

      if (!file) {
        return sendJSON(res, 200, { error: 'No transcript yet', sessionId: sid, events: [], offset: 0 });
      }

      const fromRaw = url.searchParams.get('from');
      if (fromRaw != null) {
        const from = Math.max(0, Number(fromRaw) || 0);
        const { text, offset, size } = await readFrom(file, from);
        return sendJSON(res, 200, { sessionId: sid, delta: true, offset, size, events: parseTranscript(text) });
      }

      const max = Math.min(Number(url.searchParams.get('max') || 1_500_000), 40_000_000);
      const { text, truncated, size } = await readTail(file, max);
      const events = parseTranscript(text);
      return sendJSON(res, 200, { sessionId: sid, file, size, truncated, shown: max, offset: size, events });
    },
  };
}
