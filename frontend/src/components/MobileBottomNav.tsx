import React from 'react';
import {
  CalendarDays,
  CreditCard,
  History,
  LayoutDashboard,
  Settings,
} from 'lucide-react';
import type { NavTab } from '../types';

interface MobileBottomNavProps {
  activeTab: NavTab;
  overdueCount?: number;
  onSelectTab: (tab: NavTab) => void;
}

const ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Обзор', icon: LayoutDashboard },
  { id: 'subscriptions', label: 'Подписки', icon: CreditCard },
  { id: 'calendar', label: 'Календарь', icon: CalendarDays },
  { id: 'history', label: 'История', icon: History },
  { id: 'settings', label: 'Настройки', icon: Settings },
];

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  overdueCount = 0,
  onSelectTab,
}) => {
  return (
    <nav
      aria-label="Мобильная навигация"
      className="fixed bottom-0 left-0 right-0 z-40 border-t border-white/[0.08] bg-[#0B0D12]/90 backdrop-blur-2xl lg:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="mx-auto grid max-w-lg grid-cols-5 px-1 py-1.5">
        {ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              className={`relative flex flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[10.5px] font-medium transition-colors ${
                isActive ? 'text-[#0A84FF]' : 'text-white/50 hover:text-white/80'
              }`}
            >
              <span className="relative">
                <Icon className="h-[19px] w-[19px]" />
                {id === 'subscriptions' && overdueCount > 0 && (
                  <span className="absolute -right-1.5 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[#FF453A] px-1 text-[9px] font-bold text-white">
                    {overdueCount > 9 ? '9+' : overdueCount}
                  </span>
                )}
              </span>
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
