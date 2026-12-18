import React from 'react';
import {
  BarChart3,
  CalendarDays,
  CreditCard,
  Moon,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react';
import { WallosLogo } from './WallosLogo';
import type { AppTab, AppearanceMode, CurrencyConfig } from '@/lib/types';

interface HeaderProps {
  readonly activeTab: AppTab;
  readonly onTabChange: (tab: AppTab) => void;
  readonly mainCurrency: string;
  readonly currencies: readonly CurrencyConfig[];
  readonly onMainCurrencyChange: (code: string) => void;
  readonly resolvedDark: boolean;
  readonly appearance: AppearanceMode;
  readonly onToggleAppearance: () => void;
  readonly onOpenAuditor: () => void;
  readonly onOpenSettings: () => void;
  readonly activeCount: number;
}

const NAV_ITEMS: readonly {
  readonly id: AppTab;
  readonly label: string;
  readonly testId: string;
  readonly icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'subscriptions',
    label: 'Subscriptions',
    testId: 'wallos-tab-subscriptions',
    icon: CreditCard,
  },
  {
    id: 'calendar',
    label: 'Calendar',
    testId: 'wallos-tab-calendar',
    icon: CalendarDays,
  },
  {
    id: 'analytics',
    label: 'Analytics',
    testId: 'wallos-tab-analytics',
    icon: BarChart3,
  },
];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onTabChange,
  mainCurrency,
  currencies,
  onMainCurrencyChange,
  resolvedDark,
  onToggleAppearance,
  onOpenAuditor,
  onOpenSettings,
  activeCount,
}) => {
  return (
    <header
      className="sticky top-0 z-30 border-b backdrop-blur-md"
      style={{
        backgroundColor: 'var(--bg-header)',
        borderColor: 'var(--border-card)',
      }}
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={() => onTabChange('subscriptions')}
            className="wallos-focus-ring flex items-center rounded-lg p-0.5 text-left"
            aria-label="Wallos Home"
          >
            <WallosLogo className="h-7 w-auto" />
          </button>

          <nav
            className="flex items-center gap-1 rounded-xl border p-1"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-card)',
            }}
            aria-label="Main navigation"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const selected = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={item.testId}
                  onClick={() => onTabChange(item.id)}
                  aria-current={selected ? 'page' : undefined}
                  className="wallos-focus-ring inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition-all"
                  style={
                    selected
                      ? {
                          backgroundColor: 'var(--bg-card)',
                          color: 'var(--main-color)',
                          boxShadow: '0 1px 2px rgba(15, 23, 42, 0.08)',
                        }
                      : {
                          color: 'var(--text-muted)',
                        }
                  }
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                  {item.id === 'subscriptions' && (
                    <span
                      className="tabular-nums rounded-full px-1.5 py-0.2 text-[11px] font-bold"
                      style={{
                        backgroundColor: selected
                          ? 'rgba(var(--main-color-rgb), 0.14)'
                          : 'transparent',
                        color: selected ? 'var(--main-color)' : 'var(--text-muted)',
                      }}
                    >
                      {activeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="wallos-main-currency">
            Main currency
          </label>
          <select
            id="wallos-main-currency"
            data-testid="wallos-main-currency-select"
            value={mainCurrency}
            onChange={(e) => onMainCurrencyChange(e.target.value)}
            className="wallos-input rounded-lg px-2.5 py-1.5 text-xs font-semibold"
            title="Display main currency"
          >
            {currencies.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} ({c.symbol})
              </option>
            ))}
          </select>

          <button
            type="button"
            data-testid="wallos-ai-auditor-btn"
            onClick={onOpenAuditor}
            className="wallos-btn-secondary wallos-focus-ring inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
            title="Open AI Subscription Auditor & Quick-Add"
          >
            <Sparkles className="h-3.5 w-3.5 wallos-accent-text" />
            <span>AI Auditor</span>
          </button>

          <button
            type="button"
            data-testid="wallos-theme-toggle-btn"
            onClick={onToggleAppearance}
            className="wallos-btn-secondary wallos-focus-ring inline-flex h-8 w-8 items-center justify-center rounded-lg"
            title={resolvedDark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={resolvedDark ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {resolvedDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            data-testid="wallos-settings-btn"
            onClick={onOpenSettings}
            className="wallos-btn-secondary wallos-focus-ring inline-flex h-8 w-8 items-center justify-center rounded-lg"
            title="Settings, budget, categories & backups"
            aria-label="Open Settings"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
