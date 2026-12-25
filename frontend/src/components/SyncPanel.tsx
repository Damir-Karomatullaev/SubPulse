import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  Lock,
  Monitor,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  StopCircle,
  Unlink,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { dataClient } from '../data';
import { autoSyncController, formatRelativeSyncLabel, type AutoSyncSnapshot } from '../data/autoSync';
import { clearMacPairing, getSavedMacPairing } from '../data/localSqlite/sqliteProvider';
import { MobileQrScanner, type PairingScanResult } from './MobileQrScanner';
import type {
  AndroidPairingInfo,
  SyncMergeStats,
  SyncSessionStartResponse,
  SyncStatusResponse,
  ToastItem,
} from '../types';
import { formatDateTimeRu } from '../utils/format';

interface SyncPanelProps {
  onNotify: (type: ToastItem['type'], title: string, description?: string) => void;
  onDataChanged?: () => Promise<void> | void;
}

function summarizeStats(stats: SyncMergeStats): string {
  const parts: string[] = [];
  if (stats.subscriptions_applied > 0) parts.push(`подписок: ${stats.subscriptions_applied}`);
  if (stats.payments_applied > 0) parts.push(`платежей: ${stats.payments_applied}`);
  if (stats.currencies_applied > 0) parts.push(`валют: ${stats.currencies_applied}`);
  if (stats.templates_applied > 0) parts.push(`шаблонов: ${stats.templates_applied}`);
  if (stats.settings_updated > 0) parts.push(`настроек: ${stats.settings_updated}`);
  if (stats.payments_deduplicated > 0) parts.push(`без дублей: ${stats.payments_deduplicated}`);
  return parts.length > 0 ? parts.join(' · ') : 'все данные уже актуальны';
}

