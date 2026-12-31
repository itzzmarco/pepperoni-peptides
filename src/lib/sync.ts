import { splitKey, type KV, type LedgerStore, type RemoteItem } from './store';

/** A row as the server returns it: the item plus when the server last saved it. */
export interface PulledItem extends RemoteItem {
  updated_at: string;
}

/** The account's copy of the log. `pull` returns everything saved after `since`, or everything when it's null. */
export interface Remote {
  pull(since: string | null): Promise<PulledItem[]>;
  push(items: RemoteItem[]): Promise<void>;
}

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

interface Saved {
  /** Item keys with changes not yet sent, each with a number that goes up on every edit, so one made mid-send isn't dropped. */
  pending: Record<string, number>;
  /** Newest server time already pulled. */
  cursor: string | null;
  lastSynced: string | null;
}

/** Pulls start a little before the newest server time seen, in case two saves landed out of order. */
const OVERLAP_MS = 2 * 60_000;
const BATCH = 500;

/** How long to wait for another tab to finish syncing. One that has hung, or been put to sleep, shouldn't hold up this one. */
const TURN_MS = 15_000;

/**
 * Runs `fn` while no other tab is doing the same. Two tabs share one queue, so without this a slow send from one could
 * land after a newer change the other already sent, and put the old version back.
 * ponytail: past TURN_MS, or in a browser without Web Locks, it runs anyway; a version check on the server would close that gap.
 */
async function inTurn(name: string, fn: () => Promise<void>) {
  let started = false;
  try {
    await navigator.locks.request(name, { signal: AbortSignal.timeout(TURN_MS) }, () => { started = true; return fn(); });
  } catch (e) {
    if (started) throw e;
    await fn();
  }
}

export const syncStateKey = (uid: string) => `peptide-ledger:sync:${uid}`;

/**
 * Keeps one account's log on this device in step with the server. Changes made here are queued
 * and sent first, then anything newer on the server is pulled in. The latest save of an item wins.
 * Every open tab runs one of these over the same stored queue, so each reads it again before changing it.
 */
export class Sync {
  status: SyncStatus = 'idle';
  error = '';
  private saved: Saved = { pending: {}, cursor: null, lastSynced: null };
  private stored = true;
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private listeners = new Set<() => void>();

  constructor(private store: LedgerStore, private kv: KV | null, private remote: Remote, private uid: string) {
    this.refresh();
  }

  /** Takes in what another tab queued, sent or pulled. Once a save has failed, only this tab's memory has the full queue. */
  private refresh() {
    if (!this.stored) return;
    try {
      const raw = JSON.parse(this.kv?.getItem(syncStateKey(this.uid)) ?? 'null');
      if (raw && typeof raw === 'object') this.saved = { pending: raw.pending ?? {}, cursor: raw.cursor ?? null, lastSynced: raw.lastSynced ?? null };
    } catch { /* keep what is in memory */ }
  }
  /** The same for the log itself, so an entry another tab just added isn't taken for a deleted one. */
  private refreshAll() {
    this.refresh();
    if (this.store.persistent) this.store.reload();
  }
  private save() {
    try { this.kv?.setItem(syncStateKey(this.uid), JSON.stringify(this.saved)); this.stored = true; } catch { this.stored = false; }
  }
  private set(status: SyncStatus, error = '') {
    this.status = status;
    this.error = error;
    this.listeners.forEach(l => l());
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  get pendingCount() { this.refresh(); return Object.keys(this.saved.pending).length; }
  get lastSynced() { return this.saved.lastSynced; }

  /** Queues items changed on this device. */
  mark(keys: string[]) {
    this.refresh();
    for (const k of keys) this.saved.pending[k] = Math.max(Date.now(), (this.saved.pending[k] ?? 0) + 1);
    this.save();
    // A change during a sync gets sent by one more pass of that sync.
    if (this.running) this.again = true;
    this.listeners.forEach(l => l());
  }

  /** Sends queued changes, then pulls newer ones. Calls made while a sync is running join it and run once more after. */
  run(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        this.set('syncing');
        try {
          await inTurn(syncStateKey(this.uid), async () => {
            if (this.stopped) return;
            await this.pushOnce();
            if (this.stopped) return;
            await this.pullOnce();
            if (this.stopped) return;
            this.saved.lastSynced = new Date().toISOString();
            this.save();
          });
          if (this.stopped) return;
          this.set('synced');
        } catch (e) {
          if (this.stopped) return;
          this.set(isOffline(e) ? 'offline' : 'error', errorText(e));
          return;
        }
      } while (this.again && !this.stopped);
    })().finally(() => { this.running = null; });
    return this.running;
  }

  /** Stops syncing, for example after sign-out. A sync already on the wire finishes without touching the store. */
  stop() {
    this.stopped = true;
  }

  private async pushOnce() {
    this.refreshAll();
    const batch = Object.entries(this.saved.pending);
    for (let i = 0; i < batch.length; i += BATCH) {
      const part = batch.slice(i, i + BATCH);
      await this.remote.push(part.map(([key]) => {
        const [kind, id] = splitKey(key);
        const item = this.store.find(key);
        return item ? { kind, id, data: item, deleted: false } : { kind, id, data: {}, deleted: true };
      }));
      if (this.stopped) return;
      // Clear only what was sent. An item edited again while this was sending, here or in another tab, stays queued.
      this.refresh();
      for (const [key, g] of part) if (this.saved.pending[key] === g) delete this.saved.pending[key];
      this.save();
    }
  }

  private async pullOnce() {
    const c = this.saved.cursor;
    const since = c ? new Date(Date.parse(c) - OVERLAP_MS).toISOString() : null;
    const rows = await this.remote.pull(since);
    if (this.stopped) return;
    this.refreshAll();
    this.store.applyRemote(rows, key => key in this.saved.pending);
    for (const r of rows) {
      if (!this.saved.cursor || Date.parse(r.updated_at) > Date.parse(this.saved.cursor)) this.saved.cursor = r.updated_at;
    }
    this.save();
  }
}

function isOffline(e: unknown) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = errorText(e).toLowerCase();
  return msg.includes('failed to fetch') || msg.includes('network') || msg.includes('load failed');
}

function errorText(e: unknown) {
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return String(e);
}
