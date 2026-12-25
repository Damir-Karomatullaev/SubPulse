import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ClipboardPaste, ImagePlus, KeyRound, Loader2, X } from 'lucide-react';
import type { SyncPairCodeTarget, SyncQrPayload } from '../types';

export type PairingScanResult =
  | { kind: 'code'; target: SyncPairCodeTarget }
  | { kind: 'legacy_qr'; payload: SyncQrPayload };

interface MobileQrScannerProps {
  open: boolean;
  defaultHostPort?: string;
  onClose: () => void;
  onResult: (result: PairingScanResult) => Promise<void> | void;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmap | HTMLCanvasElement | HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

export function parseHostPortInput(raw: string): { host: string; port: number } {
  const cleaned = raw.trim().replace(/^https?:\/\//i, '').replace(/^sp:\/\//i, '').replace(/\/.*$/, '');
  const lastColon = cleaned.lastIndexOf(':');
  if (lastColon === -1) {
    return { host: cleaned, port: 47821 };
  }
  const host = cleaned.slice(0, lastColon).trim();
  const port = Number(cleaned.slice(lastColon + 1).trim());
  if (!host || !Number.isFinite(port) || port <= 0 || port > 65535) {
    throw new Error('Укажите адрес в формате IP:порт (например, 192.168.1.42:47821).');
  }
  return { host, port };
}

export function parseAnyPairingString(raw: string): PairingScanResult {
  const text = raw.trim();
  if (!text) {
    throw new Error('Пустая строка привязки.');
  }

  // 1. Compact QR URI: sp://192.168.1.42:47821/482915
  if (text.toLowerCase().startsWith('sp://')) {
    const match = text.match(/^sp:\/\/([^/:?#]+)(?::(\d+))?\/(\d{3}-?\d{3})/i);
    if (!match) {
      throw new Error('Некорректный формат ссылки sp://IP:порт/код.');
    }
    const host = match[1].trim();
    const port = match[2] ? Number(match[2]) : 47821;
    const pairCode = match[3].replace(/\D/g, '');
    if (pairCode.length !== 6) {
      throw new Error('Код привязки должен содержать 6 цифр.');
    }
    return { kind: 'code', target: { host, port, pairCode } };
  }

  // 2. Legacy JSON QR payload fallback
  const parsed = JSON.parse(text) as Partial<SyncQrPayload>;
  if (!parsed || !parsed.host || !parsed.port || !parsed.token || !parsed.key) {
    throw new Error('Не распознан код привязки SubPulse (ожидается sp://... или JSON).');
  }
  return { kind: 'legacy_qr', payload: parsed as SyncQrPayload };
}

async function decodeQrFromImage(file: File): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  try {
    // 1. Try native Android WebView BarcodeDetector first (fast, handles high-DPI screenshots well)
    if (typeof window.BarcodeDetector === 'function') {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const found = await detector.detect(bitmap);
        const val = found.find((item) => item.rawValue)?.rawValue;
        if (val) return val;
      } catch {
        // Fallback to jsQR below
      }
    }

    // 2. Multi-scale downscale passes for jsQR (solves huge screenshot / moire failures)
    const maxTargets = [Math.min(1400, Math.max(bitmap.width, bitmap.height)), 1000, 600];
    const seenSizes = new Set<number>();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    for (const targetMax of maxTargets) {
      const clamped = Math.max(240, Math.round(targetMax));
      if (seenSizes.has(clamped)) continue;
      seenSizes.add(clamped);

      const scale = Math.min(1, clamped / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bitmap, 0, 0, w, h);

      const data = ctx.getImageData(0, 0, w, h);
      const code = jsQR(data.data, data.width, data.height, { inversionAttempts: 'attemptBoth' });
      if (code?.data) return code.data;
    }
    return null;
  } finally {
    bitmap.close();
  }
}

export const MobileQrScanner: React.FC<MobileQrScannerProps> = ({
  open,
  defaultHostPort = '',
  onClose,
  onResult,
}) => {
  const [tab, setTab] = useState<'code' | 'qr'>('code');
  const [hostPort, setHostPort] = useState(defaultHostPort);
  const [pairCode, setPairCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open && defaultHostPort && !hostPort) {
      setHostPort(defaultHostPort);
    }
  }, [defaultHostPort, hostPort, open]);

  useEffect(() => {
    if (!open || tab !== 'qr') return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let detector: BarcodeDetectorLike | null = null;
    let detectingNative = false;

    if (typeof window.BarcodeDetector === 'function') {
      try {
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        detector = null;
      }
    }

    const startCamera = async () => {
      setError('');
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setError('Камера недоступна. Перейдите на вкладку «По коду» или выберите фото QR.');
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        // Safely request continuous autofocus when supported by Android camera driver
        const track = stream.getVideoTracks()[0];
        if (track && typeof track.applyConstraints === 'function') {
          try {
            await track.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
            });
          } catch {
            // Device doesn't expose focusMode constraint — ignore cleanly
          }
        }

        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();

        const handleDecoded = async (raw: string) => {
          try {
            const parsed = parseAnyPairingString(raw);
            cancelled = true;
            stream?.getTracks().forEach((t) => t.stop());
            setBusy(true);
            await onResult(parsed);
            onClose();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Некорректный QR-код');
          }
        };

        const scanFrame = async () => {
          if (cancelled || !videoRef.current || !canvasRef.current) return;
          const v = videoRef.current;
          if (v.readyState === v.HAVE_ENOUGH_DATA) {
            if (detector && !detectingNative) {
              detectingNative = true;
              try {
                const found = await detector.detect(v);
                const rawVal = found.find((item) => item.rawValue)?.rawValue;
                if (rawVal) {
                  await handleDecoded(rawVal);
                  return;
                }
              } catch {
                detector = null;
              } finally {
                detectingNative = false;
              }
            }

            const canvas = canvasRef.current;
            const scale = Math.min(1, 900 / Math.max(1, v.videoWidth));
            canvas.width = Math.max(1, Math.round(v.videoWidth * scale));
            canvas.height = Math.max(1, Math.round(v.videoHeight * scale));
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height);
              if (code?.data) {
                await handleDecoded(code.data);
                return;
              }
            }
          }
          rafId = window.requestAnimationFrame(() => {
            void scanFrame();
          });
        };
        rafId = window.requestAnimationFrame(() => {
          void scanFrame();
        });
      } catch {
        setError('Нет доступа к камере. Используйте вкладку «По коду» или фото QR-кода.');
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onClose, onResult, open, tab]);

  if (!open) return null;

  const handleCodeInput = (val: string) => {
    const digits = val.replace(/\D/g, '').slice(0, 6);
    setPairCode(digits.length > 3 ? `${digits.slice(0, 3)}-${digits.slice(3)}` : digits);
  };

  const handlePasteClipboard = async () => {
    setError('');
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        setError('Буфер обмена пуст.');
        return;
      }
      if (clip.trim().toLowerCase().startsWith('sp://')) {
        const res = parseAnyPairingString(clip);
        if (res.kind === 'code') {
          setHostPort(`${res.target.host}:${res.target.port}`);
          handleCodeInput(res.target.pairCode);
          return;
        }
      }
      if (clip.trim().startsWith('{')) {
        const res = parseAnyPairingString(clip);
        setBusy(true);
        await onResult(res);
        onClose();
        return;
      }
      const digits = clip.replace(/\D/g, '');
      if (digits.length === 6) {
        handleCodeInput(digits);
        return;
      }
      if (clip.includes(':')) {
        setHostPort(clip.trim());
        return;
      }
      setError('Скопируйте строку sp://IP:порт/код или 6-значный код с Mac.');
    } catch {
      setError('Не удалось прочитать буфер обмена. Вставьте вручную.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { host, port } = parseHostPortInput(hostPort);
      const cleanCode = pairCode.replace(/\D/g, '');
      if (cleanCode.length !== 6) {
        throw new Error('Введите 6-значный код привязки (например, 482-915).');
      }
      await onResult({
        kind: 'code',
        target: { host, port, pairCode: cleanCode },
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось привязать устройство.');
    } finally {
      setBusy(false);
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      const raw = await decodeQrFromImage(file);
      if (!raw) {
        throw new Error('QR-код на изображении не найден. Попробуйте ввести 6-значный код на вкладке «По коду».');
      }
      const parsed = parseAnyPairingString(raw);
      await onResult(parsed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось распознать фото.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Привязка к Mac"
    >
      <div className="fixed inset-0 bg-black/80 backdrop-blur-md" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-[#151822] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[15px] font-semibold text-white">
            <KeyRound className="h-4 w-4 text-[#64D2FF]" />
            Привязать к Mac
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-white/60 hover:bg-white/10 hover:text-white"
            aria-label="Закрыть окно привязки"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs: Code (default, no camera needed!) vs QR / Photo */}
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-black/35 p-1">
          <button
            type="button"
            onClick={() => {
              setError('');
              setTab('code');
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-[12.5px] font-medium transition-colors ${
              tab === 'code' ? 'bg-[#0A84FF] text-white' : 'text-white/60 hover:text-white'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            По коду
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              setTab('qr');
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-[12.5px] font-medium transition-colors ${
              tab === 'qr' ? 'bg-[#0A84FF] text-white' : 'text-white/60 hover:text-white'
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            QR / Фото
          </button>
        </div>

        {tab === 'code' ? (
          <form onSubmit={handleSubmitCode} className="space-y-3">
            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-white/60">
                Адрес Mac (IP:порт)
              </label>
              <input
                type="text"
                value={hostPort}
                onChange={(e) => setHostPort(e.target.value)}
                placeholder="192.168.1.42:47821"
                autoCapitalize="none"
                autoCorrect="off"
                className="macos-input w-full rounded-[10px] px-3 py-2.5 text-[14px] tabular"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11.5px] font-medium text-white/60">
                6-значный код с экрана Mac
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={pairCode}
                onChange={(e) => handleCodeInput(e.target.value)}
                placeholder="482-915"
                className="macos-input w-full rounded-[10px] px-3 py-2.5 text-center text-[22px] font-semibold tracking-[0.18em] tabular text-white"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handlePasteClipboard()}
                className="macos-btn-secondary inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[10px] px-3 py-2.5 text-[12px] font-medium"
              >
                <ClipboardPaste className="h-4 w-4 text-[#64D2FF]" />
                Вставить
              </button>
              <button
                type="submit"
                disabled={busy || !hostPort.trim() || pairCode.replace(/\D/g, '').length !== 6}
                className="macos-btn-primary inline-flex flex-1 items-center justify-center gap-2 rounded-[10px] py-2.5 text-[13px] font-semibold disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Привязать
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-xl bg-black">
              <video ref={videoRef} playsInline muted className="h-56 w-full object-cover" />
              <canvas ref={canvasRef} className="hidden" />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-44 w-44 rounded-2xl border-2 border-[#0A84FF]/85 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
              </div>
              {busy && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-white">
                  <Loader2 className="h-6 w-6 animate-spin" />
                </div>
              )}
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleImagePick}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="macos-btn-secondary inline-flex w-full items-center justify-center gap-2 rounded-[10px] px-3 py-2.5 text-[12.5px] font-medium"
            >
              <ImagePlus className="h-4 w-4 text-[#64D2FF]" />
              Выбрать фото / скриншот QR
            </button>
          </div>
        )}

        {error && (
          <p className="mt-3 rounded-xl border border-[#FF453A]/30 bg-[#FF453A]/10 px-3 py-2 text-[12px] text-[#FF8C84]">
            {error}
          </p>
        )}
      </div>
    </div>
  );
};
