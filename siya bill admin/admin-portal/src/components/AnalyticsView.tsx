import { useMemo, useState } from 'react';
import {
  AlertCircle, RefreshCw, Sparkles, TrendingUp, Award, BarChart3
} from 'lucide-react';
import { AdminBill, Outlet } from './types';

interface AnalyticsViewProps {
  allBills: AdminBill[];
  outlets: Outlet[];
  analyticsLoading: boolean;
  analyticsErrorMsg: string;
  analyticsPeriod: string;
  setAnalyticsPeriod: (v: string) => void;
}

function computeNiceScale(rawMax: number, tickCount = 4): { max: number; ticks: number[] } {
  const safeMax = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 100;
  const roughStep = safeMax / Math.max(1, tickCount);
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / magnitude;
  const factor = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = factor * magnitude;
  const max = Math.ceil(safeMax / step) * step;
  const ticks: number[] = [];
  for (let i = 0; i <= Math.round(max / step); i++) {
    ticks.push(Math.round(i * step * 100) / 100);
  }
  return { max, ticks };
}

function fmtShortInr(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 10_000_000) return `₹${(val / 10_000_000).toFixed(1).replace(/\.0$/, '')}Cr`;
  if (abs >= 100_000) return `₹${(val / 100_000).toFixed(1).replace(/\.0$/, '')}L`;
  if (abs >= 1_000) return `₹${(val / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return `₹${Math.round(val)}`;
}

function toDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDayLabel(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

export function AnalyticsView({
  allBills,
  outlets,
  analyticsLoading,
  analyticsErrorMsg,
  analyticsPeriod,
  setAnalyticsPeriod,
}: AnalyticsViewProps) {
  const [hoveredDayKey, setHoveredDayKey] = useState<string | null>(null);

  const computed = useMemo(() => {
    const now = Date.now();
    const todayKey = toDayKey(now);

    const activeBills = allBills.filter(bill => {
      if (bill.data?.status === 'cancelled') return false;
      const ts = Number(bill.timestamp);
      if (!Number.isFinite(ts) || ts <= 0) return false;
      if (analyticsPeriod === 'today') return toDayKey(ts) === todayKey;
      if (analyticsPeriod === '7days') return ts >= now - 7 * 24 * 60 * 60 * 1000;
      if (analyticsPeriod === '30days') return ts >= now - 30 * 24 * 60 * 60 * 1000;
      return true;
    });

    const cancelledCount = allBills.filter(b => b.data?.status === 'cancelled').length;
    const totalSales = activeBills.reduce((sum, b) => sum + (parseFloat(String(b.total)) || 0), 0);
    const totalTx = activeBills.length;
    const averageTicket = totalTx > 0 ? totalSales / totalTx : 0;

    // Outlet sales leaderboard
    const outletMap = new Map<string, { name: string; sales: number; count: number }>();
    for (const bill of activeBills) {
      const appId = bill.app_user_id || 'unknown';
      const existing = outletMap.get(appId);
      const amt = parseFloat(String(bill.total)) || 0;
      if (existing) {
        existing.sales += amt;
        existing.count += 1;
      } else {
        const out = outlets.find(o => o.app_user_id === appId);
        outletMap.set(appId, {
          name: out ? out.restaurantName : `Outlet (${appId.substring(0, 6).toUpperCase()})`,
          sales: amt,
          count: 1,
        });
      }
    }

    const leaderboards = Array.from(outletMap.entries())
      .map(([appId, val]) => ({ appId, ...val }))
      .sort((a, b) => b.sales - a.sales);

    // Accurate full-dataset chronological trend (NO .slice(0, 100) bug!)
    const dayMap = new Map<string, { sales: number; orders: number }>();
    for (const bill of activeBills) {
      const key = toDayKey(Number(bill.timestamp));
      const amt = parseFloat(String(bill.total)) || 0;
      const prev = dayMap.get(key) || { sales: 0, orders: 0 };
      dayMap.set(key, { sales: prev.sales + amt, orders: prev.orders + 1 });
    }

    // Build contiguous last 7 or 14/30 days when scoped, or sorted active days for All Time (capped to last 30 days on axis)
    let trendDays: Array<{ key: string; label: string; sales: number; orders: number }> = [];
    if (analyticsPeriod === '7days') {
      for (let i = 6; i >= 0; i--) {
        const key = toDayKey(now - i * 24 * 60 * 60 * 1000);
        const val = dayMap.get(key) || { sales: 0, orders: 0 };
        trendDays.push({ key, label: formatDayLabel(key), ...val });
      }
    } else if (analyticsPeriod === '30days') {
      for (let i = 29; i >= 0; i--) {
        const key = toDayKey(now - i * 24 * 60 * 60 * 1000);
        const val = dayMap.get(key) || { sales: 0, orders: 0 };
        trendDays.push({ key, label: formatDayLabel(key), ...val });
      }
    } else {
      trendDays = Array.from(dayMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-30)
        .map(([key, val]) => ({ key, label: formatDayLabel(key), ...val }));
    }

    return { totalSales, totalTx, averageTicket, cancelledCount, leaderboards, trendDays };
  }, [allBills, outlets, analyticsPeriod]);

  const maxSale = Math.max(...computed.trendDays.map(d => d.sales), 0);
  const scale = computeNiceScale(maxSale, 4);
  const activePoint = hoveredDayKey
    ? computed.trendDays.find(d => d.key === hoveredDayKey) || null
    : null;

  const svgW = 540;
  const svgH = 240;
  const padL = 54;
  const padR = 14;
  const padT = 18;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const n = computed.trendDays.length;
  const slotW = n > 0 ? plotW / n : plotW;
  const barW = Math.min(34, Math.max(5, slotW * 0.62));

  return (
    <div className="flex flex-col gap-6 animate-in fade-in duration-200 slide-in-from-bottom-3">

      {/* Controls and filters */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-slate-900/40 border border-slate-800 rounded-3xl p-5 shrink-0">
        <div>
          <h3 className="font-extrabold text-sm text-white uppercase tracking-tight">Ecosystem Financial Dashboard</h3>
          <p className="text-[11px] text-slate-400 font-semibold mt-0.5">
            Accurate full-dataset analytics (cancelled bills excluded)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Time Horizon:</span>
          <select
            value={analyticsPeriod}
            onChange={(e) => setAnalyticsPeriod(e.target.value)}
            className="bg-slate-950 border border-slate-700 rounded-xl text-[11px] text-slate-200 font-black p-2.5 focus:outline-none focus:border-indigo-500 cursor-pointer"
          >
            <option value="all">All Time</option>
            <option value="30days">Last 30 Days</option>
            <option value="7days">Last 7 Days</option>
            <option value="today">Today</option>
          </select>
        </div>
      </div>

      {analyticsLoading && allBills.length === 0 ? (
        <div className="flex items-center justify-center py-16 text-slate-400 font-bold text-xs">
          <RefreshCw size={18} className="animate-spin mr-2" />
          Compiling ecosystem reports and aggregations...
        </div>
      ) : analyticsErrorMsg ? (
        <div className="p-4 bg-red-950/30 border border-red-900/50 text-red-400 rounded-2xl text-xs font-bold flex items-center gap-2">
          <AlertCircle size={16} />
          {analyticsErrorMsg}
        </div>
      ) : (
        <div className="flex flex-col gap-6 animate-in fade-in duration-300">

          {/* Aggregates row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-slate-900/40 border border-slate-800 rounded-3xl p-6 flex flex-col gap-1 relative overflow-hidden">
              <div className="absolute top-0 right-0 transform translate-x-8 -translate-y-8 w-24 h-24 bg-emerald-500/5 rounded-full blur-xl"></div>
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Ecosystem Revenue (Sales)</span>
              <h3 className="text-3xl font-black text-white mt-1">₹{computed.totalSales.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</h3>
              <span className="text-[10px] text-emerald-400 font-bold mt-1 flex items-center gap-1">
                <TrendingUp size={11} /> Active bills only
              </span>
            </div>

            <div className="bg-slate-900/40 border border-slate-800 rounded-3xl p-6 flex flex-col gap-1 relative overflow-hidden">
              <div className="absolute top-0 right-0 transform translate-x-8 -translate-y-8 w-24 h-24 bg-indigo-500/5 rounded-full blur-xl"></div>
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Total Bill Checkouts</span>
              <h3 className="text-3xl font-black text-indigo-400 mt-1">{computed.totalTx.toLocaleString('en-IN')} Tx</h3>
              <span className="text-[10px] text-slate-400 font-bold mt-1">
                {computed.cancelledCount > 0 ? `${computed.cancelledCount} cancelled excluded` : 'Zero cancelled bills'}
              </span>
            </div>

            <div className="bg-slate-900/40 border border-slate-800 rounded-3xl p-6 flex flex-col gap-1 relative overflow-hidden">
              <div className="absolute top-0 right-0 transform translate-x-8 -translate-y-8 w-24 h-24 bg-pink-500/5 rounded-full blur-xl"></div>
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Average Bill Value</span>
              <h3 className="text-3xl font-black text-pink-400 mt-1">₹{computed.averageTicket.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</h3>
              <span className="text-[10px] text-pink-400 font-bold mt-1 flex items-center gap-1">
                <Sparkles size={11} /> Ecosystem average
              </span>
            </div>
          </div>

          {/* Double Columns: Leaderboard & Accurate SVG Graph */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

            {/* Left: Outlet sales Leaderboard */}
            <div className="bg-slate-900/40 border border-slate-800 rounded-3xl p-6 flex flex-col gap-4">
              <h3 className="font-extrabold text-sm text-white uppercase tracking-tight flex items-center gap-2 border-b border-slate-800 pb-3">
                <Award className="text-indigo-400" size={16} />
                Outlet Sales Leaderboard
              </h3>

              <div className="overflow-y-auto max-h-[350px] pr-1 flex flex-col gap-2.5 scrollbar-thin">
                {computed.leaderboards.length === 0 ? (
                  <div className="text-center py-12 text-slate-400 font-bold text-xs">
                    No active sales found for this time period.
                  </div>
                ) : (
                  computed.leaderboards.map((row, idx) => {
                    const sharePct = computed.totalSales > 0 ? (row.sales / computed.totalSales) * 100 : 0;
                    const rankGrad =
                      idx === 0 ? 'from-yellow-400 to-amber-500 text-slate-950 font-black' :
                      idx === 1 ? 'from-slate-300 to-slate-400 text-slate-950 font-black' :
                      idx === 2 ? 'from-amber-600 to-orange-700 text-white font-black' :
                      'bg-slate-800 text-slate-300 border border-slate-700';

                    return (
                      <div
                        key={row.appId}
                        className="bg-slate-950/60 hover:bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex flex-col gap-2 transition-all"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] bg-gradient-to-br shrink-0 ${rankGrad}`}>
                              {idx + 1}
                            </div>
                            <div className="min-w-0">
                              <span className="font-black text-slate-100 block text-xs truncate max-w-[180px]">
                                {row.name}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono">
                                {row.count} bills · Avg ₹{(row.sales / Math.max(1, row.count)).toFixed(0)}
                              </span>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <span className="font-mono text-xs font-black text-emerald-400 block">
                              ₹{row.sales.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                            </span>
                            <span className="text-[10px] font-bold text-indigo-300">
                              {sharePct.toFixed(1)}% share
                            </span>
                          </div>
                        </div>

                        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all duration-500"
                            style={{ width: `${sharePct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right: Accurate SVG billing trend chart */}
            <div className="bg-slate-900/40 border border-slate-800 rounded-3xl p-6 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <h3 className="font-extrabold text-sm text-white uppercase tracking-tight flex items-center gap-2">
                  <TrendingUp className="text-indigo-400" size={16} />
                  Billing Volume Trend
                </h3>
                {activePoint ? (
                  <span className="text-[11px] font-bold text-indigo-200 bg-slate-950 border border-slate-700 px-2.5 py-1 rounded-lg font-mono">
                    {activePoint.label}: ₹{activePoint.sales.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ({activePoint.orders} tx)
                  </span>
                ) : (
                  <span className="text-[10px] font-bold text-slate-400">Hover any bar</span>
                )}
              </div>

              {computed.trendDays.length === 0 ? (
                <div className="flex flex-col items-center justify-center flex-1 py-12 text-slate-400 font-bold text-xs gap-2">
                  <BarChart3 size={24} className="text-slate-600" />
                  No billing trend data for this period.
                </div>
              ) : (
                <div className="flex flex-col justify-between flex-1 gap-3">
                  <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-auto" role="img" aria-label="Ecosystem Billing Volume Trend">
                    <defs>
                      <linearGradient id="adminBarGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#ec4899" />
                        <stop offset="100%" stopColor="#6366f1" />
                      </linearGradient>
                    </defs>

                    {scale.ticks.map(tick => {
                      const y = padT + plotH - (tick / scale.max) * plotH;
                      return (
                        <g key={tick}>
                          <line
                            x1={padL}
                            y1={y}
                            x2={svgW - padR}
                            y2={y}
                            stroke="#334155"
                            strokeDasharray={tick === 0 ? undefined : '4 4'}
                            opacity={tick === 0 ? 0.8 : 0.45}
                          />
                          <text
                            x={padL - 8}
                            y={y + 3.5}
                            textAnchor="end"
                            className="text-[10px] font-bold fill-slate-400"
                          >
                            {fmtShortInr(tick)}
                          </text>
                        </g>
                      );
                    })}

                    {computed.trendDays.map((d, idx) => {
                      const cx = padL + idx * slotW + slotW / 2;
                      const barH = d.sales > 0 ? Math.max(2, (d.sales / scale.max) * plotH) : 0;
                      const y = padT + plotH - barH;
                      const isHovered = hoveredDayKey === d.key;
                      const showLabel = n <= 8 || idx % Math.ceil(n / 6) === 0 || idx === n - 1;
                      return (
                        <g
                          key={d.key}
                          className="cursor-pointer"
                          onMouseEnter={() => setHoveredDayKey(d.key)}
                          onMouseLeave={() => setHoveredDayKey(null)}
                        >
                          <rect x={padL + idx * slotW} y={padT} width={slotW} height={plotH + padB} fill="transparent" />
                          {barH > 0 && (
                            <rect
                              x={cx - barW / 2}
                              y={y}
                              width={barW}
                              height={barH}
                              rx={Math.min(5, barW / 3)}
                              fill={isHovered ? '#f472b6' : 'url(#adminBarGrad)'}
                              className="transition-colors duration-150"
                            />
                          )}
                          {n <= 10 && d.sales > 0 && (
                            <text
                              x={cx}
                              y={Math.max(padT + 10, y - 5)}
                              textAnchor="middle"
                              className={`text-[9px] font-black ${isHovered ? 'fill-pink-300' : 'fill-slate-300'}`}
                            >
                              {fmtShortInr(d.sales)}
                            </text>
                          )}
                          {showLabel && (
                            <text
                              x={cx}
                              y={svgH - 12}
                              textAnchor="middle"
                              className={`text-[9.5px] font-bold ${isHovered ? 'fill-white' : 'fill-slate-400'}`}
                            >
                              {d.label}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                  <span className="text-[10px] text-center text-slate-400 font-bold block pt-2 border-t border-slate-800">
                    X-Axis: Date · Y-Axis: Revenue (₹) · {computed.trendDays.length} day(s) shown
                  </span>
                </div>
              )}
            </div>

          </div>
        </div>
      )}
    </div>
  );
}
