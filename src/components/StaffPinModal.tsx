import React, { useEffect, useState } from 'react';
import { X, Shield, KeyRound, Lock, UserCheck, AlertTriangle, RefreshCw } from 'lucide-react';
import { supabase, useLiveQuery, db } from '../db';
import { ActiveStaffShift, useApp } from '../contexts/AppContext';
import { useToast } from './Toast';

interface StaffPinStatusRow {
  staff_id: string;
  has_pin: boolean;
  is_locked: boolean;
  locked_until: string | null;
}

interface StaffPinModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function StaffPinModal({ isOpen, onClose }: StaffPinModalProps) {
  const { user, activeShift, setActiveShift, setActiveTab } = useApp();
  const { showToast } = useToast();
  const staffList = useLiveQuery(() => db.staff.toArray(), [], 'staff') || [];
  const activeStaff = staffList.filter(s => s.status === 'active');

  const [pinStatusMap, setPinStatusMap] = useState<Map<string, StaffPinStatusRow>>(new Map());
  const [selectedStaffId, setSelectedStaffId] = useState<string>('');
  const [mode, setMode] = useState<'staff' | 'owner'>('staff');
  const [pinInput, setPinInput] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen || !supabase) return;
    setPinInput('');
    setOwnerPassword('');
    setErrorMsg('');
    setMode(activeShift ? 'owner' : 'staff');

    const loadStatuses = async () => {
      try {
        const { data } = await supabase!.rpc('list_staff_pin_status');
        const map = new Map<string, StaffPinStatusRow>();
        if (Array.isArray(data)) {
          data.forEach((row: StaffPinStatusRow) => map.set(row.staff_id, row));
        }
        setPinStatusMap(map);
      } catch (_) {}
    };
    void loadStatuses();
  }, [isOpen, activeShift]);

  if (!isOpen) return null;

  const pinEnabledStaff = activeStaff.filter(s => pinStatusMap.get(s.id)?.has_pin);

  const handleVerifyStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !selectedStaffId) return;
    if (!/^\d{4}$/.test(pinInput)) {
      setErrorMsg('Enter exactly 4 digits.');
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const { data, error } = await supabase.rpc('verify_staff_pin', {
        p_staff_id: selectedStaffId,
        p_pin: pinInput,
      });
      if (error) throw error;
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Incorrect PIN.');
        setPinInput('');
        return;
      }

      const verified: ActiveStaffShift = {
        staffId: data.staff.id,
        name: data.staff.name,
        role: data.staff.role,
      };
      setActiveShift(verified);
      if (verified.role === 'waiter') setActiveTab('tables');
      showToast(`Switched to ${verified.name} (${verified.role})`, 'success');
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleUnlockOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !user?.email || !ownerPassword) return;

    setLoading(true);
    setErrorMsg('');
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: ownerPassword,
      });
      if (error) {
        setErrorMsg('Invalid owner password.');
        setOwnerPassword('');
        return;
      }
      setActiveShift(null);
      showToast('Owner full access restored.', 'success');
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1000] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => !loading && onClose()}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-[#0f172a] border border-gray-200 dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-r from-indigo-600 to-purple-600 p-5 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Shield size={20} />
            <div>
              <h3 className="text-sm font-black uppercase tracking-wider">Shift & Role Switcher</h3>
              <p className="text-[11px] text-indigo-100">
                Active: {activeShift ? `${activeShift.name} (${activeShift.role})` : 'Owner (Full Access)'}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-xl hover:bg-white/20" title="Close">
            <X size={18} />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4">
          {activeShift && (
            <div className="grid grid-cols-2 gap-2 bg-gray-100 dark:bg-slate-900 p-1 rounded-2xl">
              <button
                type="button"
                onClick={() => { setMode('staff'); setErrorMsg(''); }}
                className={`py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                  mode === 'staff' ? 'bg-white dark:bg-slate-800 text-indigo-600 shadow-sm' : 'text-gray-500'
                }`}
              >
                Staff PIN
              </button>
              <button
                type="button"
                onClick={() => { setMode('owner'); setErrorMsg(''); }}
                className={`py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all ${
                  mode === 'owner' ? 'bg-white dark:bg-slate-800 text-indigo-600 shadow-sm' : 'text-gray-500'
                }`}
              >
                Owner Unlock
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 text-xs font-bold flex items-center gap-2">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {mode === 'owner' && activeShift ? (
            <form onSubmit={handleUnlockOwner} className="flex flex-col gap-3">
              <p className="text-xs font-semibold text-gray-600 dark:text-slate-400">
                Enter your Owner account password (<strong>{user?.email}</strong>) to unlock full admin permissions.
              </p>
              <input
                type="password"
                required
                value={ownerPassword}
                onChange={(e) => setOwnerPassword(e.target.value)}
                placeholder="Owner password"
                className="w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-sm font-bold text-gray-900 dark:text-white focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {loading ? <RefreshCw size={14} className="animate-spin" /> : <Lock size={14} />}
                Unlock Owner Access
              </button>
            </form>
          ) : pinEnabledStaff.length === 0 ? (
            <div className="text-center py-6 text-gray-500 dark:text-slate-400 flex flex-col items-center gap-2">
              <KeyRound size={28} className="text-gray-300 dark:text-slate-700" />
              <p className="text-xs font-black uppercase tracking-wider">No Staff PINs Configured</p>
              <p className="text-[11px] font-semibold">
                Go to <strong>Staff → Staff Directory</strong> and click <strong>Set PIN</strong> on any active staff member.
              </p>
            </div>
          ) : (
            <form onSubmit={handleVerifyStaff} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 dark:text-slate-400">Select Staff Member</label>
                <div className="grid grid-cols-1 gap-2 max-h-40 overflow-y-auto">
                  {pinEnabledStaff.map(s => {
                    const locked = pinStatusMap.get(s.id)?.is_locked;
                    return (
                      <button
                        type="button"
                        key={s.id}
                        disabled={Boolean(locked)}
                        onClick={() => { setSelectedStaffId(s.id); setErrorMsg(''); }}
                        className={`p-3 rounded-xl border text-left flex items-center justify-between transition-all ${
                          selectedStaffId === s.id
                            ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40'
                            : 'border-gray-200 dark:border-slate-800 hover:border-indigo-300'
                        } disabled:opacity-50`}
                      >
                        <div>
                          <div className="text-xs font-black text-gray-900 dark:text-white">{s.name}</div>
                          <div className="text-[10px] font-bold uppercase text-indigo-600 dark:text-indigo-400">{s.role}</div>
                        </div>
                        {locked ? (
                          <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-red-100 text-red-700">Locked</span>
                        ) : (
                          <UserCheck size={14} className={selectedStaffId === s.id ? 'text-indigo-600' : 'text-gray-300'} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 dark:text-slate-400">4-Digit PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  pattern="\d{4}"
                  required
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="••••"
                  className="w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-center tracking-[0.8em] text-xl font-black text-gray-900 dark:text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <button
                type="submit"
                disabled={loading || !selectedStaffId || pinInput.length !== 4}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {loading ? <RefreshCw size={14} className="animate-spin" /> : <KeyRound size={14} />}
                Switch Shift
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
