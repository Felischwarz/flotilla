import type { Agent } from '../../shared/agent.ts';
import { DEFAULT_RUNTIME } from '../runtimes/catalogue.ts';
import type { RuntimeStore } from '../runtimes/keys.ts';
import type { ActivityEnricher } from './activity.ts';
import type { AgentDiscovery } from './discovery.ts';
import type { StatusTracker } from './tracker.ts';

export class AgentService {
  private readonly discovery: AgentDiscovery;
  private readonly activity: ActivityEnricher;
  private readonly tracker: StatusTracker;
  private readonly runtimes: RuntimeStore;
  private readInFlight: Promise<Agent[]> | null = null;
  private syncInFlight: Promise<Agent[]> | null = null;
  private syncedOnce = false;

  constructor(deps: {
    discovery: AgentDiscovery;
    activity: ActivityEnricher;
    tracker: StatusTracker;
    runtimes: RuntimeStore;
  }) {
    this.discovery = deps.discovery;
    this.activity = deps.activity;
    this.tracker = deps.tracker;
    this.runtimes = deps.runtimes;
  }

  invalidate(): void {
    this.discovery.invalidate();
  }

  snapshot(): Promise<Agent[]> {
    if (!this.syncedOnce) return this.sync();
    if (this.readInFlight) return this.readInFlight;
    this.readInFlight = this.build(false).finally(() => {
      this.readInFlight = null;
    });
    return this.readInFlight;
  }

  sync(): Promise<Agent[]> {
    if (this.syncInFlight) return this.syncInFlight;
    this.syncInFlight = this.build(true)
      .then((list) => {
        this.syncedOnce = true;
        return list;
      })
      .finally(() => {
        this.syncInFlight = null;
      });
    return this.syncInFlight;
  }

  private async build(commitTransitions: boolean): Promise<Agent[]> {
    const discovered = await this.discovery.discover();
    const enriched = await this.activity.enrich(discovered);
    const list = commitTransitions
      ? await this.tracker.sync(enriched)
      : await this.tracker.attachView(enriched);

    const runtimeMap = await this.runtimes.getRuntimeMap();
    for (const a of list) {
      a.runtime = (a.id && runtimeMap[a.id]) || (a.onBedrock ? 'bedrock' : DEFAULT_RUNTIME);
    }
    return list;
  }
}
