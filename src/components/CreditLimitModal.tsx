import { useState } from 'react';
import { SlidersHorizontal, X, IndianRupee, AlertTriangle, Minus, Plus, Check } from 'lucide-react';
import { updateCustomerCreditLimit } from '../db';
import { useToast } from './Toast';

interface CreditLimitModalProps {
  customerId?: string;
  customerName: string;
  customerPhone: string;
  currentBalance: number;
  currentLimit: number;
  onClose: () => void;
  onSaved?: (newLimit: number) => void;
}

const STEP_DELTAS = [-5000, -1000, -500, 500, 1000, 5000];
const PRESET_LIMITS = [0, 2000, 5000, 10000, 25000, 50000];

/**
 * Reusable modal to manually increase or decrease a customer's credit limit.
 */
export default function CreditLimitModal({
  customerId,
  customerName,
  customerPhone,
  currentBalance,
  currentLimit,
  onClose,
  onSaved,
}: CreditLimitModalProps) {
  const { showToast } = useToast();
  const [limitInput, setLimitInput] = useState<string>(String(currentLimit));
  const [isSaving, setIsSaving] = useState(false);

  const parsedLimit = limitInput.trim() === '' ? NaN : Number(limitInput);
  const isValid = Number.isFinite(parsedLimit) && parsedLimit >= 0;
  const availableCredit = isValid ? Math.max(0, parsedLimit - currentBalance) : 0;
  const isBelowBalance = isValid && parsedLimit < currentBalance;

  const adjustLimit = (delta: number) => {
    const base = Number.isFinite(parsedLimit) && parsedLimit >= 0 ? parsedLimit : currentLimit;
    const next = Math.max(0, Math.round(base + delta));
    setLimitInput(String(next));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) {
      showToast('Please enter a valid credit limit (0 or more).', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const updated = await updateCustomerCreditLimit({
        customerId,
        name: customerName,
        phone: customerPhone,
        creditLimit: parsedLimit,
      });
      showToast(`Credit limit updated to ₹${updated.creditLimit.toLocaleString('en-IN')}!`);
      onSaved?.(updated.creditLimit);
      onClose();
    } catch (err: any) {
      console.error('[CreditLimitModal] Failed to update credit limit:', err);
      showToast(err?.message || 'Failed to update credit limit.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 backdrop-blur-md z-[110] flex items-center justify-center p-4 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="glass-modal bg-white dark:bg-slate-900/95 rounded-3xl p-6 shadow-2xl w-full max-w-md border border-gray-100 dark:border-slate-800 flex flex-col gap-4 animate-in scale-in duration-200"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-orange-500/10 text-orange-600 dark:text-orange-400 flex items-center justify-center shrink-0">
              <SlidersHorizontal size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="font-black text-lg text-gray-800 dark:text-slate-100 leading-tight">
                Edit Credit Limit
              </h3>
              <p className="text-xs font-bold text-gray-400 dark:text-slate-500 truncate mt-0.5">
                {customerName} • {customerPhone}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-slate-300 rounded-xl hover:bg-gray-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Current Summary */}
        <div className="grid grid-cols-2 gap-3 p-3.5 bg-gray-50/80 dark:bg-slate-800/50 rounded-2xl border border-gray-100 dark:border-slate-800">
          <div>
            <span className="text-[10px] font-black uppercase text-gray-400 dark:text-slate-500 block">
              Current Balance
            </span>
            <div className={`text-base font-black mt-0.5 ${currentBalance > 0 ? 'text-red-500 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
              ₹{currentBalance.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
            </div>
          </div>
          <div>
            <span className="text-[10px] font-black uppercase text-gray-400 dark:text-slate-500 block">
              Current Limit
            </span>
            <div className="text-base font-black text-gray-800 dark:text-slate-100 mt-0.5">
              ₹{currentLimit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {/* Limit Input */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-black text-gray-500 dark:text-slate-400 uppercase tracking-wide">
              New Credit Limit (₹)
            </label>
            <div className="relative">
              <IndianRupee size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-orange-500" />
              <input
                type="number"
                min="0"
                step="any"
                autoFocus
                value={limitInput}
                onChange={e => setLimitInput(e.target.value)}
                placeholder="Enter credit limit"
                className="w-full pl-9 pr-4 py-3 bg-gray-50/60 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-2xl text-base font-black text-gray-800 dark:text-slate-100 focus:outline-none focus:border-orange-500"
                required
              />
            </div>
          </div>

          {/* Quick Decrease / Increase Stepper Buttons */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-black uppercase text-gray-400 dark:text-slate-500 tracking-wide">
              Quick Decrease / Increase
            </span>
            <div className="grid grid-cols-3 gap-2">
              {STEP_DELTAS.map(delta => {
                const isDecrease = delta < 0;
                return (
                  <button
                    key={delta}
                    type="button"
                    onClick={() => adjustLimit(delta)}
                    className={`py-2 px-2.5 rounded-xl text-xs font-black border transition-all cursor-pointer active:scale-95 flex items-center justify-center gap-1 ${
                      isDecrease
                        ? 'bg-rose-50 hover:bg-rose-100 text-rose-600 border-rose-200/80 dark:bg-rose-950/30 dark:hover:bg-rose-950/50 dark:text-rose-400 dark:border-rose-900/50'
                        : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/30 dark:hover:bg-emerald-950/50 dark:text-emerald-400 dark:border-emerald-900/50'
                    }`}
                  >
                    {isDecrease ? <Minus size={12} /> : <Plus size={12} />}
                    ₹{Math.abs(delta).toLocaleString('en-IN')}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Preset Chips */}
          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-black uppercase text-gray-400 dark:text-slate-500 tracking-wide">
              Quick Presets
            </span>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_LIMITS.map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setLimitInput(String(preset))}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                    isValid && parsedLimit === preset
                      ? 'bg-orange-500 text-white border-orange-500 shadow-sm'
                      : 'bg-gray-50 hover:bg-gray-100 text-gray-600 border-gray-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-slate-700'
                  }`}
                >
                  {preset === 0 ? '₹0 (No Credit)' : `₹${preset.toLocaleString('en-IN')}`}
                </button>
              ))}
            </div>
          </div>

          {/* Preview & Warning */}
          {isValid && (
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between text-xs">
              <span className="font-bold text-gray-500 dark:text-slate-400">Available Credit After Save</span>
              <span className={`font-black ${availableCredit > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                ₹{availableCredit.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
              </span>
            </div>
          )}

          {isBelowBalance && (
            <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300 text-xs font-bold flex items-start gap-2">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-500" />
              <span>
                New limit is below current balance (₹{currentBalance.toLocaleString('en-IN')}). New credit bills will be blocked until balance is paid below ₹{parsedLimit.toLocaleString('en-IN')}.
              </span>
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-3 mt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="flex-1 py-3 bg-gray-50 hover:bg-gray-100 border border-gray-200/50 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 rounded-2xl font-bold text-sm text-gray-600 dark:text-slate-300 cursor-pointer active:scale-95 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!isValid || isSaving}
              className="flex-1 py-3 bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 disabled:opacity-50 text-white rounded-2xl font-bold text-sm shadow-md shadow-orange-100 dark:shadow-none cursor-pointer active:scale-95 flex items-center justify-center gap-1.5 disabled:cursor-not-allowed"
            >
              <Check size={16} />
              {isSaving ? 'Saving...' : 'Save Limit'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
