import type { SyncMergeStats } from '../../types';
import type {
  SyncBundle,
  SyncCurrencyRecord,
  SyncPaymentRecord,
  SyncSettingsPayload,
  SyncSubscriptionRecord,
  SyncTemplateRecord,
} from '../types';
import { newUuid, round2, round6, utcNowIsoMs } from './logic';

/**
 * Pure TypeScript port of backend/app/sync.py merge_bundle().
 * Guarantees identical deterministic LWW + tombstone + payment dedup behavior on Mac and Android.
 */
export interface MergeStoreState {
  deviceId: string;
  deviceName: string;
  settings: SyncSettingsPayload;
  currencies: SyncCurrencyRecord[];
  templates: SyncTemplateRecord[];
  subscriptions: SyncSubscriptionRecord[];
  paymentHistory: SyncPaymentRecord[];
}

export function parseIsoMs(value: string | null | undefined): number {
  if (!value) return 0;
  const cleaned = value.trim();
  if (!cleaned) return 0;
  const normalized = cleaned.endsWith('Z') ? cleaned : cleaned;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function compareLww(
  aUpd: string | null | undefined,
  aDel: string | null | undefined,
  aBy: string | null | undefined,
  bUpd: string | null | undefined,
  bDel: string | null | undefined,
  bBy: string | null | undefined
): number {
  const aUpdMs = parseIsoMs(aUpd);
  const aDelMs = parseIsoMs(aDel);
  const aIsDel = aDel && aDelMs >= aUpdMs ? 1 : 0;
  const aEff = Math.max(aUpdMs, aDelMs);

  const bUpdMs = parseIsoMs(bUpd);
  const bDelMs = parseIsoMs(bDel);
  const bIsDel = bDel && bDelMs >= bUpdMs ? 1 : 0;
  const bEff = Math.max(bUpdMs, bDelMs);

  if (aEff !== bEff) return aEff - bEff;
  if (aIsDel !== bIsDel) return aIsDel - bIsDel;
  const aActor = aBy || '';
  const bActor = bBy || '';
  if (aActor === bActor) return 0;
  return aActor > bActor ? 1 : -1;
}

function computeRateFactor(
  incomingCurrencies: SyncCurrencyRecord[],
  incomingBase: string,
  targetBase: string,
  localCurrencies: SyncCurrencyRecord[]
): number {
  if (incomingBase === targetBase) return 1.0;
  const incTarget = incomingCurrencies.find(
    (c) => c.code.toUpperCase() === targetBase && c.rate_to_base > 0
  );
  if (incTarget) return 1.0 / incTarget.rate_to_base;
  const locInc = localCurrencies.find(
    (c) => c.code.toUpperCase() === incomingBase && !c.deleted_at && c.rate_to_base > 0
  );
  if (locInc) return locInc.rate_to_base;
  return 1.0;
}

export function mergeSyncBundle(
  local: MergeStoreState,
  incoming: SyncBundle
): { next: MergeStoreState; stats: SyncMergeStats; peerId: string; peerName: string } {
  const now = utcNowIsoMs();
  const peerId = incoming.device_id || 'unknown-peer';
  const peerName = incoming.device_name || 'Mac';

  const stats: SyncMergeStats = {
    settings_updated: 0,
    currencies_applied: 0,
    currencies_skipped: 0,
    templates_applied: 0,
    templates_skipped: 0,
    subscriptions_applied: 0,
    subscriptions_skipped: 0,
    payments_applied: 0,
    payments_skipped: 0,
    payments_deduplicated: 0,
    conflicts_resolved: 0,
  };

  const nextSettings: SyncSettingsPayload = { ...local.settings };
  const localBase = nextSettings.base_currency.toUpperCase();
  let winningBase = localBase;
  const nextCurrencies = local.currencies.map((c) => ({ ...c }));
  const incomingCurrencies = (incoming.currencies || []).map((c) => ({
    ...c,
    code: c.code.toUpperCase(),
  }));
  const incomingBase = (
    incoming.settings?.rates_base_currency ||
    incoming.settings?.base_currency ||
    localBase
  ).toUpperCase();

  // 1. Settings (3 independent LWW groups)
  if (incoming.settings) {
    const inc = incoming.settings;
    if (
      compareLww(
        inc.budget_updated_at,
        null,
        inc.budget_updated_by || peerId,
        nextSettings.budget_updated_at,
        null,
        nextSettings.budget_updated_by
      ) > 0 &&
      inc.base_currency
    ) {
      const newBase = inc.base_currency.toUpperCase();
      if (newBase !== localBase) {
        winningBase = newBase;
        const localNewBase = nextCurrencies.find((c) => c.code === newBase && !c.deleted_at);
        const incLocalBase = incomingCurrencies.find(
          (c) => c.code === localBase && c.rate_to_base > 0
        );
        const factor = localNewBase
          ? 1 / localNewBase.rate_to_base
          : incLocalBase
            ? incLocalBase.rate_to_base
            : 1;
        for (const cur of nextCurrencies) {
          cur.rate_to_base =
            cur.code === newBase ? 1.0 : Math.max(0.000001, round6(cur.rate_to_base * factor));
        }
      }
      nextSettings.base_currency = newBase;
      nextSettings.rates_base_currency = newBase;
      nextSettings.monthly_budget = round2(inc.monthly_budget);
      nextSettings.budget_updated_at = inc.budget_updated_at || now;
      nextSettings.budget_updated_by = inc.budget_updated_by || peerId;
      stats.settings_updated += 1;
    }

    if (
      compareLww(
        inc.rates_meta_updated_at,
        null,
        inc.rates_meta_updated_by || peerId,
        nextSettings.rates_meta_updated_at,
        null,
        nextSettings.rates_meta_updated_by
      ) > 0
    ) {
      nextSettings.rates_last_updated_at = inc.rates_last_updated_at || '';
      nextSettings.rates_last_source = inc.rates_last_source || 'manual';
      nextSettings.rates_meta_updated_at = inc.rates_meta_updated_at || now;
      nextSettings.rates_meta_updated_by = inc.rates_meta_updated_by || peerId;
      stats.settings_updated += 1;
    }

    if (
      compareLww(
        inc.layout_updated_at,
        null,
        inc.layout_updated_by || peerId,
        nextSettings.layout_updated_at,
        null,
        nextSettings.layout_updated_by
      ) > 0
    ) {
      nextSettings.dashboard_layout_json = inc.dashboard_layout_json || '';
      nextSettings.layout_updated_at = inc.layout_updated_at || now;
      nextSettings.layout_updated_by = inc.layout_updated_by || peerId;
      stats.settings_updated += 1;
    }
  }

  // 2. Currencies
  const rateFactor = computeRateFactor(incomingCurrencies, incomingBase, winningBase, nextCurrencies);
  const curByCode = new Map(nextCurrencies.map((c) => [c.code, c]));
  for (const inc of incomingCurrencies) {
    const code = inc.code.toUpperCase();
    const effRate =
      code === winningBase ? 1.0 : Math.max(0.000001, round6(inc.rate_to_base * rateFactor));
    const incDel = code === winningBase ? null : inc.deleted_at || null;
    const existing = curByCode.get(code);
    if (!existing) {
      curByCode.set(code, {
        ...inc,
        code,
        rate_to_base: effRate,
        updated_at: inc.updated_at || now,
        updated_by: inc.updated_by || peerId,
        deleted_at: incDel,
      });
      stats.currencies_applied += 1;
    } else if (
      compareLww(
        inc.updated_at,
        incDel,
        inc.updated_by || peerId,
        existing.updated_at,
        existing.deleted_at,
        existing.updated_by
      ) > 0
    ) {
      if (existing.updated_at !== inc.updated_at && existing.updated_by !== (inc.updated_by || peerId)) {
        stats.conflicts_resolved += 1;
      }
      curByCode.set(code, {
        ...existing,
        ...inc,
        code,
        rate_to_base: effRate,
        updated_at: inc.updated_at || now,
        updated_by: inc.updated_by || peerId,
        deleted_at: incDel,
      });
      stats.currencies_applied += 1;
    } else {
      stats.currencies_skipped += 1;
    }
  }
  const winBaseCur = curByCode.get(winningBase);
  if (winBaseCur) {
    winBaseCur.rate_to_base = 1.0;
    winBaseCur.deleted_at = null;
  }

  // 3. Templates
  const tplByUuid = new Map(local.templates.map((t) => [t.uuid, { ...t }]));
  for (const inc of incoming.templates || []) {
    if (!inc.uuid) continue;
    const existing = tplByUuid.get(inc.uuid);
    if (!existing) {
      tplByUuid.set(inc.uuid, {
        ...inc,
        currency: inc.currency.toUpperCase(),
        updated_at: inc.updated_at || now,
        updated_by: inc.updated_by || peerId,
        deleted_at: inc.deleted_at || null,
      });
      stats.templates_applied += 1;
    } else if (
      compareLww(
        inc.updated_at,
        inc.deleted_at,
        inc.updated_by || peerId,
        existing.updated_at,
        existing.deleted_at,
        existing.updated_by
      ) > 0
    ) {
      if (existing.updated_at !== inc.updated_at && existing.updated_by !== (inc.updated_by || peerId)) {
        stats.conflicts_resolved += 1;
      }
      tplByUuid.set(inc.uuid, {
        ...inc,
        currency: inc.currency.toUpperCase(),
        updated_at: inc.updated_at || now,
        updated_by: inc.updated_by || peerId,
        deleted_at: inc.deleted_at || null,
      });
      stats.templates_applied += 1;
    } else {
      stats.templates_skipped += 1;
    }
  }

  // 4. Subscriptions
  const subByUuid = new Map(local.subscriptions.map((s) => [s.uuid, { ...s }]));
  for (const inc of incoming.subscriptions || []) {
    if (!inc.uuid) continue;
    const existing = subByUuid.get(inc.uuid);
    if (!existing) {
      subByUuid.set(inc.uuid, {
        ...inc,
        currency: inc.currency.toUpperCase(),
        updated_at: inc.updated_at || now,
        updated_by: inc.updated_by || peerId,
        deleted_at: inc.deleted_at || null,
      });
      stats.subscriptions_applied += 1;
    } else if (
      compareLww(
        inc.updated_at,
        inc.deleted_at,
        inc.updated_by || peerId,
        existing.updated_at,
        existing.deleted_at,
        existing.updated_by
      ) > 0
    ) {
      if (existing.updated_at !== inc.updated_at && existing.updated_by !== (inc.updated_by || peerId)) {
        stats.conflicts_resolved += 1;
      }
      subByUuid.set(inc.uuid, {
        ...inc,
        currency: inc.currency.toUpperCase(),
        updated_at: inc.updated_at || now,
        updated_by: inc.updated_by || peerId,
        deleted_at: inc.deleted_at || null,
      });
      stats.subscriptions_applied += 1;
    } else {
      stats.subscriptions_skipped += 1;
    }
  }

  // 5. Payment History (union + dedup by (subscription_uuid, billing_date), manual > auto)
  const payments = local.paymentHistory.map((p) => ({ ...p }));
  for (const inc of incoming.payment_history || []) {
    const pUuid = inc.uuid || newUuid();
    const sUuid = inc.subscription_uuid || null;
    const matchIdx = payments.findIndex(
      (p) => (sUuid && p.subscription_uuid === sUuid && p.billing_date === inc.billing_date) || p.uuid === pUuid
    );
    if (matchIdx === -1) {
      payments.push({
        ...inc,
        uuid: pUuid,
        subscription_uuid: sUuid,
        currency: inc.currency.toUpperCase(),
        base_currency: (inc.base_currency || winningBase).toUpperCase(),
        updated_at: inc.updated_at || inc.created_at || now,
        updated_by: inc.updated_by || peerId,
        deleted_at: inc.deleted_at || null,
      });
      stats.payments_applied += 1;
    } else {
      const existing = payments[matchIdx];
      const locDelMs = parseIsoMs(existing.deleted_at);
      const locUpdMs = parseIsoMs(existing.updated_at);
      const incDelMs = parseIsoMs(inc.deleted_at);
      const incUpdMs = parseIsoMs(inc.updated_at || inc.created_at);
      const locIsDel = Boolean(existing.deleted_at) && locDelMs >= locUpdMs;
      const incIsDel = Boolean(inc.deleted_at) && incDelMs >= incUpdMs;

      let shouldApply = false;
      if (locIsDel !== incIsDel) {
        shouldApply = incIsDel ? incDelMs > locUpdMs : incUpdMs > locDelMs;
      } else if (!locIsDel && !incIsDel) {
        if (inc.source === 'manual' && existing.source === 'auto') {
          shouldApply = true;
          stats.conflicts_resolved += 1;
        } else if (inc.source === 'auto' && existing.source === 'manual') {
          shouldApply = false;
        } else {
          if (existing.uuid !== pUuid) stats.payments_deduplicated += 1;
          shouldApply =
            compareLww(
              inc.updated_at || inc.created_at,
              inc.deleted_at,
              inc.updated_by || peerId,
              existing.updated_at,
              existing.deleted_at,
              existing.updated_by
            ) > 0;
        }
      } else {
        shouldApply =
          compareLww(
            inc.updated_at || inc.created_at,
            inc.deleted_at,
            inc.updated_by || peerId,
            existing.updated_at,
            existing.deleted_at,
            existing.updated_by
          ) > 0;
      }

      if (shouldApply) {
        payments[matchIdx] = {
          ...existing,
          ...inc,
          uuid: existing.uuid,
          subscription_uuid: sUuid ?? existing.subscription_uuid,
          currency: inc.currency.toUpperCase(),
          base_currency: (inc.base_currency || winningBase).toUpperCase(),
          updated_at: inc.updated_at || inc.created_at || now,
          updated_by: inc.updated_by || peerId,
          deleted_at: inc.deleted_at || null,
        };
        stats.payments_applied += 1;
      } else {
        if (existing.uuid !== pUuid) stats.payments_deduplicated += 1;
        stats.payments_skipped += 1;
      }
    }
  }

  return {
    next: {
      deviceId: local.deviceId,
      deviceName: local.deviceName,
      settings: nextSettings,
      currencies: Array.from(curByCode.values()),
      templates: Array.from(tplByUuid.values()),
      subscriptions: Array.from(subByUuid.values()),
      paymentHistory: payments,
    },
    stats,
    peerId,
    peerName,
  };
}
