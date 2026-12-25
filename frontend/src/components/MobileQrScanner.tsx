import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ImagePlus, Loader2, X } from 'lucide-react';
import type { SyncQrPayload } from '../types';

interface MobileQrScannerProps {
  open: boolean;
  onClose: () => void;
  onScanned: (payload: SyncQrPayload) => Promise<void> | void;
}

function parseQrPayload(raw: string): SyncQrPayload {
  const parsed = JSON.parse(raw) as Partial<SyncQrPayload>;
  if (!parsed || !parsed.host || !parsed.port || !parsed.token || !parsed.key) {
    throw new Error('QR-код не похож на код синхронизации SubPulse.');
  }
  return parsed as SyncQrPayload;
}

export const MobileQrScanner: React.FC<MobileQrScannerProps> = ({
  open,
  onClose,
  onScanned,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState('');
  const [manualText, setManualText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;

    const startCamera = async () => {
      setError('');
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setError('Камера недоступна в этом WebView. Выберите скриншот QR или вставьте JSON.');
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();

        const scanFrame = async () => {
          if (cancelled || !videoRef.current || !canvasRef.current) return;
          const v = videoRef.current;
          if (v.readyState === v.HAVE_ENOUGH_DATA) {
            const canvas = canvasRef.current;
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height);
              if (code?.data) {
                try {
                  const payload = parseQrPayload(code.data);
                  cancelled = true;
                  stream?.getTracks().forEach((t) => t.stop());
                  setBusy(true);
                  await onScanned(payload);
                  onClose();
                  return;
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Некорректный QR');
                }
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
        setError('Нет доступа к камере. Выберите фото QR-кода или вставьте JSON вручную.');
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onClose, onScanned, open]);

  if (!open) return null;

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas недоступен');
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(data.data, data.width, data.height);
      if (!code?.data) throw new Error('QR-код на изображении не распознан.');
      await onScanned(parseQrPayload(code.data));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось прочитать изображение.');
    } finally {
      setBusy(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await onScanned(parseQrPayload(manualText.trim()));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Некорректный JSON payload.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Сканер QR-кода SubPulse"
    >
      <div className="fixed inset-0 bg-black/80 backdrop-blur-md" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-[#151822] p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[15px] font-semibold text-white">
            <Camera className="h-4 w-4 text-[#64D2FF]" />
            Сканировать QR с Mac
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-white/60 hover:bg-white/10 hover:text-white"
            aria-label="Закрыть сканер"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative overflow-hidden rounded-xl bg-black">
          <video ref={videoRef} playsInline muted className="h-56 w-full object-cover" />
          <canvas ref={canvasRef} className="hidden" />
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-40 w-40 rounded-2xl border-2 border-[#0A84FF]/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
          </div>
          {busy && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-white">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          )}
        </div>

        {error && (
          <p className="mt-3 rounded-xl border border-[#FF453A]/30 bg-[#FF453A]/10 px-3 py-2 text-[12px] text-[#FF8C84]">
            {error}
          </p>
        )}

        <div className="mt-3 flex items-center justify-between gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleImagePick}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="macos-btn-secondary inline-flex w-full items-center justify-center gap-2 rounded-[10px] px-3 py-2 text-[12.5px] font-medium"
          >
            <ImagePlus className="h-4 w-4 text-[#64D2FF]" />
            Выбрать фото QR-кода
          </button>
        </div>

        <form onSubmit={handleManualSubmit} className="mt-3 space-y-2 border-t border-white/[0.07] pt-3">
          <textarea
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
            rows={2}
            placeholder='Или вставьте JSON из QR: {"host": "...", "port": ..., "token": "...", "key": "..."}'
            className="macos-input w-full rounded-[9px] px-3 py-2 text-[11.5px]"
          />
          <button
            type="submit"
            disabled={busy || !manualText.trim()}
            className="macos-btn-primary w-full rounded-[10px] py-2 text-[12.5px] font-medium disabled:opacity-50"
          >
            Синхронизировать по JSON
          </button>
        </form>
      </div>
    </div>
  );
};
