import type {
  AppSettings,
  CsvImportResult,
  CurrencyCreatePayload,
  CurrencyItem,
  CurrencyListResponse,
  CurrencyRateLookupResponse,
  CurrencyUpdatePayload,
  DashboardLayoutResponse,
  DashboardSummary,
  DashboardWidgetConfig,
  DemoResetResponse,
  HealthResponse,
  MarkPaidResponse,
  PaymentHistoryListResponse,
  RatesRefreshResponse,
  Subscription,
  SubscriptionFilters,
  SubscriptionPayload,
  SubscriptionTemplate,
  SubscriptionsListResponse,
  SyncImportFileResponse,
  SyncSessionStartResponse,
  SyncStatusResponse,
  TemplateListResponse,
  TemplatePayload,
} from '../types';

interface PyWebViewBridge {
  api?: {
    save_csv?: (
      filename: string,
      content: string
    ) => Promise<{ saved: boolean; canceled?: boolean; path?: string; error?: string }>;
    save_file?: (
      filename: string,
      content: string,
      fileTypeLabel?: string
    ) => Promise<{ saved: boolean; canceled?: boolean; path?: string; error?: string }>;
  };
}

declare global {
  interface Window {
    pywebview?: PyWebViewBridge;
  }
}

export class ApiError extends Error {
  status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function extractErrorMessage(response: Response): Promise<string> {
  const contentType = response.headers.get('content-type') || '';
  try {
    if (contentType.includes('application/json')) {
      const data = await response.json();
      if (typeof data?.detail === 'string') return data.detail;
      if (Array.isArray(data?.detail)) {
        const messages = data.detail
          .map((item: { msg?: string; loc?: Array<string | number> }) => {
            const loc = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : '';
            return loc ? `${loc}: ${item.msg || 'неверное значение'}` : item.msg || '';
          })
          .filter(Boolean);
        if (messages.length > 0) return messages.join('; ');
      }
      if (typeof data?.message === 'string') return data.message;
      if (typeof data?.error === 'string') return data.error;
    } else {
      const text = await response.text();
      if (text.trim()) return text.slice(0, 220);
    }
  } catch {
    // Fallback to HTTP status message below
  }

  if (response.status >= 500) {
    return `Ошибка сервера (${response.status}). Попробуйте ещё раз.`;
  }
  if (response.status === 404) {
    return 'Запрашиваемая запись не найдена.';
  }
  return `Ошибка запроса (${response.status}).`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const isFormData = init?.body instanceof FormData;
  if (!isFormData && init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      cache: 'no-store',
      ...init,
      headers,
    });
  } catch {
    throw new ApiError(
      'Не удалось подключиться к локальному серверу SubPulse. Попробуйте перезапустить приложение.',
      0
    );
  }

  if (!response.ok) {
    const message = await extractErrorMessage(response);
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

async function downloadFile(path: string, fallbackFilename: string): Promise<boolean> {
  let response: Response;
  try {
    response = await fetch(path);
  } catch {
    throw new ApiError(
      'Не удалось скачать файл: сервер API недоступен.',
      0
    );
  }

  if (!response.ok) {
    const message = await extractErrorMessage(response);
    throw new ApiError(message, response.status);
  }

  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
  const filename = match?.[1] ? decodeURIComponent(match[1]) : fallbackFilename;

  // Native macOS Save dialog when running inside SubPulse.app (pywebview)
  const bridge = window.pywebview?.api;
  if (bridge && typeof bridge.save_csv === 'function') {
    const text = await response.text();
    const res = await bridge.save_csv(filename, text);
    if (res?.canceled) return false;
    if (!res?.saved) {
      throw new ApiError(res?.error || 'Не удалось сохранить файл на диск.');
    }
    return true;
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  return true;
}

export const api = {
  getHealth(): Promise<HealthResponse> {
    return request<HealthResponse>('/api/health');
  },

  getDashboardSummary(): Promise<DashboardSummary> {
    return request<DashboardSummary>('/api/dashboard/summary');
  },

  getSubscriptions(filters: Partial<SubscriptionFilters> = {}): Promise<SubscriptionsListResponse> {
    const params = new URLSearchParams();
    if (filters.search?.trim()) params.set('search', filters.search.trim());
    params.set('status', filters.status ?? 'all');
    if (filters.category) params.set('category', filters.category);
    if (filters.currency) params.set('currency', filters.currency);
    params.set('sort_by', filters.sort_by ?? 'next_billing_date');
    params.set('sort_dir', filters.sort_dir ?? 'asc');

    const query = params.toString();
    return request<SubscriptionsListResponse>(`/api/subscriptions${query ? `?${query}` : ''}`);
  },

  getSubscription(id: number): Promise<Subscription> {
    return request<Subscription>(`/api/subscriptions/${id}`);
  },

  createSubscription(payload: SubscriptionPayload): Promise<Subscription> {
    return request<Subscription>('/api/subscriptions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateSubscription(id: number, payload: Partial<SubscriptionPayload>): Promise<Subscription> {
    return request<Subscription>(`/api/subscriptions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteSubscription(id: number): Promise<{ deleted: boolean; id: number }> {
    return request<{ deleted: boolean; id: number }>(`/api/subscriptions/${id}`, {
      method: 'DELETE',
    });
  },

  toggleSubscriptionStatus(id: number): Promise<Subscription> {
    return request<Subscription>(`/api/subscriptions/${id}/toggle-status`, {
      method: 'POST',
    });
  },

  markSubscriptionPaid(id: number): Promise<MarkPaidResponse> {
    return request<MarkPaidResponse>(`/api/subscriptions/${id}/mark-paid`, {
      method: 'POST',
    });
  },

  getPayments(month?: string): Promise<PaymentHistoryListResponse> {
    const query = month ? `?month=${encodeURIComponent(month)}` : '';
    return request<PaymentHistoryListResponse>(`/api/payments${query}`);
  },

  deletePayment(id: number): Promise<{ deleted: boolean; id: number }> {
    return request<{ deleted: boolean; id: number }>(`/api/payments/${id}`, {
      method: 'DELETE',
    });
  },

  exportCsv(): Promise<boolean> {
    return downloadFile('/api/subscriptions/export/csv', 'subpulse-subscriptions.csv');
  },

  downloadTemplateCsv(): Promise<boolean> {
    return downloadFile('/api/subscriptions/export/template', 'subpulse-template.csv');
  },

  importCsv(file: File): Promise<CsvImportResult> {
    const formData = new FormData();
    formData.append('file', file);
    return request<CsvImportResult>('/api/subscriptions/import/csv', {
      method: 'POST',
      body: formData,
    });
  },

  getSettings(): Promise<AppSettings> {
    return request<AppSettings>('/api/settings');
  },

  updateSettings(payload: Partial<AppSettings>): Promise<AppSettings> {
    return request<AppSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  resetDemo(): Promise<DemoResetResponse> {
    return request<DemoResetResponse>('/api/demo/reset', {
      method: 'POST',
    });
  },

  // Currencies & Exchange Rates
  getCurrencies(): Promise<CurrencyListResponse> {
    return request<CurrencyListResponse>('/api/currencies');
  },

  createCurrency(payload: CurrencyCreatePayload): Promise<CurrencyItem> {
    return request<CurrencyItem>('/api/currencies', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCurrency(code: string, payload: CurrencyUpdatePayload): Promise<CurrencyItem> {
    return request<CurrencyItem>(`/api/currencies/${encodeURIComponent(code)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteCurrency(
    code: string,
    rebindTemplates = false
  ): Promise<{ deleted: boolean; code: string; rebound_templates?: number; rebound_to?: string | null }> {
    const query = rebindTemplates ? '?rebind_templates=true' : '';
    return request<{ deleted: boolean; code: string; rebound_templates?: number; rebound_to?: string | null }>(
      `/api/currencies/${encodeURIComponent(code)}${query}`,
      {
        method: 'DELETE',
      }
    );
  },

  refreshRates(overrideManual = false): Promise<RatesRefreshResponse> {
    return request<RatesRefreshResponse>('/api/currencies/refresh-rates', {
      method: 'POST',
      body: JSON.stringify({ override_manual: overrideManual }),
    });
  },

  lookupCurrencyRate(code: string): Promise<CurrencyRateLookupResponse> {
    return request<CurrencyRateLookupResponse>(
      `/api/currencies/lookup/${encodeURIComponent(code.trim().toUpperCase())}`
    );
  },

  // Quick Templates
  async getTemplates(): Promise<SubscriptionTemplate[]> {
    const res = await request<TemplateListResponse | SubscriptionTemplate[]>('/api/templates');
    return Array.isArray(res) ? res : res.items ?? [];
  },

  createTemplate(payload: TemplatePayload): Promise<SubscriptionTemplate> {
    return request<SubscriptionTemplate>('/api/templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateTemplate(id: number, payload: Partial<TemplatePayload>): Promise<SubscriptionTemplate> {
    return request<SubscriptionTemplate>(`/api/templates/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteTemplate(id: number): Promise<{ deleted: boolean; id: number }> {
    return request<{ deleted: boolean; id: number }>(`/api/templates/${id}`, {
      method: 'DELETE',
    });
  },

  // Dashboard Layout
  getDashboardLayout(): Promise<DashboardLayoutResponse> {
    return request<DashboardLayoutResponse>('/api/dashboard/layout');
  },

  saveDashboardLayout(widgets: DashboardWidgetConfig[]): Promise<DashboardLayoutResponse> {
    return request<DashboardLayoutResponse>('/api/dashboard/layout', {
      method: 'PUT',
      body: JSON.stringify({ widgets }),
    });
  },

  resetDashboardLayout(): Promise<DashboardLayoutResponse> {
    return request<DashboardLayoutResponse>('/api/dashboard/layout/reset', {
      method: 'POST',
    });
  },

  // Sync (Wi-Fi QR & .subpulse-sync file snapshots)
  getSyncStatus(): Promise<SyncStatusResponse> {
    return request<SyncStatusResponse>('/api/sync/status');
  },

  startSyncSession(ttlSeconds = 300): Promise<SyncSessionStartResponse> {
    return request<SyncSessionStartResponse>('/api/sync/pair/start', {
      method: 'POST',
      body: JSON.stringify({ ttl_seconds: ttlSeconds, start_listener: true, mode: 'pair' }),
    });
  },

  updateSyncSettings(autoSyncEnabled: boolean): Promise<SyncStatusResponse> {
    return request<SyncStatusResponse>('/api/sync/settings', {
      method: 'PATCH',
      body: JSON.stringify({ auto_sync_enabled: autoSyncEnabled }),
    });
  },

  unpairDevice(deviceId: string): Promise<{ deleted: boolean; device_id: string }> {
    return request<{ deleted: boolean; device_id: string }>(
      `/api/sync/paired-devices/${encodeURIComponent(deviceId)}`,
      { method: 'DELETE' }
    );
  },

  stopSyncSession(): Promise<{ active: boolean }> {
    return request<{ active: boolean }>('/api/sync/session/stop', {
      method: 'POST',
    });
  },

  async exportSyncFile(passphrase = ''): Promise<boolean> {
    const data = await request<Record<string, unknown>>('/api/sync/export-file', {
      method: 'POST',
      body: JSON.stringify({ passphrase }),
    });
    const text = JSON.stringify(data, null, 2);
    const filename = 'subpulse-backup.subpulse-sync';

    const bridge = window.pywebview?.api;
    if (bridge && typeof bridge.save_file === 'function') {
      const res = await bridge.save_file(filename, text, 'SubPulse Sync (*.subpulse-sync)');
      if (res?.canceled) return false;
      if (!res?.saved) {
        throw new ApiError(res?.error || 'Не удалось сохранить снимок на диск.');
      }
      return true;
    }

    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return true;
  },

  importSyncFile(
    snapshot: Record<string, unknown>,
    passphrase = ''
  ): Promise<SyncImportFileResponse> {
    return request<SyncImportFileResponse>('/api/sync/import-file', {
      method: 'POST',
      body: JSON.stringify({ snapshot, passphrase }),
    });
  },
};
