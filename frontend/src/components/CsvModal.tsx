import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { dataClient } from '../data';
import type { CsvImportResult } from '../types';

interface CsvModalProps {
  asModal?: boolean;
  open?: boolean;
  onClose?: () => void;
  onImported: (result: CsvImportResult) => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export const CsvModal: React.FC<CsvModalProps> = ({
  asModal = false,
  open = true,
  onClose,
  onImported,
  onNotify,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [result, setResult] = useState<CsvImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (asModal && !open) return null;

  const handleExport = async () => {
    setExporting(true);
    try {
      const saved = await dataClient.exportCsv();
      if (saved) {
        onNotify('success', 'Экспорт завершён', 'Файл CSV с подписками сохранён.');
      }
    } catch (err) {
      onNotify(
        'error',
        'Ошибка экспорта',
        err instanceof Error ? err.message : 'Не удалось выгрузить CSV.'
      );
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadTemplate = async () => {
    setDownloadingTemplate(true);
    try {
      const saved = await dataClient.downloadTemplateCsv();
      if (saved) {
        onNotify('info', 'Шаблон скачан', 'Заполните строки и загрузите файл обратно.');
      }
    } catch (err) {
      onNotify(
        'error',
        'Ошибка скачивания',
        err instanceof Error ? err.message : 'Не удалось скачать шаблон CSV.'
      );
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const processFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv') {
      setError('Пожалуйста, выберите файл в формате .csv.');
      return;
    }

    setError(null);
    setResult(null);
    setUploading(true);
    try {
      const importResult = await dataClient.importCsv(file);
      setResult(importResult);
      await onImported(importResult);
      if (importResult.imported > 0) {
        onNotify(
          'success',
          'Импорт выполнен',
          `Добавлено: ${importResult.imported}, пропущено: ${importResult.skipped}.`
        );
      } else {
        onNotify(
          'info',
          'Новых записей нет',
          `Пропущено строк: ${importResult.skipped}.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось импортировать файл.';
      setError(msg);
      onNotify('error', 'Ошибка импорта CSV', msg);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  };

  const body = (
    <div className="space-y-5">
      {/* Export cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="glass-panel-interactive rounded-2xl p-5">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0A84FF]/15 text-[#0A84FF] ring-1 ring-inset ring-[#0A84FF]/25">
              <Download className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-[14.5px] font-semibold text-white">Экспорт в CSV</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-white/50">
                Выгрузите все текущие подписки, суммы, даты списаний и статусы в таблицу.
              </p>
              <button
                type="button"
                disabled={exporting}
                onClick={handleExport}
                className="macos-btn-primary mt-4 inline-flex items-center gap-2 rounded-[10px] px-4 py-2 text-[12.5px] font-medium disabled:opacity-60"
              >
                {exporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                Скачать CSV
              </button>
            </div>
          </div>
        </div>

        <div className="glass-panel-interactive rounded-2xl p-5">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#64D2FF]/15 text-[#64D2FF] ring-1 ring-inset ring-[#64D2FF]/25">
              <FileText className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-[14.5px] font-semibold text-white">Шаблон для импорта</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-white/50">
                Пустой CSV-файл с правильными заголовками колонок и примером строки.
              </p>
              <button
                type="button"
                disabled={downloadingTemplate}
                onClick={handleDownloadTemplate}
                className="macos-btn-secondary mt-4 inline-flex items-center gap-2 rounded-[10px] px-4 py-2 text-[12.5px] font-medium disabled:opacity-60"
              >
                {downloadingTemplate ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                )}
                Скачать шаблон
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Import dropzone */}
      <div className="glass-panel rounded-2xl p-5">
        <h3 className="text-[14.5px] font-semibold text-white">Импорт из CSV</h3>
        <p className="mt-1 text-[12px] text-white/50">
          Перетащите файл сюда или выберите на компьютере. Поддерживается UTF-8.
        </p>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-all duration-200 ${
            dragging
              ? 'border-[#0A84FF] bg-[#0A84FF]/10 scale-[1.005]'
              : 'border-white/[0.12] bg-white/[0.02] hover:border-white/[0.24] hover:bg-white/[0.04]'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void processFile(file);
            }}
          />

          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#30D158]/15 text-[#30D158] ring-1 ring-inset ring-[#30D158]/25">
            {uploading ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Upload className="h-5 w-5" />
            )}
          </div>
          <p className="text-[13.5px] font-semibold text-white/95">
            {uploading
              ? 'Импортируем подписки...'
              : 'Перетащите CSV-файл сюда'}
          </p>
          <p className="mt-1 text-[12px] text-white/45">
            или нажмите, чтобы выбрать файл на диске
          </p>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-[#FF453A]/35 bg-[#FF453A]/12 px-4 py-3 text-[12.5px] text-[#FF9B95]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF453A]" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <div className="mt-4 animate-scale-in rounded-2xl border border-white/[0.1] bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-white">
                <CheckCircle2 className="h-[18px] w-[18px] text-[#30D158]" />
                Результат импорта
              </div>
              <span className="tabular rounded-full bg-[#30D158]/15 px-2.5 py-0.5 text-[11.5px] font-semibold text-[#30D158]">
                Импортировано: {result.imported}
              </span>
              <span className="tabular rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11.5px] font-medium text-white/70">
                Пропущено: {result.skipped}
              </span>
            </div>

            {result.errors.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#FF9F0A]/25 bg-[#FF9F0A]/10 p-3">
                <p className="mb-1.5 text-[11.5px] font-semibold text-[#FF9F0A]">
                  Замечания по строкам ({result.errors.length}):
                </p>
                <ul className="max-h-36 space-y-1 overflow-y-auto text-[11.5px] text-white/75">
                  {result.errors.map((errText, idx) => (
                    <li key={idx} className="leading-snug">
                      • {errText}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  if (!asModal) {
    return <div className="animate-fade-in">{body}</div>;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Импорт и экспорт CSV"
    >
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-md animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="animate-scale-in relative z-10 max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-[22px] border border-white/[0.12] bg-[#131620]/95 p-6 shadow-modal backdrop-blur-2xl">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-[17px] font-semibold text-white">Импорт / Экспорт CSV</h2>
            <p className="mt-0.5 text-[12px] text-white/45">
              Резервное копирование и массовое добавление подписок
            </p>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть окно"
              className="rounded-xl p-2 text-white/50 hover:bg-white/[0.09] hover:text-white"
            >
              <X className="h-[18px] w-[18px]" />
            </button>
          )}
        </div>
        {body}
      </div>
    </div>
  );
};
