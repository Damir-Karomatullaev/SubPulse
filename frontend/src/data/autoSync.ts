import { App as CapApp } from '@capacitor/app';
import type { AutoSyncState, SyncMergeStats } from '../types';
import { dataClient } from './index';
import {
  SyncOfflineError,
  SyncRevokedError,
  getSavedMacPairing,
} from './localSqlite/sqliteProvider';
import { isAndroidNative } from './notifications';

export interface AutoSyncSnapshot {
  state: AutoSyncState;
  lastSyncAt: string;
  macName: string;
  message: string;
}

type Listener = (snap: AutoSyncSnapshot) => void;

class AutoSyncController {
  private listeners = new Set<Listener>();
  private debounceTimer: number | null = null;
  private inFlight: Promise<SyncMergeStats | null> | null = null;
  private onSyncedCallback: (() => Promise<void> | void) | null = null;
  private lifecycleAttached = false;
  private snap: AutoSyncSnapshot = this.buildInitialSnapshot();

  private buildInitialSnapshot(): AutoSyncSnapshot {
    if (!isAndroidNative()) {
      return { state: 'idle', lastSyncAt: '', macName: '', message: '' };
    }
    const pairing = getSavedMacPairing();
    if (!pairing) {
      return { state: 'unpaired', lastSyncAt: '', macName: '', message: '' };
    }
    return {
      state: pairing.last_sync_at ? 'synced' : 'idle',
      lastSyncAt: pairing.last_sync_at || '',
      macName: pairing.mac_name || 'Mac',
      message: '',
    };
  }

  getSnapshot(): AutoSyncSnapshot {
    return this.snap;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.snap);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(patch: Partial<AutoSyncSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const listener of this.listeners) {
      listener(this.snap);
    }
  }

  refreshPairingState(): void {
    this.snap = this.buildInitialSnapshot();
    this.emit({});
  }

  setOnSynced(cb: () => Promise<void> | void): void {
    this.onSyncedCallback = cb;
  }

  attachLifecycle(): () => void {
    if (!isAndroidNative() || this.lifecycleAttached) {
      return () => {};
    }
    this.lifecycleAttached = true;
    const handlePromise = CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive && getSavedMacPairing()) {
        void this.syncNow({ silent: true });
      }
    });
    return () => {
      this.lifecycleAttached = false;
      void handlePromise.then((h) => h.remove());
    };
  }

  scheduleDebouncedSync(delayMs = 2500): void {
    if (!isAndroidNative() || !getSavedMacPairing()) return;
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow({ silent: true });
    }, delayMs);
  }

  async syncNow(opts?: { silent?: boolean }): Promise<SyncMergeStats | null> {
    if (!isAndroidNative()) return null;
    const pairing = getSavedMacPairing();
    if (!pairing) {
      this.emit({ state: 'unpaired', macName: '', message: '' });
      return null;
    }
    if (this.inFlight) return this.inFlight;

    this.emit({ state: 'syncing', macName: pairing.mac_name || 'Mac', message: '' });
    this.inFlight = (async () => {
      try {
        const res = await dataClient.autoSyncWithPairedMac();
        this.emit({
          state: 'synced',
          lastSyncAt: res.syncedAt,
          macName: pairing.mac_name || 'Mac',
          message: '',
        });
        await this.onSyncedCallback?.();
        return res.stats;
      } catch (err) {
        if (err instanceof SyncRevokedError) {
          this.emit({ state: 'revoked', message: err.message });
          if (!opts?.silent) throw err;
          return null;
        }
        if (err instanceof SyncOfflineError) {
          this.emit({
            state: 'offline',
            message: 'Офлайн — синхронизируется при подключении к Wi-Fi',
          });
          if (!opts?.silent) throw err;
          return null;
        }
        this.emit({
          state: 'error',
          message: err instanceof Error ? err.message : 'Ошибка синхронизации',
        });
        if (!opts?.silent) throw err;
        return null;
      } finally {
        this.inFlight = null;
      }
    })();

    return this.inFlight;
  }
}

export const autoSyncController = new AutoSyncController();

export function formatRelativeSyncLabel(snap: AutoSyncSnapshot): string {
  if (snap.state === 'syncing') return 'Синхронизация…';
  if (snap.state === 'offline') return 'Офлайн — ждёт Wi-Fi';
  if (snap.state === 'revoked') return 'Отвязано на Mac';
  if (snap.state === 'error') return 'Ошибка синка';
  if (snap.state === 'unpaired') return 'Не привязано';
  if (!snap.lastSyncAt) return 'Готово к синку';

  const ts = Date.parse(snap.lastSyncAt);
  if (!Number.isFinite(ts)) return 'Синхронизировано';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Синхронизировано только что';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Синхронизировано ${diffMin} мин назад`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Синхронизировано ${diffHr} ч назад`;
  return `Синхронизировано ${Math.floor(diffHr / 24)} дн назад`;
}