export const SyncPanel: React.FC<SyncPanelProps> = ({ onNotify, onDataChanged }) => {
  const isAndroid = dataClient.isAndroidLocal;
  const [status, setStatus] = useState<SyncStatusResponse | null>(null);
  const [session, setSession] = useState<SyncSessionStartResponse | null>(null);
  const [qrSvg, setQrSvg] = useState<string>('');
  const [remainingSec, setRemainingSec] = useState<number>(0);
  const [busySession, setBusySession] = useState(false);
  const [togglingAuto, setTogglingAuto] = useState(false);
  const [unpairingId, setUnpairingId] = useState<string | null>(null);

  // Android state
  const [pairing, setPairing] = useState<AndroidPairingInfo | null>(() =>
    isAndroid ? getSavedMacPairing() : null
  );
  const [autoSnap, setAutoSnap] = useState<AutoSyncSnapshot>(() => autoSyncController.getSnapshot());
  const [scannerOpen, setScannerOpen] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);

  // File snapshot (.subpulse-sync)
  const [exportPass, setExportPass] = useState('');
  const [exporting, setExporting] = useState(false);
  const [importPass, setImportPass] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastExchangeRef = useRef<string>('');
  const prevPairedCountRef = useRef<number>(-1);

  useEffect(() => {
    if (!isAndroid) return;
    return autoSyncController.subscribe((snap) => {
      setAutoSnap(snap);
      setPairing(getSavedMacPairing());
    });
  }, [isAndroid]);

  const loadStatus = useCallback(async () => {
    try {
      const next = await dataClient.getSyncStatus();
      setStatus(next);

      if (!isAndroid) {
        const currentPairedCount = next.paired_devices?.length ?? 0;
        if (prevPairedCountRef.current >= 0 && currentPairedCount > prevPairedCountRef.current) {
          const newest = next.paired_devices?.[0];
          onNotify(
            'success',
            'Устройство привязано!',
            newest ? `${newest.device_name} теперь синхронизируется автоматически.` : undefined
          );
          setSession(null);
          setQrSvg('');
          setRemainingSec(0);
          await onDataChanged?.();
        }
        prevPairedCountRef.current = currentPairedCount;
      }

      const latestExchange = next.session.last_exchange_at;
      if (latestExchange && latestExchange !== lastExchangeRef.current) {
        const hadBaseline = lastExchangeRef.current !== '';
        lastExchangeRef.current = latestExchange;
        if (hadBaseline && next.session.last_exchange_stats && !isAndroid) {
          onNotify(
            'success',
            'Синхронизация выполнена',
            summarizeStats(next.session.last_exchange_stats)
          );
          await onDataChanged?.();
        }
      }
      if (!next.session.active && !isAndroid) {
        setSession(null);
        setQrSvg('');
        setRemainingSec(0);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [isAndroid, onDataChanged, onNotify]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Poll session status & countdown while one-time QR pairing is active
  useEffect(() => {
    if (!session?.active) return;

    const updateTimer = () => {
      const expiresMs = Date.parse(session.expires_at);
      const left = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
      setRemainingSec(left);
      if (left <= 0) {
        setSession(null);
        setQrSvg('');
      }
    };
    updateTimer();
    const timer = window.setInterval(updateTimer, 1000);
    const poller = window.setInterval(() => {
      void loadStatus();
    }, 2000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(poller);
    };
  }, [loadStatus, session]);

  const handleToggleAutoSync = async (enabled: boolean) => {
    setTogglingAuto(true);
    try {
      const next = await dataClient.updateSyncSettings(enabled);
      setStatus(next);
      onNotify(
        'success',
        enabled ? 'Автосинхронизация включена' : 'Автосинхронизация выключена',
        enabled
          ? `Слушает привязанные устройства на порту ${next.auto_sync_port || next.session.port}.`
          : 'Входящие автосинхронизации остановлены.'
      );
    } catch (err) {
      onNotify(
        'error',
        'Не удалось обновить настройку',
        err instanceof ApiError ? err.message : undefined
      );
    } finally {
      setTogglingAuto(false);
    }
  };

  const handleStartPairQr = async () => {
    setBusySession(true);
    try {
      const started = await dataClient.startSyncSession(300);
      // Chunky, ultra-scannable QR encoding ONLY compact URI (sp://IP:port/123456)
      const compactQrText =
        started.pair_uri ||
        `sp://${started.host}:${started.port}/${started.pair_code || ''}`;
      const svg = await QRCode.toString(compactQrText, {
        type: 'svg',
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 220,
        color: { dark: '#0B0D12', light: '#FFFFFF' },
      });
      setSession(started);
      setQrSvg(svg);
      await loadStatus();
      onNotify(
        'info',
        'Код и QR-код привязки готовы (5 мин)',
        started.pair_code_display
          ? `Код: ${started.pair_code_display} · ${started.host}:${started.port}`
          : 'Отсканируйте QR или введите 6-значный код на Android.'
      );
    } catch (err) {
      onNotify(
        'error',
        'Не удалось создать код привязки',
        err instanceof ApiError ? err.message : 'Проверьте локальную сеть.'
      );
    } finally {
      setBusySession(false);
    }
  };

  const handleCopyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotify('success', `${label} скопировано`, value);
    } catch {
      onNotify('error', 'Не удалось скопировать в буфер обмена');
    }
  };

  const handleStopSession = async () => {
    setBusySession(true);
    try {
      await dataClient.stopSyncSession();
      setSession(null);
      setQrSvg('');
      setRemainingSec(0);
      await loadStatus();
    } finally {
      setBusySession(false);
    }
  };

  const handleUnpairMacSide = async (deviceId: string, deviceName: string) => {
    setUnpairingId(deviceId);
    try {
      await dataClient.unpairDevice(deviceId);
      onNotify('info', `Устройство «${deviceName}» отвязано`, 'Доступ по старому ключу отозван.');
      await loadStatus();
    } catch (err) {
      onNotify(
        'error',
        'Не удалось отвязать устройство',
        err instanceof ApiError ? err.message : undefined
      );
    } finally {
      setUnpairingId(null);
    }
  };

  const handlePairingResult = async (result: PairingScanResult) => {
    setSyncingNow(true);
    try {
      const stats =
        result.kind === 'code'
          ? await dataClient.pairWithCodeAndHost(
              result.target.host,
              result.target.port,
              result.target.pairCode,
              result.target.mdns
            )
          : await dataClient.exchangeWithMacQr(result.payload);
      autoSyncController.refreshPairingState();
      setPairing(getSavedMacPairing());
      onNotify('success', 'Привязано и синхронизировано!', summarizeStats(stats));
      await loadStatus();
      await onDataChanged?.();
    } catch (err) {
      onNotify(
        'error',
        'Не удалось привязаться к Mac',
        err instanceof Error ? err.message : 'Проверьте Wi-Fi и код привязки.'
      );
      throw err;
    } finally {
      setSyncingNow(false);
    }
  };

  const handleManualSyncAndroid = async () => {
    setSyncingNow(true);
    try {
      const stats = await autoSyncController.syncNow({ silent: false });
      if (stats) {
        onNotify('success', 'Синхронизация завершена', summarizeStats(stats));
      }
      setPairing(getSavedMacPairing());
      await loadStatus();
    } catch (err) {
      onNotify(
        'error',
        'Не удалось синхронизироваться',
        err instanceof Error ? err.message : 'Проверьте подключение к Wi-Fi.'
      );
    } finally {
      setSyncingNow(false);
    }
  };

  const handleUnpairAndroidSide = () => {
    clearMacPairing();
    setPairing(null);
    autoSyncController.refreshPairingState();
    onNotify('info', 'Mac отвязан', 'Автосинхронизация остановлена. Можно привязаться заново по QR.');
  };

  const handleExportSnapshot = async () => {
    setExporting(true);
    try {
      const saved = await dataClient.exportSyncFile(exportPass);
      if (saved) {
        onNotify(
          'success',
          'Снимок сохранён',
          exportPass.trim()
            ? 'Зашифрован паролем (AES-256-GCM).'
            : 'Файл готов для импорта на другом устройстве.'
        );
      }
    } catch (err) {
      onNotify(
        'error',
        'Не удалось экспортировать снимок',
        err instanceof ApiError ? err.message : undefined
      );
    } finally {
      setExporting(false);
    }
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImporting(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const res = await dataClient.importSyncFile(parsed, importPass);
      onNotify('success', 'Снимок импортирован', summarizeStats(res.stats));
      await loadStatus();
      await onDataChanged?.();
    } catch (err) {
      onNotify(
        'error',
        'Ошибка импорта снимка',
        err instanceof ApiError
          ? err.message
          : 'Проверьте формат .subpulse-sync и пароль.'
      );
    } finally {
      setImporting(false);
    }
  };

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');
  const autoEnabled = Boolean(status?.auto_sync_enabled);
  const pairedDevices = status?.paired_devices ?? [];

  return (
    <section className="glass-panel rounded-2xl p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/15 text-[#64D2FF] ring-1 ring-inset ring-[#0A84FF]/25">
            {isAndroid ? <Monitor className="h-5 w-5" /> : <Smartphone className="h-5 w-5" />}
          </div>
          <div>
            <h3 className="text-[14.5px] font-semibold text-white">
              {isAndroid ? 'Синхронизация с Mac' : 'Синхронизация с Android'}
            </h3>
            <p className="mt-0.5 text-[12px] leading-relaxed text-white/50">
              {isAndroid
                ? 'Однократная привязка по QR-коду с Mac. После этого изменения синхронизируются автоматически по Wi-Fi (AES-256-GCM).'
                : 'Одноразовый QR-код привязывает телефон навсегда. Дальше обмен идёт автоматически в локальной сети (AES-256-GCM) без облака и аккаунтов.'}
            </p>
            {!isAndroid && status?.last_sync_at && (
              <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11.5px] text-[#30D158]/90">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Последний обмен: {formatDateTimeRu(status.last_sync_at)}
                {status.last_peer_name ? ` (${status.last_peer_name})` : ''}
              </p>
            )}
          </div>
        </div>

        {isAndroid ? (
          <button
            type="button"
            disabled={syncingNow}
            onClick={() => setScannerOpen(true)}
            className="macos-btn-primary inline-flex shrink-0 items-center justify-center gap-2 rounded-[10px] px-4 py-2 text-[12.5px] font-medium disabled:opacity-55"
          >
            {syncingNow ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <QrCode className="h-3.5 w-3.5" />
            )}
            {pairing ? 'Перепривязать QR' : 'Привязать к Mac по QR'}
          </button>
        ) : (
          <button
            type="button"
            disabled={busySession}
            onClick={session ? handleStopSession : handleStartPairQr}
            className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-[10px] px-4 py-2 text-[12.5px] font-medium transition-colors disabled:opacity-55 ${
              session
                ? 'border border-[#FF453A]/30 bg-[#FF453A]/15 text-[#FF6961] hover:bg-[#FF453A]/25'
                : 'macos-btn-primary'
            }`}
          >
            {busySession ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : session ? (
              <StopCircle className="h-3.5 w-3.5" />
            ) : (
              <QrCode className="h-3.5 w-3.5" />
            )}
            {session ? 'Скрыть QR-код' : 'Привязать Android (QR)'}
          </button>
        )}
      </div>

      {/* MAC: Persistent Auto-Sync Toggle & Paired Devices */}
      {!isAndroid && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-black/25 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              {autoEnabled ? (
                <Wifi className="mt-0.5 h-4 w-4 shrink-0 text-[#30D158]" />
              ) : (
                <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-white/40" />
              )}
              <div>
                <div className="text-[13px] font-medium text-white">
                  Автосинхронизация в локальной сети
                </div>
                <p className="mt-0.5 text-[11.5px] text-white/50">
                  {autoEnabled && status?.session.listener_running
                    ? `Активна на ${status.session.host}:${status.session.port} (${status.session.mdns}). Принимает только привязанные устройства.`
                    : 'Выключена — Mac не принимает автоматические запросы от телефона.'}
                </p>
              </div>
            </div>
            <label className="inline-flex shrink-0 cursor-pointer items-center gap-2">
              {togglingAuto && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/50" />}
              <span className="text-[12px] text-white/75">{autoEnabled ? 'Вкл' : 'Выкл'}</span>
              <input
                type="checkbox"
                checked={autoEnabled}
                disabled={togglingAuto}
                onChange={(e) => void handleToggleAutoSync(e.target.checked)}
                className="h-4 w-4 rounded accent-[#0A84FF]"
              />
            </label>
          </div>

          {/* Paired devices list */}
          {pairedDevices.length > 0 && (
            <div className="rounded-xl border border-white/[0.07] bg-black/20 p-4">
              <div className="mb-2.5 text-[11.5px] font-medium uppercase tracking-wider text-white/45">
                Привязанные устройства ({pairedDevices.length})
              </div>
              <div className="divide-y divide-white/[0.06]">
                {pairedDevices.map((dev) => (
                  <div
                    key={dev.device_id}
                    className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#30D158]/15 text-[#30D158]">
                        <Smartphone className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-white">{dev.device_name}</div>
                        <div className="text-[11px] text-white/45">
                          {dev.last_sync_at
                            ? `Синк: ${formatDateTimeRu(dev.last_sync_at)}`
                            : 'Ещё не синхронизировалось'}
                          {dev.last_ip ? ` · ${dev.last_ip}` : ''}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={unpairingId === dev.device_id}
                      onClick={() => void handleUnpairMacSide(dev.device_id, dev.device_name)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#FF453A]/25 bg-[#FF453A]/10 px-3 py-1.5 text-[11.5px] font-medium text-[#FF6961] transition-colors hover:bg-[#FF453A]/20 disabled:opacity-50"
                    >
                      {unpairingId === dev.device_id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Unlink className="h-3.5 w-3.5" />
                      )}
                      Отвязать устройство
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ANDROID: Paired Mac status card */}
      {isAndroid && pairing && (
        <div className="mt-5 rounded-xl border border-white/[0.08] bg-black/25 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#30D158]/15 text-[#30D158]">
                <Monitor className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="text-[13.5px] font-semibold text-white">{pairing.mac_name}</div>
                <div className="mt-0.5 text-[11.5px] text-white/50">
                  {pairing.mac_host}:{pairing.port}
                  {pairing.mac_mdns ? ` · ${pairing.mac_mdns}` : ''}
                </div>
                <div className="mt-1 text-[11.5px] text-[#64D2FF]">
                  {formatRelativeSyncLabel(autoSnap)}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={syncingNow || autoSnap.state === 'syncing'}
                onClick={() => void handleManualSyncAndroid()}
                className="macos-btn-secondary inline-flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12px] font-medium disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    syncingNow || autoSnap.state === 'syncing' ? 'animate-spin' : ''
                  }`}
                />
                Синхронизировать
              </button>
              <button
                type="button"
                onClick={handleUnpairAndroidSide}
                className="inline-flex items-center gap-1.5 rounded-[9px] border border-[#FF453A]/25 bg-[#FF453A]/10 px-3 py-1.5 text-[12px] font-medium text-[#FF6961]"
              >
                <Unlink className="h-3.5 w-3.5" />
                Отвязать
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active one-time pairing session on Mac: Big 6-digit code + Chunky compact QR */}
      {!isAndroid && session && qrSvg && (
        <div className="mt-5 flex flex-col items-center gap-5 rounded-2xl border border-[#0A84FF]/25 bg-[#0A84FF]/[0.06] p-5 sm:flex-row sm:items-start">
          <div
            className="shrink-0 overflow-hidden rounded-xl bg-white p-2.5 shadow-lg"
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
          <div className="flex-1 space-y-3 text-center sm:text-left">
            <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              <div className="inline-flex items-center gap-2 rounded-full bg-[#30D158]/15 px-3 py-1 text-[11.5px] font-medium text-[#30D158]">
                <Wifi className="h-3.5 w-3.5" />
                Действует{' '}
                <span className="tabular font-semibold">
                  {mm}:{ss}
                </span>
              </div>
              {typeof status?.session.attempts_left === 'number' && status.session.attempts_left > 0 && (
                <span className="rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-white/60">
                  Попыток: {status.session.attempts_left}
                </span>
              )}
            </div>

            {/* Big readable 6-digit pairing code (works without camera!) */}
            {session.pair_code_display && (
              <div className="rounded-xl border border-white/10 bg-black/30 px-4 py-3">
                <div className="text-[11px] uppercase tracking-wider text-white/45">
                  Код привязки (введите на Android)
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                  <span className="tabular text-[32px] font-bold leading-none tracking-[0.14em] text-white">
                    {session.pair_code_display}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyText(session.pair_code_display || '', 'Код')}
                    className="macos-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Код
                  </button>
                  {session.pair_uri && (
                    <button
                      type="button"
                      onClick={() => void handleCopyText(session.pair_uri || '', 'Ссылка')}
                      className="macos-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Ссылка
                    </button>
                  )}
                </div>
              </div>
            )}

            <p className="text-[12px] text-white/60">
              Адрес Mac:{' '}
              <code className="rounded bg-black/35 px-1.5 py-0.5 text-[12.5px] font-medium text-white/90">
                {session.host}:{session.port}
              </code>
              {session.mdns && (
                <>
                  {' '}
                  ·{' '}
                  <code className="rounded bg-black/35 px-1.5 py-0.5 text-white/75">
                    {session.mdns}
                  </code>
                </>
              )}
            </p>
            <div className="flex items-start gap-2 rounded-xl border border-white/[0.07] bg-black/25 px-3 py-2 text-left text-[11.5px] text-white/50">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#64D2FF]" />
              <span>
                В QR-коде только короткая ссылка <code>sp://IP:порт/код</code> — без ключей.
                Общий AES-ключ вычисляется на лету через <strong>ECDH P-256 + HKDF-SHA256</strong>.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Fallback: File snapshot (.subpulse-sync) */}
      <div className="mt-5 grid gap-3 border-t border-white/[0.07] pt-5 md:grid-cols-2">
        <div className="rounded-xl border border-white/[0.07] bg-black/20 p-4">
          <div className="mb-2 flex items-center gap-2 text-[12.5px] font-medium text-white/90">
            <Download className="h-4 w-4 text-[#64D2FF]" />
            Экспорт снимка (.subpulse-sync)
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Lock className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/35" />
              <input
                type="password"
                value={exportPass}
                onChange={(e) => setExportPass(e.target.value)}
                placeholder="Пароль (необязательно)"
                className="macos-input w-full rounded-[9px] py-1.5 pl-8 pr-3 text-[12px]"
              />
            </div>
            <button
              type="button"
              disabled={exporting}
              onClick={handleExportSnapshot}
              className="macos-btn-secondary inline-flex shrink-0 items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12px] font-medium disabled:opacity-55"
            >
              {exporting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Сохранить
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-black/20 p-4">
          <div className="mb-2 flex items-center gap-2 text-[12.5px] font-medium text-white/90">
            <Upload className="h-4 w-4 text-[#30D158]" />
            Импорт снимка (.subpulse-sync)
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Lock className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/35" />
              <input
                type="password"
                value={importPass}
                onChange={(e) => setImportPass(e.target.value)}
                placeholder="Пароль, если зашифрован"
                className="macos-input w-full rounded-[9px] py-1.5 pl-8 pr-3 text-[12px]"
              />
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".subpulse-sync,.json,application/json"
              className="hidden"
              onChange={handleImportFileChange}
            />
            <button
              type="button"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
              className="macos-btn-secondary inline-flex shrink-0 items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[12px] font-medium disabled:opacity-55"
            >
              {importing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Выбрать
            </button>
          </div>
        </div>
      </div>

      <MobileQrScanner
        open={scannerOpen}
        defaultHostPort={pairing ? `${pairing.mac_host}:${pairing.port}` : ''}
        onClose={() => setScannerOpen(false)}
        onResult={handlePairingResult}
      />
    </section>
  );
};
