import React, { useEffect, useRef, useState } from 'react';
import { Download, Plus, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { exportSubscriptionsCsv, parseWorkspaceBackupJson } from '@/lib/storage';
import type { AccentTheme, AppearanceMode, WallosWorkspace } from '@/lib/types';

interface SettingsModalProps {
  readonly open: boolean;
  readonly workspace: WallosWorkspace;
  readonly onClose: () => void;
  readonly onUpdateWorkspace: (updater: (prev: WallosWorkspace) => WallosWorkspace) => void;
  readonly onResetStarter: () => void;
}

const ACCENT_OPTIONS: readonly { readonly id: AccentTheme; readonly label: string; readonly hex: string }[] = [
  { id: 'coral', label: 'Coral', hex: '#F45A40' },
  { id: 'blue', label: 'Blue', hex: '#2563EB' },
  { id: 'green', label: 'Olive', hex: '#6B8E23' },
  { id: 'purple', label: 'Violet', hex: '#6D4AFF' },
  { id: 'yellow', label: 'Amber', hex: '#D98A00' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  workspace,
  onClose,
  onUpdateWorkspace,
  onResetStarter,
}) => {
  const [newMember, setNewMember] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(workspace, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wallos-backup.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const csv = exportSubscriptionsCsv(workspace);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wallos-subscriptions.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseWorkspaceBackupJson(text);
    if (!parsed) {
      setImportNotice('Invalid Wallos JSON backup file.');
      return;
    }
    onUpdateWorkspace(() => parsed);
    setImportNotice(`Imported ${parsed.subscriptions.length} subscriptions.`);
    e.target.value = '';
  };

  const addMember = () => {
    const name = newMember.trim();
    if (!name) return;
    const colors = ['#2563EB', '#F45A40', '#10B981', '#8B5CF6', '#F59E0B', '#EC4899'];
    onUpdateWorkspace((prev) => ({
      ...prev,
      members: [
        ...prev.members,
        {
          id: `mem-${Date.now().toString(36)}`,
          name,
          color: colors[prev.members.length % colors.length],
        },
      ],
    }));
    setNewMember('');
  };

  const addCategory = () => {
    const name = newCategory.trim();
    if (!name) return;
    const colors = ['#EF4444', '#3B82F6', '#10B981', '#8B5CF6', '#F97316', '#EC4899'];
    onUpdateWorkspace((prev) => ({
      ...prev,
      categories: [
        ...prev.categories,
        {
          id: `cat-${Date.now().toString(36)}`,
          name,
          color: colors[prev.categories.length % colors.length],
        },
      ],
    }));
    setNewCategory('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallos-settings-title"
      data-testid="wallos-settings-modal"
    >
      <div className="wallos-card max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl p-6">
        <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: 'var(--border-card)' }}>
          <h2 id="wallos-settings-title" className="text-lg font-extrabold">
            Wallos Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
            style={{ color: 'var(--text-muted)' }}
            aria-label="Close settings"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-6">
          {/* Theme & Appearance */}
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              Theme & Display
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 text-xs font-semibold">Accent Color</div>
                <div className="flex flex-wrap gap-2">
                  {ACCENT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateWorkspace((prev) => ({ ...prev, accentTheme: opt.id }))}
                      className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold"
                      style={{
                        borderColor:
                          workspace.accentTheme === opt.id ? opt.hex : 'var(--border-card)',
                        backgroundColor:
                          workspace.accentTheme === opt.id ? `${opt.hex}1A` : 'var(--bg-subtle)',
                      }}
                    >
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: opt.hex }} />
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-xs font-semibold">Appearance</div>
                <div className="flex gap-1.5">
                  {(['system', 'light', 'dark'] as const).map((mode: AppearanceMode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onUpdateWorkspace((prev) => ({ ...prev, appearance: mode }))}
                      className="rounded-lg border px-3 py-1.5 text-xs font-semibold capitalize"
                      style={
                        workspace.appearance === mode
                          ? {
                              borderColor: 'var(--main-color)',
                              color: 'var(--main-color)',
                              backgroundColor: 'rgba(var(--main-color-rgb), 0.1)',
                            }
                          : { borderColor: 'var(--border-card)', backgroundColor: 'var(--bg-subtle)' }
                      }
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold" htmlFor="wallos-budget-input">
                  Monthly Budget ({workspace.mainCurrency})
                </label>
                <input
                  id="wallos-budget-input"
                  data-testid="wallos-budget-input"
                  type="number"
                  min="0"
                  step="10"
                  value={workspace.monthlyBudget}
                  onChange={(e) =>
                    onUpdateWorkspace((prev) => ({
                      ...prev,
                      monthlyBudget: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="wallos-input tabular-nums w-full rounded-xl px-3 py-2 text-sm"
                />
              </div>

              <div className="flex flex-col justify-center gap-2 pt-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={workspace.showOriginalPrice}
                    onChange={(e) =>
                      onUpdateWorkspace((prev) => ({ ...prev, showOriginalPrice: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[var(--main-color)]"
                  />
                  <span>Show original currency beside converted price</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={workspace.disabledToBottom}
                    onChange={(e) =>
                      onUpdateWorkspace((prev) => ({ ...prev, disabledToBottom: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[var(--main-color)]"
                  />
                  <span>Move paused/inactive subscriptions to bottom</span>
                </label>
              </div>
            </div>
          </section>

          {/* Household Members & Categories */}
          <section className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Household Members
              </h3>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newMember}
                  onChange={(e) => setNewMember(e.target.value)}
                  placeholder="Add member..."
                  className="wallos-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={addMember}
                  className="wallos-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>
              <ul className="space-y-1">
                {workspace.members.map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: m.color }} />
                      {m.name}
                    </span>
                    {workspace.members.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateWorkspace((prev) => ({
                            ...prev,
                            members: prev.members.filter((x) => x.id !== m.id),
                          }))
                        }
                        className="p-1 hover:text-red-500"
                        style={{ color: 'var(--text-muted)' }}
                        aria-label={`Remove ${m.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Categories
              </h3>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="Add category..."
                  className="wallos-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={addCategory}
                  className="wallos-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>
              <ul className="max-h-36 space-y-1 overflow-y-auto">
                {workspace.categories.map((c) => (
                  <li
                    key={c.id}
                    className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                      {c.name}
                    </span>
                    {workspace.categories.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateWorkspace((prev) => ({
                            ...prev,
                            categories: prev.categories.filter((x) => x.id !== c.id),
                          }))
                        }
                        className="p-1 hover:text-red-500"
                        style={{ color: 'var(--text-muted)' }}
                        aria-label={`Remove ${c.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {/* Local Backup & Data Controls */}
          <section
            className="space-y-3 border-t pt-4"
            style={{ borderColor: 'var(--border-card)' }}
          >
            <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
              Local Data & Backups
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportJson}
                className="wallos-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="wallos-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="wallos-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
              >
                <Upload className="h-3.5 w-3.5" />
                Import JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => {
                  onResetStarter();
                  setImportNotice('Restored starter portfolio.');
                }}
                className="wallos-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Starter Data
              </button>
            </div>
            {importNotice && (
              <p className="text-xs font-semibold wallos-accent-text">{importNotice}</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
