import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Download,
  Loader2,
  Lock,
  QrCode,
  ShieldCheck,
  Smartphone,
  StopCircle,
  Upload,
  Wifi,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { dataClient } from '../data';
import { MobileQrScanner } from './MobileQrScanner';
import type {
  SyncMergeStats,
  SyncQrPayload,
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
  const [status, setStatus] = useState<SyncStatusResponse | null>(null);
  const [session, setSession] = useState<SyncSessionStartResponse | null>(null);
  const [qrSvg, setQrSvg] = useState<string>('');
  const [remainingSec, setRemainingSec] = useState<number>(0);
  const [busySession, setBusySession] = useState(false);

  // File snapshot (.subpulse-sync)
  const [exportPass, setExportPass] = useState('');
  const [exporting, setExporting] = useState(false);
  const [importPass, setImportPass] = useState('');
  const [importing, setImporting] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [syncingQr, setSyncingQr] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastExchangeRef = useRef<string>('');
  const isAndroid = dataClient.isAndroidLocal;

  const loadStatus = useCallback(async () => {
    try {
      const next = await dataClient.getSyncStatus();
      setStatus(next);
      const latestExchange = next.session.last_exchange_at;
      if (latestExchange && latestExchange !== lastExchangeRef.current) {
        const hadBaseline = lastExchangeRef.current !== '';
        lastExchangeRef.current = latestExchange;
        if (hadBaseline && next.session.last_exchange_stats) {
          onNotify(
            'success',
            'Синхронизация выполнена',
            summarizeStats(next.session.last_exchange_stats)
          );
          await onDataChanged?.();
        }
      }
      if (!next.session.active) {
        setSession(null);
        setQrSvg('');
        setRemainingSec(0);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [onDataChanged, onNotify]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Poll session status & countdown while QR session is active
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
    }, 2500);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(poller);
    };
  }, [loadStatus, session]);

  const handleStartSession = async () => {
    setBusySession(true);
    try {
      const started = await dataClient.startSyncSession(300);
      const svg = await QRCode.toString(JSON.stringify(started.qr_payload), {
        type: 'svg',
        margin: 1,
        width: 192,
        color: {
          dark: '#0B0D12',
          light: '#FFFFFF',
        },
      });
      setSession(started);
      setQrSvg(svg);
      await loadStatus();
      onNotify(
        'info',
        'Режим синхронизации включён на 5 минут',
        `Адрес: ${started.host}:${started.port}. Отсканируйте QR на Android.`
      );
    } catch (err) {
      onNotify(
        'error',
        'Не удалось запустить синхронизацию',
        err instanceof ApiError ? err.message : 'Проверьте локальную сеть.'
      );
    } finally {
      setBusySession(false);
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
      onNotify('info', 'Сессия синхронизации закрыта');
    } catch {
      // ignore
    } finally {
      setBusySession(false);
    }
  };

  const handleQrScanned = async (qrPayload: SyncQrPayload) => {
    setSyncingQr(true);
    try {
      const stats = await dataClient.exchangeWithMacQr(qrPayload);
      onNotify('success', 'Синхронизация с Mac выполнена', summarizeStats(stats));
      await loadStatus();
      await onDataChanged?.();
    } catch (err) {
      onNotify(
        'error',
        'Не удалось синхронизироваться с Mac',
        err instanceof Error ? err.message : 'Проверьте Wi-Fi и срок действия QR.'
      );
      throw err;
    } finally {
      setSyncingQr(false);
    }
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
            : 'Файл готов для импорта на Android.'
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

  return (
    <section className="glass-panel rounded-2xl p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/15 text-[#64D2FF] ring-1 ring-inset ring-[#0A84FF]/25">
            <Smartphone className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-[14.5px] font-semibold text-white">
              Синхронизация с Android
            </h3>
            <p className="mt-0.5 text-[12px] leading-relaxed text-white/50">
              Локально по Wi-Fi с одноразовым QR-кодом (AES-256-GCM) или через файл-снимок{' '}
              <code className="rounded bg-white/10 px-1 py-0.5 text-[11px] text-white/75">
                .subpulse-sync
              </code>
              . Облако и аккаунты не требуются.
            </p>
            {status?.last_sync_at && (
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
            disabled={syncingQr}
            onClick={() => setScannerOpen(true)}
            className="macos-btn-primary inline-flex shrink-0 items-center justify-center gap-2 rounded-[10px] px-4 py-2 text-[12.5px] font-medium disabled:opacity-55"
          >
            {syncingQr ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <QrCode className="h-3.5 w-3.5" />
            )}
            Сканировать QR (Mac)
          </button>
        ) : (
          <button
            type="button"
            disabled={busySession}
            onClick={session ? handleStopSession : handleStartSession}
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
            {session ? 'Остановить сессию' : 'Включить Wi-Fi (5 мин)'}
          </button>
        )}
      </div>

      {/* Active QR pairing session */}
      {session && qrSvg && (
        <div className="mt-5 flex flex-col items-center gap-5 rounded-2xl border border-[#0A84FF]/25 bg-[#0A84FF]/[0.06] p-5 sm:flex-row sm:items-start">
          <div
            className="shrink-0 overflow-hidden rounded-xl bg-white p-2 shadow-lg"
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
          <div className="flex-1 space-y-2.5 text-center sm:text-left">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#30D158]/15 px-3 py-1 text-[11.5px] font-medium text-[#30D158]">
              <Wifi className="h-3.5 w-3.5" />
              Слушатель активен · осталось{' '}
              <span className="tabular font-semibold">
                {mm}:{ss}
              </span>
            </div>
            <p className="text-[13px] font-medium text-white">
              Откройте SubPulse на Android → Настройки → Сканировать QR
            </p>
            <p className="text-[12px] text-white/55">
              Адрес в сети:{' '}
              <code className="rounded bg-black/35 px-1.5 py-0.5 text-white/85">
                {session.host}:{session.port}
              </code>
            </p>
            <div className="flex items-start gap-2 rounded-xl border border-white/[0.07] bg-black/25 px-3 py-2 text-left text-[11.5px] text-white/50">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#64D2FF]" />
              <span>
                Основной сервер остаётся на <code>127.0.0.1</code>. Временный порт принимает
                только зашифрованный пакет <code>/api/sync/exchange</code> с одноразовым
                токеном. При первом включении macOS может запросить доступ к локальной сети.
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
        onClose={() => setScannerOpen(false)}
        onScanned={handleQrScanned}
      />
    </section>
  );
};
