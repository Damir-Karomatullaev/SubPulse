import React, { useEffect, useState } from 'react';
import { Loader2, WifiOff } from 'lucide-react';
import {
  autoSyncController,
  formatRelativeSyncLabel,
  type AutoSyncSnapshot,
} from '../data/autoSync';
import { isAndroidNative } from '../data/notifications';

interface SyncStatusPillProps {
  onClick?: () => void;
}

export const SyncStatusPill: React.FC<SyncStatusPillProps> = ({ onClick }) => {
  const [snap, setSnap] = useState<AutoSyncSnapshot>(() => autoSyncController.getSnapshot());
  const [, setTick] = useState(0);
  const android = isAndroidNative();

  useEffect(() => {
    if (!android) return;
    const unsub = autoSyncController.subscribe(setSnap);
    const interval = window.setInterval(() => setTick((t) => t + 1), 30_000);
    return () => {
      unsub();
      window.clearInterval(interval);
    };
  }, [android]);

  if (!android || snap.state === 'unpaired') return null;

  const dotColor =
    snap.state === 'synced'
      ? 'bg-[#30D158]'
      : snap.state === 'offline'
        ? 'bg-[#FF9F0A]'
        : snap.state === 'revoked' || snap.state === 'error'
          ? 'bg-[#FF453A]'
          : 'bg-[#0A84FF]';

  const label = formatRelativeSyncLabel(snap);

  return (
    <button
      type="button"
      onClick={onClick}
      title={snap.message || label}
      className="inline-flex h-[32px] max-w-[220px] items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 text-[11px] font-medium text-white/75 transition-colors hover:bg-white/[0.08] hover:text-white"
    >
      {snap.state === 'syncing' ? (
        <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#64D2FF]" />
      ) : snap.state === 'offline' ? (
        <WifiOff className="h-3 w-3 shrink-0 text-[#FF9F0A]" />
      ) : (
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />
      )}
      <span className="truncate">{label}</span>
    </button>
  );
};
