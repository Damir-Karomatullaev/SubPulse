import { api } from '../api/client';
import type { SyncMergeStats, SyncQrPayload } from '../types';
import { isAndroidNative } from './notifications';
import { localSqliteProvider } from './localSqlite/sqliteProvider';

export type SubPulseDataClient = typeof api & {
  exchangeWithMacQr: (qrPayload: SyncQrPayload) => Promise<SyncMergeStats>;
  pairWithCodeAndHost: (
    host: string,
    port: number,
    pairCode: string,
    mdns?: string
  ) => Promise<SyncMergeStats>;
  autoSyncWithPairedMac: () => Promise<{ stats: SyncMergeStats; syncedAt: string }>;
  isAndroidLocal: boolean;
};

const httpAdapter: SubPulseDataClient = {
  ...api,
  isAndroidLocal: false,
  async exchangeWithMacQr(_qrPayload: SyncQrPayload): Promise<SyncMergeStats> {
    throw new Error('Сканирование QR выполняется в Android-приложении SubPulse.');
  },
  async pairWithCodeAndHost(): Promise<SyncMergeStats> {
    throw new Error('Привязка по коду выполняется в Android-приложении SubPulse.');
  },
  async autoSyncWithPairedMac(): Promise<{ stats: SyncMergeStats; syncedAt: string }> {
    throw new Error('Автосинхронизация с Mac выполняется на Android.');
  },
};

const androidAdapter: SubPulseDataClient = {
  ...localSqliteProvider,
  isAndroidLocal: true,
  getHealth: () => localSqliteProvider.getHealth(),
  getDashboardSummary: () => localSqliteProvider.getDashboardSummary(),
  getSubscriptions: (f) => localSqliteProvider.getSubscriptions(f),
  getSubscription: (id) => localSqliteProvider.getSubscription(id),
  createSubscription: (p) => localSqliteProvider.createSubscription(p),
  updateSubscription: (id, p) => localSqliteProvider.updateSubscription(id, p),
  deleteSubscription: (id) => localSqliteProvider.deleteSubscription(id),
  toggleSubscriptionStatus: (id) => localSqliteProvider.toggleSubscriptionStatus(id),
  markSubscriptionPaid: (id) => localSqliteProvider.markSubscriptionPaid(id),
  getPayments: (m) => localSqliteProvider.getPayments(m),
  deletePayment: (id) => localSqliteProvider.deletePayment(id),
  exportCsv: () => localSqliteProvider.exportCsv(),
  downloadTemplateCsv: () => localSqliteProvider.downloadTemplateCsv(),
  importCsv: (f) => localSqliteProvider.importCsv(f),
  getSettings: () => localSqliteProvider.getSettings(),
  updateSettings: (p) => localSqliteProvider.updateSettings(p),
  resetDemo: () => localSqliteProvider.resetDemo(),
  getCurrencies: () => localSqliteProvider.getCurrencies(),
  createCurrency: (p) => localSqliteProvider.createCurrency(p),
  updateCurrency: (c, p) => localSqliteProvider.updateCurrency(c, p),
  deleteCurrency: (c, r) => localSqliteProvider.deleteCurrency(c, r),
  refreshRates: (o) => localSqliteProvider.refreshRates(o),
  lookupCurrencyRate: (c) => localSqliteProvider.lookupCurrencyRate(c),
  getTemplates: () => localSqliteProvider.getTemplates(),
  createTemplate: (p) => localSqliteProvider.createTemplate(p),
  updateTemplate: (id, p) => localSqliteProvider.updateTemplate(id, p),
  deleteTemplate: (id) => localSqliteProvider.deleteTemplate(id),
  getDashboardLayout: () => localSqliteProvider.getDashboardLayout(),
  saveDashboardLayout: (w) => localSqliteProvider.saveDashboardLayout(w),
  resetDashboardLayout: () => localSqliteProvider.resetDashboardLayout(),
  getSyncStatus: () => localSqliteProvider.getSyncStatus(),
  updateSyncSettings: (enabled) => localSqliteProvider.updateSyncSettings(enabled),
  unpairDevice: (deviceId) => localSqliteProvider.unpairDevice(deviceId),
  startSyncSession: (t) => localSqliteProvider.startSyncSession(t),
  stopSyncSession: () => localSqliteProvider.stopSyncSession(),
  exportSyncFile: (p) => localSqliteProvider.exportSyncFile(p),
  importSyncFile: (s, p) => localSqliteProvider.importSyncFile(s, p),
  exchangeWithMacQr: (qr) => localSqliteProvider.exchangeWithMacQr(qr),
  pairWithCodeAndHost: (host, port, code, mdns) =>
    localSqliteProvider.pairWithCodeAndHost(host, port, code, mdns),
  autoSyncWithPairedMac: () => localSqliteProvider.autoSyncWithPairedMac(),
};

export const dataClient: SubPulseDataClient = isAndroidNative() ? androidAdapter : httpAdapter;
