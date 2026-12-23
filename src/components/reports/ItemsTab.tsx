import { useMemo, useState } from 'react';
import { Layers, BarChart3 } from 'lucide-react';
import { formatCompactInr, formatInrExact } from '../../utils/chartMath';

interface ItemsTabProps {
  itemStats: Record<string, { qty: number; revenue: number; category: string }>;
}

export default function ItemsTab({ itemStats }: ItemsTabProps) {
  const [sortBy, setSortBy] = useState<'revenue' | 'qty'>('revenue');

  const sortedItems = useMemo(() => {
    return Object.entries(itemStats)
      .map(([name, data]) => ({
        name,
        qty: Number(data.qty || 0),
        revenue: Number(data.revenue || 0),
        category: data.category || 'Uncategorized',
      }))
      .sort((a, b) => (sortBy === 'revenue' ? b.revenue - a.revenue : b.qty - a.qty));
  }, [itemStats, sortBy]);

  const totalRevenue = sortedItems.reduce((sum, i) => sum + i.revenue, 0);
  const top10 = sortedItems.slice(0, 10);
  const maxMetric = Math.max(
    ...top10.map(i => (sortBy === 'revenue' ? i.revenue : i.qty)),
    1
  );

  return (
    <div className="flex flex-col gap-4 flex-1 min-h-0 overflow-auto">
      {/* Top 10 Horizontal Bar Chart */}
      {top10.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-100 dark:border-slate-800 shadow-sm p-5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-emerald-100 dark:bg-emerald-900/30 rounded-lg"><BarChart3 size={14} className="text-emerald-600 dark:text-emerald-400" /></div>
              <h2 className="text-sm font-black text-gray-800 dark:text-slate-100">
                Top {top10.length} Selling Items ({sortBy === 'revenue' ? 'By Revenue' : 'By Quantity'})
              </h2>
            </div>
            <div className="flex bg-gray-100 dark:bg-slate-800 p-1 rounded-xl">
              <button
                onClick={() => setSortBy('revenue')}
                className={`px-3 py-1 rounded-lg text-[11px] font-black transition-all ${
                  sortBy === 'revenue' ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-sm' : 'text-gray-500 dark:text-slate-400'
                }`}
              >
                Revenue ₹
              </button>
              <button
                onClick={() => setSortBy('qty')}
                className={`px-3 py-1 rounded-lg text-[11px] font-black transition-all ${
                  sortBy === 'qty' ? 'bg-white dark:bg-slate-700 text-emerald-700 dark:text-emerald-300 shadow-sm' : 'text-gray-500 dark:text-slate-400'
                }`}
              >
                Qty Sold
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            {top10.map((item, idx) => {
              const metric = sortBy === 'revenue' ? item.revenue : item.qty;
              const pct = maxMetric > 0 ? (metric / maxMetric) * 100 : 0;
              return (
                <div key={item.name} className="grid grid-cols-12 items-center gap-3 text-xs">
                  <div className="col-span-4 sm:col-span-3 flex items-center gap-2 min-w-0">
                    <span className="text-[10px] font-black text-gray-400 w-4">{idx + 1}.</span>
                    <span className="font-bold text-gray-800 dark:text-slate-200 truncate" title={item.name}>{item.name}</span>
                  </div>
                  <div className="col-span-5 sm:col-span-7 bg-gray-100 dark:bg-slate-800 h-5 rounded-lg overflow-hidden">
                    <div
                      className={`h-full rounded-lg transition-all duration-500 ${
                        idx === 0
                          ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                          : 'bg-gradient-to-r from-emerald-400/90 to-emerald-500/90'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="col-span-3 sm:col-span-2 text-right font-black text-gray-800 dark:text-slate-100 whitespace-nowrap">
                    {sortBy === 'revenue' ? formatCompactInr(item.revenue) : `${item.qty} sold`}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Full Items Table with Share Progress */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 dark:bg-slate-900 dark:border-slate-800 flex flex-col flex-1 overflow-hidden min-h-[260px]">
        <div className="px-5 py-3.5 border-b border-gray-100 dark:border-slate-800 bg-gradient-to-r from-gray-50 to-white dark:from-slate-800 dark:to-slate-900 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-emerald-100 dark:bg-emerald-900/30 rounded-lg"><Layers size={14} className="text-emerald-600 dark:text-emerald-400" /></div>
            <h2 className="text-sm font-black text-gray-800 dark:text-slate-200">Item Performance Table</h2>
          </div>
          <span className="px-3 py-1 bg-emerald-50 border border-emerald-200 dark:border-emerald-800 dark:bg-emerald-950/20 rounded-lg text-xs font-bold text-emerald-700 dark:text-emerald-400">
            {sortedItems.length} items sold
          </span>
        </div>
        <div className="flex-1 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left">
            <thead className="sticky top-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm z-10">
              <tr className="text-gray-400 font-bold text-xs uppercase tracking-wider border-b border-gray-100 dark:border-slate-800">
                <th className="py-3 px-5 w-12">#</th>
                <th className="py-3 px-4">Item Name</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4 text-center">Qty Sold</th>
                <th className="py-3 px-4 text-right">Share</th>
                <th className="py-3 px-5 text-right">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {sortedItems.map((item, index) => {
                const revShare = totalRevenue > 0 ? (item.revenue / totalRevenue) * 100 : 0;
                return (
                  <tr key={item.name} className={`border-b border-gray-50 dark:border-slate-800/60 hover:bg-gray-50/50 dark:hover:bg-slate-800/30 transition-colors ${index < 3 ? 'bg-amber-50/30 dark:bg-amber-950/10' : ''}`}>
                    <td className="py-3 px-5">
                      {index < 3 ? (
                        <span className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-black text-white ${index === 0 ? 'bg-amber-500' : index === 1 ? 'bg-gray-400' : 'bg-amber-700'}`}>
                          {index + 1}
                        </span>
                      ) : (
                        <span className="text-xs font-bold text-gray-400 dark:text-slate-500">{index + 1}</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-bold text-gray-800 dark:text-slate-200 text-xs">
                      <div className="truncate max-w-[200px]" title={item.name}>{item.name}</div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="bg-gray-100 dark:bg-slate-800 px-2.5 py-0.5 rounded-md text-xs font-bold text-gray-500 dark:text-slate-400 truncate max-w-[120px] inline-block align-middle" title={item.category}>{item.category}</span>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className="bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 px-2.5 py-0.5 rounded-md text-xs font-black">{item.qty}</span>
                    </td>
                    <td className="py-3 px-4 text-right text-xs font-bold text-indigo-600 dark:text-indigo-400">
                      {revShare.toFixed(1)}%
                    </td>
                    <td className="py-3 px-5 text-right font-black text-gray-800 dark:text-slate-200 text-xs">{formatInrExact(item.revenue)}</td>
                  </tr>
                );
              })}
              {sortedItems.length === 0 && (
                <tr><td colSpan={6} className="p-12 text-center text-gray-400 font-semibold">No items sold in this date range.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
