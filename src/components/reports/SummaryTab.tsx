import { useMemo, useState } from 'react';
import {
  TrendingUp,
  IndianRupee,
  ShoppingBag,
  AlertCircle,
  Wallet,
  Smartphone,
  CreditCard,
  PieChart,
  BarChart3
} from 'lucide-react';
import { ReportStats } from '../../utils/reportHelpers';
import { computeNiceScale, formatCompactInr, formatInrExact } from '../../utils/chartMath';

export const getPaymentIcon = (method: string) => {
  if (method === 'Cash') return <Wallet size={14} />;
  if (method === 'UPI') return <Smartphone size={14} />;
  if (method === 'Unpaid' || method === 'Credit' || method === 'Udhar') return <AlertCircle size={14} />;
  return <CreditCard size={14} />;
};

export const getPaymentColor = (method: string) => {
  if (method === 'Cash') return { bg: 'bg-emerald-500', hex: '#10b981', light: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/50', text: 'text-emerald-600' };
  if (method === 'UPI') return { bg: 'bg-blue-500', hex: '#3b82f6', light: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900/50', text: 'text-blue-600' };
  if (method === 'Unpaid' || method === 'Credit' || method === 'Udhar') return { bg: 'bg-red-500', hex: '#ef4444', light: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/50', text: 'text-red-600' };
  if (method === 'Card') return { bg: 'bg-amber-500', hex: '#f59e0b', light: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/50', text: 'text-amber-600' };
  return { bg: 'bg-purple-500', hex: '#8b5cf6', light: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-900/50', text: 'text-purple-600' };
};

interface SummaryTabProps {
  backendStats: ReportStats;
}

export default function SummaryTab({ backendStats }: SummaryTabProps) {
  const {
    totalSales,
    totalOrders,
    totalTax,
    totalDiscount,
    totalUnpaid,
    paymentStats,
    dailyStats,
    hourlyStats
  } = backendStats;

  const [hoveredPointKey, setHoveredPointKey] = useState<string | null>(null);
  const [hoveredPayment, setHoveredPayment] = useState<string | null>(null);

  const grossSales = totalSales + totalUnpaid + totalDiscount;
  const avgBill = totalOrders > 0 ? (totalSales + totalUnpaid) / totalOrders : 0;

  const paymentEntries = useMemo(
    () => Object.entries(paymentStats)
      .filter(([, amt]) => Number(amt) > 0)
      .sort(([, a], [, b]) => Number(b) - Number(a))
      .map(([method, amount]) => ({ method, amount: Number(amount) })),
    [paymentStats]
  );
  const totalPaymentAmount = paymentEntries.reduce((sum, e) => sum + e.amount, 0);

  // Use daily trend when >1 day exists; otherwise show hourly trend for single-day analysis!
  const trendSeries = useMemo(() => {
    const dailyList = Object.entries(dailyStats)
      .map(([label, s]) => ({
        key: label,
        label: label.replace(/\s+\d{4}$/, ''),
        fullLabel: label,
        sales: Number(s.sales || 0),
        orders: Number(s.orders || 0),
        ts: Number(s.timestamp || 0),
      }))
      .sort((a, b) => a.ts - b.ts);

    if (dailyList.length > 1) {
      return { mode: 'Daily Trend' as const, points: dailyList };
    }

    const hourlyList = Object.entries(hourlyStats)
      .map(([hour, s]) => ({
        key: hour,
        label: hour.split(' - ')[0],
        fullLabel: hour,
        sales: Number(s.sales || 0),
        orders: Number(s.orders || 0),
        ts: parseInt(hour.slice(0, 2), 10) || 0,
      }))
      .sort((a, b) => a.ts - b.ts);

    return { mode: 'Hourly Trend (Today / Single Day)' as const, points: hourlyList };
  }, [dailyStats, hourlyStats]);

  const trendMaxRaw = Math.max(...trendSeries.points.map(p => p.sales), 0);
  const trendScale = computeNiceScale(trendMaxRaw, 4);
  const activeTrendPoint = hoveredPointKey
    ? trendSeries.points.find(p => p.key === hoveredPointKey) || null
    : trendSeries.points.length > 0
      ? [...trendSeries.points].sort((a, b) => b.sales - a.sales)[0]
      : null;

  // Accurate Donut (butt strokeLinecap so slices never visually overlap or inflate!)
  const radius = 38;
  const strokeWidth = 12;
  const circumference = 2 * Math.PI * radius;
  let runningPct = 0;
  const donutSlices = paymentEntries.map(entry => {
    const pct = totalPaymentAmount > 0 ? (entry.amount / totalPaymentAmount) * 100 : 0;
    const dash = (pct / 100) * circumference;
    const offset = circumference - (runningPct / 100) * circumference;
    runningPct += pct;
    return { ...entry, pct, dash, offset, color: getPaymentColor(entry.method).hex };
  });
  const activeSlice = hoveredPayment
    ? donutSlices.find(s => s.method === hoveredPayment) || null
    : null;

  // SVG coordinates for trend chart
  const svgW = 680;
  const svgH = 230;
  const padL = 56;
  const padR = 16;
  const padT = 20;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const n = trendSeries.points.length;
  const slotW = n > 0 ? plotW / n : plotW;
  const barW = Math.min(44, Math.max(8, slotW * 0.56));
  const avgTrend = n > 0 ? trendSeries.points.reduce((s, p) => s + p.sales, 0) / n : 0;
  const avgY = padT + plotH - (avgTrend / trendScale.max) * plotH;

  return (
    <div className="flex flex-col gap-4">
      {/* KPI Cards Row */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="relative bg-gradient-to-br from-purple-600 via-purple-600 to-indigo-700 rounded-2xl p-4 text-white overflow-hidden shadow-lg shadow-purple-200 dark:shadow-none">
          <div className="absolute top-0 right-0 w-24 h-24 bg-white/5 rounded-full -translate-y-8 translate-x-8" />
          <div className="relative z-10">
            <div className="flex items-center gap-2 mb-2">
              <div className="p-1.5 bg-white/15 rounded-lg backdrop-blur-sm"><TrendingUp size={14} /></div>
              <span className="text-purple-200 font-bold text-xs uppercase tracking-wider">Gross Sales</span>
            </div>
            <div className="text-2xl font-black tracking-tight">{formatInrExact(grossSales)}</div>
            <div className="text-purple-200 text-xs font-semibold mt-1">{totalOrders} bills generated</div>
          </div>
        </div>

        <div className="relative bg-gradient-to-br from-emerald-500 to-teal-600 rounded-2xl p-4 text-white overflow-hidden shadow-lg shadow-emerald-200 dark:shadow-none">
          <div className="absolute top-0 right-0 w-24 h-24 bg-white/5 rounded-full -translate-y-8 translate-x-8" />
          <div className="relative z-10">
            <div className="flex items-center gap-2 mb-2">
              <div className="p-1.5 bg-white/15 rounded-lg backdrop-blur-sm"><IndianRupee size={14} /></div>
              <span className="text-emerald-100 font-bold text-xs uppercase tracking-wider">Net Received</span>
            </div>
            <div className="text-2xl font-black tracking-tight">{formatInrExact(totalSales)}</div>
            <div className="text-emerald-100 text-xs font-semibold mt-1">Cash / UPI / Card</div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-gray-100 dark:border-slate-800 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <div className="p-1.5 bg-orange-100 dark:bg-orange-950/40 rounded-lg"><ShoppingBag size={14} className="text-orange-600 dark:text-orange-400" /></div>
            <span className="text-gray-400 font-bold text-xs uppercase tracking-wider">Avg Bill</span>
          </div>
          <div className="text-2xl font-black text-gray-800 dark:text-slate-100 tracking-tight">{formatInrExact(avgBill)}</div>
          <div className="text-gray-400 text-xs font-semibold mt-1">Per order average</div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-gray-100 dark:border-slate-800 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <div className="p-1.5 bg-red-100 dark:bg-red-950/40 rounded-lg"><AlertCircle size={14} className="text-red-600 dark:text-red-400" /></div>
            <span className="text-gray-400 font-bold text-xs uppercase tracking-wider">Customer Credit</span>
          </div>
          <div className={`text-2xl font-black tracking-tight ${(paymentStats['Credit'] || 0) > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-800 dark:text-slate-100'}`}>
            {formatInrExact(paymentStats['Credit'] || 0)}
          </div>
          <div className="text-gray-400 text-xs font-semibold mt-1">Outstanding credit</div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-gray-100 dark:border-slate-800 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <div className="p-1.5 bg-red-100 dark:bg-red-950/40 rounded-lg"><AlertCircle size={14} className="text-red-600 dark:text-red-400" /></div>
            <span className="text-gray-400 font-bold text-xs uppercase tracking-wider">Unpaid Bills</span>
          </div>
          <div className={`text-2xl font-black tracking-tight ${(paymentStats['Unpaid'] || 0) > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-800 dark:text-slate-100'}`}>
            {formatInrExact(paymentStats['Unpaid'] || 0)}
          </div>
          <div className="text-gray-400 text-xs font-semibold mt-1">Outstanding unpaid</div>
        </div>
      </div>

      {/* Main Analytics Row: Sales Trend Chart + Payment Split Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Interactive Sales Trend Chart */}
        <div className="lg:col-span-3 bg-white dark:bg-slate-900 rounded-2xl border border-gray-100 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-gray-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-indigo-100 dark:bg-indigo-900/40 rounded-lg"><BarChart3 size={14} className="text-indigo-600 dark:text-indigo-400" /></div>
              <div>
                <h2 className="text-sm font-black text-gray-800 dark:text-slate-100">Sales Trend Chart</h2>
                <p className="text-[11px] font-semibold text-gray-400 dark:text-slate-500">{trendSeries.mode}</p>
              </div>
            </div>
            {activeTrendPoint && (
              <div className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/50 text-xs flex items-center gap-2">
                <span className="font-bold text-indigo-700 dark:text-indigo-300">{activeTrendPoint.fullLabel}:</span>
                <span className="font-black text-gray-900 dark:text-white">{formatInrExact(activeTrendPoint.sales)}</span>
                <span className="text-[11px] font-semibold text-gray-500 dark:text-slate-400">({activeTrendPoint.orders} bills)</span>
              </div>
            )}
          </div>

          <div className="p-4 flex-1 flex flex-col justify-center">
            {trendSeries.points.length === 0 ? (
              <div className="py-16 text-center text-gray-400 dark:text-slate-500 text-sm font-semibold">
                No sales data in this period to plot.
              </div>
            ) : (
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-auto max-h-[260px]" role="img" aria-label="Sales Trend Chart">
                <defs>
                  <linearGradient id="summaryBarGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#6366f1" />
                    <stop offset="100%" stopColor="#a855f7" stopOpacity="0.85" />
                  </linearGradient>
                </defs>

                {/* Horizontal Y-Axis Gridlines & Ticks */}
                {trendScale.ticks.map(tick => {
                  const y = padT + plotH - (tick / trendScale.max) * plotH;
                  return (
                    <g key={tick}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={svgW - padR}
                        y2={y}
                        stroke="currentColor"
                        className="text-gray-100 dark:text-slate-800"
                        strokeDasharray={tick === 0 ? undefined : '4 4'}
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        className="text-[10px] font-bold fill-gray-400 dark:fill-slate-500"
                      >
                        {formatCompactInr(tick)}
                      </text>
                    </g>
                  );
                })}

                {/* Average dashed reference line */}
                {avgTrend > 0 && n > 1 && (
                  <g>
                    <line
                      x1={padL}
                      y1={avgY}
                      x2={svgW - padR}
                      y2={avgY}
                      stroke="#10b981"
                      strokeWidth="1.2"
                      strokeDasharray="5 4"
                      opacity="0.7"
                    />
                    <text
                      x={svgW - padR}
                      y={avgY - 5}
                      textAnchor="end"
                      className="text-[9px] font-black fill-emerald-600 dark:fill-emerald-400"
                    >
                      Avg {formatCompactInr(avgTrend)}
                    </text>
                  </g>
                )}

                {/* Bars + X Labels */}
                {trendSeries.points.map((p, idx) => {
                  const cx = padL + idx * slotW + slotW / 2;
                  const barH = p.sales > 0 ? Math.max(2, (p.sales / trendScale.max) * plotH) : 0;
                  const y = padT + plotH - barH;
                  const isHovered = hoveredPointKey === p.key;
                  const showLabel = n <= 12 || idx % Math.ceil(n / 8) === 0 || idx === n - 1;
                  return (
                    <g
                      key={p.key}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredPointKey(p.key)}
                      onMouseLeave={() => setHoveredPointKey(null)}
                    >
                      <rect x={padL + idx * slotW} y={padT} width={slotW} height={plotH + padB} fill="transparent" />
                      {barH > 0 && (
                        <rect
                          x={cx - barW / 2}
                          y={y}
                          width={barW}
                          height={barH}
                          rx={Math.min(6, barW / 3)}
                          fill={isHovered ? '#4f46e5' : 'url(#summaryBarGrad)'}
                          className="transition-all duration-150"
                        />
                      )}
                      {n <= 10 && p.sales > 0 && (
                        <text
                          x={cx}
                          y={Math.max(padT + 10, y - 5)}
                          textAnchor="middle"
                          className={`text-[9px] font-black ${isHovered ? 'fill-indigo-600 dark:fill-indigo-300' : 'fill-gray-500 dark:fill-slate-400'}`}
                        >
                          {formatCompactInr(p.sales)}
                        </text>
                      )}
                      {showLabel && (
                        <text
                          x={cx}
                          y={svgH - 12}
                          textAnchor="middle"
                          className={`text-[10px] font-bold ${isHovered ? 'fill-indigo-600 dark:fill-indigo-300' : 'fill-gray-400 dark:fill-slate-500'}`}
                        >
                          {p.label}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        </div>

        {/* Payment Split Donut + Breakdown */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-2xl border border-gray-100 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-gray-100 dark:border-slate-800 flex items-center gap-2">
            <div className="p-1.5 bg-blue-100 dark:bg-blue-900/30 rounded-lg"><PieChart size={14} className="text-blue-600 dark:text-blue-400" /></div>
            <h2 className="text-sm font-black text-gray-800 dark:text-slate-100">Payment Split</h2>
          </div>

          <div className="p-5 flex-1 flex flex-col justify-center gap-4">
            {donutSlices.length === 0 ? (
              <div className="text-center text-gray-400 font-semibold py-10 text-sm">No payments recorded</div>
            ) : (
              <>
                <div className="relative w-40 h-40 mx-auto">
                  <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90" role="img" aria-label="Payment Split Donut Chart">
                    <circle cx="50" cy="50" r={radius} fill="transparent" stroke="currentColor" strokeWidth={strokeWidth} className="text-gray-100 dark:text-slate-800" />
                    {donutSlices.map(slice => {
                      const isHovered = hoveredPayment === slice.method;
                      return (
                        <circle
                          key={slice.method}
                          cx="50"
                          cy="50"
                          r={radius}
                          fill="transparent"
                          stroke={slice.color}
                          strokeWidth={isHovered ? strokeWidth + 3 : strokeWidth}
                          strokeDasharray={`${Math.max(0, slice.dash - (donutSlices.length > 1 ? 0.6 : 0))} ${circumference}`}
                          strokeDashoffset={slice.offset}
                          strokeLinecap="butt"
                          className="transition-all duration-200 cursor-pointer"
                          onMouseEnter={() => setHoveredPayment(slice.method)}
                          onMouseLeave={() => setHoveredPayment(null)}
                        />
                      );
                    })}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
                    <span className="text-[9px] font-black uppercase tracking-wider text-gray-400 dark:text-slate-500">
                      {activeSlice ? activeSlice.method : 'Total'}
                    </span>
                    <span className="text-sm font-black text-gray-900 dark:text-white leading-tight">
                      {formatCompactInr(activeSlice ? activeSlice.amount : totalPaymentAmount)}
                    </span>
                    {activeSlice && (
                      <span className="text-[10px] font-black text-indigo-600 dark:text-indigo-400">
                        {activeSlice.pct.toFixed(1)}%
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  {donutSlices.map(slice => {
                    const colors = getPaymentColor(slice.method);
                    const isHovered = hoveredPayment === slice.method;
                    return (
                      <div
                        key={slice.method}
                        onMouseEnter={() => setHoveredPayment(slice.method)}
                        onMouseLeave={() => setHoveredPayment(null)}
                        className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer ${
                          isHovered
                            ? 'bg-gray-50 dark:bg-slate-800 border-indigo-200 dark:border-indigo-800'
                            : 'border-transparent hover:bg-gray-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: slice.color }} />
                          <span className={`p-1 rounded-md border ${colors.light}`}>{getPaymentIcon(slice.method)}</span>
                          <span className="font-bold text-gray-700 dark:text-slate-300 text-xs">{slice.method}</span>
                        </div>
                        <div className="text-right">
                          <span className="font-black text-gray-800 dark:text-slate-100 text-xs">{formatInrExact(slice.amount)}</span>
                          <span className="text-gray-400 dark:text-slate-500 text-[11px] font-bold ml-1.5">{slice.pct.toFixed(1)}%</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Revenue Reconciliation Card */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-100 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-100 dark:border-slate-800 flex items-center gap-2">
          <div className="p-1.5 bg-purple-100 dark:bg-purple-900/30 rounded-lg"><IndianRupee size={14} className="text-purple-600 dark:text-purple-400" /></div>
          <h2 className="text-sm font-black text-gray-800 dark:text-slate-200">Revenue Reconciliation</h2>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-gray-100 dark:divide-slate-800">
          <div className="p-4">
            <span className="text-[10px] font-black uppercase text-gray-400">Gross Billed</span>
            <div className="text-lg font-black text-gray-900 dark:text-white mt-0.5">{formatInrExact(grossSales)}</div>
          </div>
          <div className="p-4">
            <span className="text-[10px] font-black uppercase text-rose-400">Discounts</span>
            <div className="text-lg font-black text-rose-500 mt-0.5">– {formatInrExact(totalDiscount)}</div>
          </div>
          <div className="p-4">
            <span className="text-[10px] font-black uppercase text-amber-500">GST Included</span>
            <div className="text-lg font-black text-amber-600 dark:text-amber-400 mt-0.5">{formatInrExact(totalTax)}</div>
          </div>
          <div className="p-4 bg-emerald-50/40 dark:bg-emerald-950/15">
            <span className="text-[10px] font-black uppercase text-emerald-600 dark:text-emerald-400">Net Received</span>
            <div className="text-lg font-black text-emerald-700 dark:text-emerald-300 mt-0.5">{formatInrExact(totalSales)}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
