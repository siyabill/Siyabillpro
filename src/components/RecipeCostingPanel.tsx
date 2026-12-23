import { useEffect, useMemo, useState } from 'react';
import { Utensils, Plus, Trash2, IndianRupee, TrendingUp, AlertCircle, Save } from 'lucide-react';
import { supabase, getUserId, db, DBStockItem, DBMenuItem } from '../db';
import { useToast } from './Toast';

interface RecipeRow {
  menu_item_id: string;
  stock_item_id: string;
  qty_per_unit: number;
}

interface RecipeCostingPanelProps {
  stockItems: DBStockItem[];
  menuItems: DBMenuItem[];
}

export default function RecipeCostingPanel({ stockItems, menuItems }: RecipeCostingPanelProps) {
  const { showToast } = useToast();
  const [recipes, setRecipes] = useState<RecipeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedMenuId, setSelectedMenuId] = useState<string>('');
  const [newStockId, setNewStockId] = useState<string>('');
  const [newQty, setNewQty] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [costDrafts, setCostDrafts] = useState<Record<string, string>>({});

  const loadRecipes = async () => {
    if (!supabase) return;
    const uid = getUserId();
    if (!uid) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('menu_item_recipes')
        .select('menu_item_id, stock_item_id, qty_per_unit')
        .eq('app_user_id', uid);
      if (error) throw error;
      setRecipes((data || []).map((r: any) => ({
        menu_item_id: String(r.menu_item_id),
        stock_item_id: String(r.stock_item_id),
        qty_per_unit: Number(r.qty_per_unit || 0),
      })));
    } catch (err: any) {
      console.error('Failed to load recipes:', err);
      showToast('Failed to load recipes: ' + (err?.message || err), 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRecipes();
  }, []);

  useEffect(() => {
    if (!selectedMenuId && menuItems.length > 0) {
      setSelectedMenuId(menuItems[0].id);
    }
  }, [menuItems, selectedMenuId]);

  const stockMap = useMemo(() => {
    const map = new Map<string, DBStockItem>();
    stockItems.forEach(s => map.set(s.id, s));
    return map;
  }, [stockItems]);

  const menuMap = useMemo(() => {
    const map = new Map<string, DBMenuItem>();
    menuItems.forEach(m => map.set(m.id, m));
    return map;
  }, [menuItems]);

  const selectedMenu = menuMap.get(selectedMenuId) || null;
  const selectedIngredients = recipes.filter(r => r.menu_item_id === selectedMenuId);

  const computeDishCost = (menuId: string): number => {
    return recipes
      .filter(r => r.menu_item_id === menuId)
      .reduce((sum, r) => {
        const s = stockMap.get(r.stock_item_id);
        return sum + r.qty_per_unit * Number(s?.costPerUnit || 0);
      }, 0);
  };

  const selectedFoodCost = selectedMenu ? computeDishCost(selectedMenu.id) : 0;
  const sellingPrice = Number(selectedMenu?.price || 0);
  const foodCostPct = sellingPrice > 0 ? (selectedFoodCost / sellingPrice) * 100 : 0;
  const grossMargin = sellingPrice - selectedFoodCost;

  const costBadge =
    foodCostPct === 0
      ? 'text-gray-500 bg-gray-100 dark:bg-slate-800 dark:text-slate-400'
      : foodCostPct <= 30
        ? 'text-emerald-700 bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300'
        : foodCostPct <= 40
          ? 'text-amber-700 bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300'
          : 'text-red-700 bg-red-100 dark:bg-red-950/40 dark:text-red-300';

  const handleSaveStockCost = async (item: DBStockItem) => {
    const raw = costDrafts[item.id];
    if (raw === undefined) return;
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 0) {
      showToast('Purchase rate must be 0 or greater.', 'error');
      return;
    }
    setSaving(true);
    try {
      await db.stockItems.update(item.id, {
        costPerUnit: Math.round(val * 100) / 100,
        lastUpdated: Date.now(),
      });
      setCostDrafts(prev => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      showToast(`Rate saved for ${item.name} (₹${val.toFixed(2)}/${item.unit})`, 'success');
    } catch (err: any) {
      showToast('Failed to save rate: ' + (err?.message || err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !selectedMenuId || !newStockId) return;
    const uid = getUserId();
    const qty = Number(newQty);
    if (!uid || !Number.isFinite(qty) || qty <= 0 || qty > 10000) {
      showToast('Enter a valid quantity (> 0).', 'error');
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase
        .from('menu_item_recipes')
        .upsert(
          {
            app_user_id: uid,
            menu_item_id: selectedMenuId,
            stock_item_id: newStockId,
            qty_per_unit: qty,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'app_user_id,menu_item_id,stock_item_id' }
        );
      if (error) throw error;
      setNewStockId('');
      setNewQty('');
      showToast('Ingredient linked to recipe!', 'success');
      await loadRecipes();
    } catch (err: any) {
      showToast('Failed to save ingredient: ' + (err?.message || err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteIngredient = async (menuItemId: string, stockItemId: string) => {
    if (!supabase) return;
    const uid = getUserId();
    if (!uid) return;
    setSaving(true);
    try {
      const { error } = await supabase
        .from('menu_item_recipes')
        .delete()
        .eq('app_user_id', uid)
        .eq('menu_item_id', menuItemId)
        .eq('stock_item_id', stockItemId);
      if (error) throw error;
      showToast('Ingredient removed.', 'success');
      await loadRecipes();
    } catch (err: any) {
      showToast('Failed to remove ingredient: ' + (err?.message || err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-0">
      {/* Left: Ingredient Purchase Rates */}
      <div className="lg:col-span-5 bg-white dark:bg-[#111827] rounded-2xl border border-gray-100 dark:border-slate-700/50 p-4 flex flex-col gap-3 min-h-0">
        <div className="flex items-center justify-between border-b border-gray-100 dark:border-slate-800 pb-2.5">
          <h2 className="text-sm font-black text-gray-800 dark:text-white flex items-center gap-2">
            <IndianRupee size={16} className="text-emerald-500" />
            Ingredient Purchase Rates
          </h2>
          <span className="text-[10px] font-bold text-gray-400">₹ per unit</span>
        </div>

        {stockItems.length === 0 ? (
          <div className="text-center py-8 text-xs text-gray-400 font-semibold">
            Add stock items first in the Inventory tab.
          </div>
        ) : (
          <div className="flex flex-col gap-2 overflow-y-auto max-h-[420px] pr-1">
            {stockItems.slice().sort((a, b) => a.name.localeCompare(b.name)).map(item => {
              const draft = costDrafts[item.id];
              const isDirty = draft !== undefined && draft !== String(item.costPerUnit ?? 0);
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-gray-50 dark:bg-slate-900/60 border border-gray-100 dark:border-slate-800"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-black text-gray-800 dark:text-slate-100 truncate">{item.name}</div>
                    <div className="text-[10px] font-bold text-gray-400">
                      Stock: {item.quantity} {item.unit}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-bold text-gray-400">₹</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={draft !== undefined ? draft : String(item.costPerUnit ?? 0)}
                      onChange={e => setCostDrafts(prev => ({ ...prev, [item.id]: e.target.value }))}
                      className="w-20 px-2 py-1.5 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg text-xs font-bold text-right text-gray-800 dark:text-white outline-none focus:border-emerald-500"
                    />
                    <span className="text-[10px] font-bold text-gray-400 w-7 truncate">/{item.unit}</span>
                    {isDirty && (
                      <button
                        onClick={() => handleSaveStockCost(item)}
                        disabled={saving}
                        className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
                        title="Save rate"
                      >
                        <Save size={12} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Dish Recipe Builder & Live Food Costing */}
      <div className="lg:col-span-7 bg-white dark:bg-[#111827] rounded-2xl border border-gray-100 dark:border-slate-700/50 p-4 flex flex-col gap-4 min-h-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 dark:border-slate-800 pb-3">
          <h2 className="text-sm font-black text-gray-800 dark:text-white flex items-center gap-2">
            <Utensils size={16} className="text-orange-500" />
            Recipe BOM & Food Costing
          </h2>
          <select
            value={selectedMenuId}
            onChange={e => setSelectedMenuId(e.target.value)}
            className="px-3 py-2 bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl text-xs font-bold text-gray-800 dark:text-white outline-none focus:border-orange-500"
          >
            {menuItems.length === 0 && <option value="">No menu items</option>}
            {menuItems.slice().sort((a, b) => a.name.localeCompare(b.name)).map(m => (
              <option key={m.id} value={m.id}>
                {m.name} (₹{Number(m.price || 0).toFixed(0)})
              </option>
            ))}
          </select>
        </div>

        {/* Live Food Cost KPIs */}
        {selectedMenu && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-slate-900/60 border border-gray-100 dark:border-slate-800">
              <span className="text-[10px] font-black uppercase text-gray-400">Selling Price</span>
              <div className="text-base font-black text-gray-900 dark:text-white mt-0.5">₹{sellingPrice.toFixed(2)}</div>
            </div>
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-slate-900/60 border border-gray-100 dark:border-slate-800">
              <span className="text-[10px] font-black uppercase text-gray-400">Food Cost</span>
              <div className="text-base font-black text-orange-600 dark:text-orange-400 mt-0.5">₹{selectedFoodCost.toFixed(2)}</div>
            </div>
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-slate-900/60 border border-gray-100 dark:border-slate-800">
              <span className="text-[10px] font-black uppercase text-gray-400">Food Cost %</span>
              <div className="mt-1">
                <span className={`px-2 py-0.5 rounded-full text-xs font-black ${costBadge}`}>
                  {foodCostPct.toFixed(1)}%
                </span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-gray-50 dark:bg-slate-900/60 border border-gray-100 dark:border-slate-800">
              <span className="text-[10px] font-black uppercase text-gray-400 flex items-center gap-1">
                <TrendingUp size={10} /> Margin
              </span>
              <div className={`text-base font-black mt-0.5 ${grossMargin >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'}`}>
                ₹{grossMargin.toFixed(2)}
              </div>
            </div>
          </div>
        )}

        {/* Add Ingredient Form */}
        <form onSubmit={handleAddIngredient} className="flex flex-col sm:flex-row gap-2">
          <select
            value={newStockId}
            onChange={e => setNewStockId(e.target.value)}
            required
            className="flex-1 px-3 py-2.5 bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl text-xs font-bold text-gray-800 dark:text-white outline-none focus:border-orange-500"
          >
            <option value="">Select ingredient...</option>
            {stockItems.map(s => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.unit} · ₹{Number(s.costPerUnit || 0).toFixed(2)}/{s.unit})
              </option>
            ))}
          </select>
          <input
            type="number"
            step="0.001"
            min="0.001"
            required
            value={newQty}
            onChange={e => setNewQty(e.target.value)}
            placeholder="Qty per dish"
            className="sm:w-32 px-3 py-2.5 bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl text-xs font-bold text-gray-800 dark:text-white outline-none focus:border-orange-500"
          />
          <button
            type="submit"
            disabled={saving || !selectedMenuId || !newStockId}
            className="px-4 py-2.5 bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Plus size={14} /> Add
          </button>
        </form>

        {/* Linked Ingredients Table */}
        <div className="border border-gray-100 dark:border-slate-800 rounded-xl overflow-hidden flex-1 min-h-[160px]">
          {loading ? (
            <div className="p-6 text-center text-xs text-gray-400 font-semibold">Loading recipe...</div>
          ) : selectedIngredients.length === 0 ? (
            <div className="p-6 text-center text-xs text-gray-400 font-semibold flex flex-col items-center gap-1.5">
              <AlertCircle size={20} className="text-gray-300 dark:text-slate-600" />
              No recipe ingredients linked to this dish yet.
              <span className="text-[11px]">Once linked, billing automatically deducts every ingredient atomically!</span>
            </div>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-gray-50 dark:bg-slate-900/60 text-gray-500 dark:text-slate-400 font-bold border-b border-gray-100 dark:border-slate-800">
                  <th className="p-2.5">Ingredient</th>
                  <th className="p-2.5">Qty / Dish</th>
                  <th className="p-2.5">Rate</th>
                  <th className="p-2.5 text-right">Cost</th>
                  <th className="p-2.5 text-right">Remove</th>
                </tr>
              </thead>
              <tbody>
                {selectedIngredients.map(row => {
                  const s = stockMap.get(row.stock_item_id);
                  const unitCost = Number(s?.costPerUnit || 0);
                  const lineCost = row.qty_per_unit * unitCost;
                  return (
                    <tr key={`${row.menu_item_id}_${row.stock_item_id}`} className="border-b border-gray-50 dark:border-slate-800/60">
                      <td className="p-2.5 font-bold text-gray-800 dark:text-slate-100">{s?.name || row.stock_item_id}</td>
                      <td className="p-2.5 font-semibold text-gray-600 dark:text-slate-300">
                        {row.qty_per_unit} {s?.unit || ''}
                      </td>
                      <td className="p-2.5 text-gray-500">₹{unitCost.toFixed(2)}</td>
                      <td className="p-2.5 text-right font-black text-orange-600 dark:text-orange-400">₹{lineCost.toFixed(2)}</td>
                      <td className="p-2.5 text-right">
                        <button
                          onClick={() => handleDeleteIngredient(row.menu_item_id, row.stock_item_id)}
                          disabled={saving}
                          className="p-1 text-gray-400 hover:text-red-500 disabled:opacity-50"
                          title="Remove ingredient"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
