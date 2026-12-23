import React, { useMemo, useState, useEffect } from 'react';
import { CalendarDays, BarChart3 } from 'lucide-react';
import { DBBill } from '../../db/types';
import { getPaymentColor } from './SummaryTab';
import { computeNiceScale, formatCompactInr, formatInrExact } from '../../utils/chartMath';

interface DailyTabProps {
  dailyStats: Record<string, { orders: number; subtotal: number; discount: number; tax: number; sales: number; timestamp: number }>;
  billsByDate: Record<string, DBBill[]>;
  formatTime: (ts: number) => string;
}

const DAILY_PAGE_SIZE = 30;

export default function DailyTab({ dailyStats, billsByDate, formatTime }: DailyTabProps) {
  const [dailyPage, setDailyPage] = useState(1);
  const [hoveredDay, setHoveredDay] = useState<string | null>(null);

  // Sort strictly chronologically (newest first for ledger table)
  const dailyDates = useMemo(() => {
    return Object.entries(dailyStats)
      .sort(([, a], [, b]) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
      .map(([date]) => date);
  }, [dailyStats]);

  // Oldest -> newest for visual trend chart (last 31 days max for legibility)
  const chartDays = useMemo(() => {
    return Object.entries(dailyStats)
      .map(([date, stats]) => ({
        date,
        label: date.replace(/\s+\d{4}$/, ''),
        sales: Number(stats.sales || 0),
        orders: Number(stats.orders || 0),
        ts: Number(stats.timestamp || 0),
      }))
      .sort((a, b) => a.ts - b.ts)
      .slice(-31);
  }, [dailyStats]);

  const maxRaw = Math.max(...chartDays.map(d => d.sales), 0);
  const scale = computeNiceScale(maxRaw, 4);
  const activeDay = hoveredDay ? chartDays.find(d => d.date === hoveredDay) || null : null;

  useEffect(() => {
    setDailyPage(1);
  }, [dailyDates.length]);

  const pagedDailyDates = useMemo(() => {
    const startIndex = (dailyPage - 1) * DAILY_PAGE_SIZE;
    return dailyDates.slice(startIndex, startIndex + DAILY_PAGE_SIZE);
  }, [dailyDates, dailyPage]);

  const totalDailyPages = useMemo(() => {
    return Math.max(1, Math.ceil(dailyDates.length / DAILY_PAGE_SIZE));
  }, [dailyDates]);

  const svgW = 680;
  const svgH = 190;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const slotW = chartDays.length > 0 ? plotW / chartDays.length : plotW;
  const barW = Math.min(36, Math.max(6, slotW * 0.6));

  return (
    <div className="flex flex-col gap-4 flex-1 min-h-0 overflow-auto">
      {chartDays.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-100 dark:border-slate-800 shadow-sm p-5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-blue-100 dark:bg-blue-900/30 rounded-lg"><BarChart3 size={14} className="text-blue-600 dark:text-blue-400" /></div>
              <h3 className="text-sm font-black text-gray-800 dark:text-slate-100">Daily Revenue Chart</h3>
            </div>
            {activeDay ? (
              <span className="text-xs font-bold text-blue-600 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/30 px-2.5 py-1 rounded-lg">
                {activeDay.date}: <strong>{formatInrExact(activeDay.sales)}</strong> ({activeDay.orders} bills)
              </span>
            ) : (
              <span className="text-[11px] font-semibold text-gray-400">Hover any bar for exact figures</span>
            )}
          </div>

          <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-auto max-h-[210px]" role="img" aria-label="Daily Revenue Bar Chart">
            {scale.ticks.map(tick => {
              const y = padT + plotH - (tick / scale.max) * plotH;
              return (
                <g key={tick}>
                  <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="currentColor" className="text-gray-100 dark:text-slate-800" strokeDasharray={tick === 0 ? undefined : '4 4'} />
                  <text x={padL - 8} y={y + 4} textAnchor="end" className="text-[10px] font-bold fill-gray-400 dark:fill-slate-500">
                    {formatCompactInr(tick)}
                  </text>
                </g>
              );
            })}
            {chartDays.map((d, idx) => {
              const cx = padL + idx * slotW + slotW / 2;
              const barH = d.sales > 0 ? Math.max(2, (d.sales / scale.max) * plotH) : 0;
              const y = padT + plotH - barH;
              const isHovered = hoveredDay === d.date;
              const showLabel = chartDays.length <= 12 || idx % Math.ceil(chartDays.length / 8) === 0 || idx === chartDays.length - 1;
              return (
                <g
                  key={d.date}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredDay(d.date)}
                  onMouseLeave={() => setHoveredDay(null)}
                >
                  <rect x={padL + idx * slotW} y={padT} width={slotW} height={plotH + padB} fill="transparent" />
                  {barH > 0 && (
                    <rect x={cx - barW / 2} y={y} width={barW} height={barH} rx={Math.min(5, barW / 3)} fill={isHovered ? '#1d4ed8' : '#3b82f6'} className="transition-colors duration-150" />
                  )}
                  {showLabel && (
                    <text x={cx} y={svgH - 10} textAnchor="middle" className={`text-[10px] font-bold ${isHovered ? 'fill-blue-600 dark:fill-blue-300' : 'fill-gray-400 dark:fill-slate-500'}`}>
                      {d.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 dark:bg-slate-900 dark:border-slate-800 flex flex-col flex-1 overflow-hidden min-h-[260px]">
        <div className="px-5 py-3.5 border-b border-gray-100 dark:border-slate-800 bg-gradient-to-r from-gray-50 to-white dark:from-slate-800 dark:to-slate-900 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-blue-100 dark:bg-blue-900/30 rounded-lg"><CalendarDays size={14} className="text-blue-600 dark:text-blue-400" /></div>
            <h2 className="text-sm font-black text-gray-800 dark:text-slate-200">Daily Sales Breakdown</h2>
          </div>
          <span className="text-xs font-bold text-gray-400 dark:text-slate-500">{dailyDates.length} day(s)</span>
        </div>

        {totalDailyPages > 1 && (
          <div className="mx-5 my-2 text-xs font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/20 px-3 py-1.5 rounded-lg border border-blue-200 dark:border-blue-900/30">
            Showing page {dailyPage} of {totalDailyPages} ({((dailyPage - 1) * DAILY_PAGE_SIZE) + 1}–{Math.min(dailyPage * DAILY_PAGE_SIZE, dailyDates.length)} of {dailyDates.length} days)
          </div>
        )}

        <div className="flex-1 overflow-x-auto">
          <table className="w-full min-w-[600px] text-left">
            <thead className="sticky top-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm z-10">
              <tr className="text-gray-400 font-bold text-xs uppercase tracking-wider border-b border-gray-100 dark:border-slate-800">
                <th className="py-3 px-5">Bill No</th>
                <th className="py-3 px-4">Time</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Payment</th>
                <th className="py-3 px-4 text-right">Discount</th>
                <th className="py-3 px-5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {pagedDailyDates.map((date) => {
                const stats = dailyStats[date];
                const dateBills = (billsByDate[date] || []).slice().sort((a, b) => b.timestamp - a.timestamp);
                return (
                  <React.Fragment key={date}>
                    <tr className="bg-gradient-to-r from-purple-50 to-indigo-50 dark:from-purple-950/20 dark:to-indigo-950/20 border-y border-purple-100/50 dark:border-purple-900/30">
                      <td colSpan={4} className="py-2.5 px-5">
                        <span className="font-black text-purple-800 dark:text-purple-300 text-xs">{date}</span>
                        <span className="text-purple-500 dark:text-purple-400 text-xs font-semibold ml-3">{stats.orders} orders</span>
                      </td>
                      <td className="py-2.5 px-4 text-right text-purple-400 dark:text-purple-300 font-bold text-xs">
                        {stats.discount > 0 && `–₹${stats.discount.toFixed(0)}`}
                      </td>
                      <td className="py-2.5 px-5 text-right font-black text-purple-700 dark:text-purple-300 text-xs">{formatInrExact(stats.sales)}</td>
                    </tr>
                    {dateBills.map(bill => (
                      <tr key={bill.id} className="border-b border-gray-50 dark:border-slate-800/60 hover:bg-gray-50/50 dark:hover:bg-slate-800/30 transition-colors">
                        <td className="py-2.5 px-5 pl-8 text-xs font-bold text-gray-400 dark:text-slate-500">#{bill.billNumber || String(bill.id).slice(-6)}</td>
                        <td className="py-2.5 px-4 text-xs font-medium text-gray-500 dark:text-slate-400">{formatTime(bill.timestamp)}</td>
                        <td className="py-2.5 px-4 text-xs text-gray-600 dark:text-slate-300 font-semibold truncate max-w-[150px]" title={bill.customerName || ''}>{bill.customerName || '—'}</td>
                        <td className="py-2.5 px-4">
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-md border truncate max-w-[150px] inline-block align-middle ${getPaymentColor((bill.paymentMethod || '').startsWith('Split') ? 'Card' : (bill.paymentMethod || 'Cash')).light}`} title={bill.paymentMethod || ''}>
                            {bill.paymentMethod}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-bold text-rose-400 text-xs">
                          {(bill.discount || 0) > 0 ? `–₹${(bill.discount || 0).toFixed(2)}` : ''}
                        </td>
                        <td className="py-2.5 px-5 text-right font-bold text-gray-800 dark:text-slate-200 text-xs">{formatInrExact(bill.total)}</td>
                      </tr>
                    ))}
                  </React.Fragment>
                );
              })}
              {pagedDailyDates.length === 0 && (
                <tr><td colSpan={6} className="p-12 text-center text-gray-400 font-semibold">No sales data for selected dates.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {totalDailyPages > 1 && (
          <div className="px-5 py-4 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between bg-gray-50/50 dark:bg-slate-900/30 shrink-0">
            <span className="text-xs font-bold text-gray-500 dark:text-slate-400">
              Showing {((dailyPage - 1) * DAILY_PAGE_SIZE) + 1} to {Math.min(dailyPage * DAILY_PAGE_SIZE, dailyDates.length)} of {dailyDates.length} days
            </span>
            <div className="flex items-center gap-2">
              <button
                disabled={dailyPage === 1}
                onClick={() => setDailyPage(prev => Math.max(1, prev - 1))}
                className="px-3.5 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-black text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700 disabled:opacity-50 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer shadow-sm"
              >
                ◀ Previous
              </button>
              <button
                disabled={dailyPage === totalDailyPages}
                onClick={() => setDailyPage(prev => Math.min(totalDailyPages, prev + 1))}
                className="px-3.5 py-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 font-black text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700 disabled:opacity-50 disabled:pointer-events-none transition-all active:scale-95 cursor-pointer shadow-sm"
              >
                Next ▶
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
