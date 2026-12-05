import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { api } from '@/lib/api';
import { errorText, gigabytes, percent } from '@/lib/format';
import { useStats } from './use-stats';

function restart() {
  if (!confirm('Restart flotilla? Agents keep running.')) return;
  api.restart().then(() => setTimeout(() => location.reload(), 2500)).catch((e) => alert(errorText(e)));
}

/** Everything that is not about one agent. */
export function AppMenu() {
  const { usage, memory, load } = useStats();
  const sys = memory?.sys;
  return (
    <DropdownMenu onOpenChange={(open) => { if (open) void load(); }}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Menu"><MoreHorizontal /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal text-muted-foreground">
          Usage this week {percent(usage?.weekUsedFrac)} · week {percent(usage?.weekElapsedFrac)} gone
        </DropdownMenuLabel>
        <DropdownMenuLabel className="font-normal text-muted-foreground">
          Memory {sys ? `${gigabytes(sys.used)} of ${gigabytes(sys.total)}` : '—'}
          {sys && sys.swapUsed > 0 ? ` · ${gigabytes(sys.swapUsed)} swap` : ''}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={restart}>Restart flotilla</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
