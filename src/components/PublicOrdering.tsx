import { useState, useEffect, useRef } from 'react';
import { supabase } from '../supabase';
import { DBMenuItem, DBCategory } from '../db/types';
import { Plus, Minus, Search, ShoppingBag, Utensils, CheckCircle, ChevronRight, XCircle } from 'lucide-react';

interface Props {
  restaurantCode: string;
  tableId: string;
  isOnline: boolean;
}

interface CartItem {
  menuItem: DBMenuItem;
  quantity: number;
}

export default function PublicOrdering({ restaurantCode, tableId, isOnline }: Props) {
  const [pin, setPin] = useState('');
  const [verifiedPin, setVerifiedPin] = useState('');
  const [isVerified, setIsVerified] = useState(false);
  const [pinError, setPinError] = useState('');
  const [verifying, setVerifying] = useState(false);

  const [activeMobileTab, setActiveMobileTab] = useState<'menu' | 'search' | 'cart'>('menu');

  const [restaurantName, setRestaurantName] = useState('Siya Bill');
  const [menuItems, setMenuItems] = useState<DBMenuItem[]>([]);
  const [categories, setCategories] = useState<DBCategory[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingMenu, setLoadingMenu] = useState(false);

  const [cart, setCart] = useState<CartItem[]>([]);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [placingOrder, setPlacingOrder] = useState(false);
  const [orderSuccess, setOrderSuccess] = useState(false);
  const [variantModalItem, setVariantModalItem] = useState<DBMenuItem | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Force light mode for customer portal
  useEffect(() => {
    const root = window.document.documentElement;
    const hadDark = root.classList.contains('dark');
    if (hadDark) {
      root.classList.remove('dark');
      root.classList.add('light');
    }
    return () => {
      if (hadDark) {
        root.classList.remove('light');
        root.classList.add('dark');
      }
    };
  }, []);

  // Auto-switch to menu tab if basket becomes empty while viewing cart
  useEffect(() => {
    if (cart.length === 0 && activeMobileTab === 'cart') {
      setActiveMobileTab('menu');
    }
  }, [cart, activeMobileTab]);

  // Auto-focus search when switching to search tab
  useEffect(() => {
    if (activeMobileTab === 'search') {
      setTimeout(() => searchInputRef.current?.focus(), 100);
    }
  }, [activeMobileTab]);

  // 1. PIN verification
  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.length !== 3) {
      setPinError('PIN must be 3 digits.');
      return;
    }
    setVerifying(true);
    setPinError('');

    if (!supabase) {
      setPinError('Database connection unavailable.');
      setVerifying(false);
      return;
    }

    try {
      const { data, error } = await supabase.rpc('verify_table_pin', {
        p_restaurant_code: restaurantCode,
        p_table_id: tableId,
        p_pin: pin
      });

      if (error) throw error;

      if (data === true) {
        setIsVerified(true);
        setVerifiedPin(pin);
        loadMenuAndCategories();
      } else {
        setPinError('Invalid PIN! Please ask the waiter for the correct code.');
      }
    } catch (err: any) {
      console.error('PIN Verification Error:', err);
      setPinError('Failed to verify PIN. Please try again.');
    } finally {
      setVerifying(false);
    }
  };

  // 2. Fetch Menu & Categories strictly via hardened public RPCs
  const loadMenuAndCategories = async () => {
    if (!supabase) return;
    setLoadingMenu(true);
    try {
      const { data: pubInfo, error: pubInfoErr } = await supabase.rpc('get_public_restaurant_info', {
        p_restaurant_code: restaurantCode
      });

      if (pubInfoErr || !pubInfo) {
        throw pubInfoErr || new Error('Restaurant info not found');
      }

      setRestaurantName(pubInfo.restaurant_name || 'Restaurant');

      const { data: menuData, error: menuRpcErr } = await supabase.rpc('get_public_restaurant_menu', {
        p_restaurant_code: restaurantCode
      });

      if (menuRpcErr || !menuData) {
        throw menuRpcErr || new Error('Failed to load public menu');
      }

      const rawItems: any[] = Array.isArray(menuData.menu_items) ? menuData.menu_items : [];
      const parsedMenu: DBMenuItem[] = rawItems
        .filter(r => r && r.is_active !== false)
        .map(r => ({
          id: r.id,
          name: r.name,
          price: Number(r.price),
          category: r.category,
          isActive: r.is_active !== false,
          isFavorite: Boolean(r.is_favorite),
          variants: r.variants || [],
          dietary: r.dietary as DBMenuItem['dietary'],
          printerTarget: r.printer_target as DBMenuItem['printerTarget']
        }));

      const rawCats: any[] = Array.isArray(menuData.categories) ? menuData.categories : [];
      const parsedCats: DBCategory[] = rawCats
        .map(r => ({ id: r.id, name: r.name }))
        .filter(c => c.name && c.name.trim() !== '');

      setMenuItems(parsedMenu);
      setCategories(parsedCats);
    } catch (err) {
      console.error('Failed to load menu:', err);
    } finally {
      setLoadingMenu(false);
    }
  };

  // 3. Cart Actions
  const addToCart = (item: DBMenuItem) => {
    setCart(prev => {
      const existing = prev.find(i => i.menuItem.id === item.id);
      if (existing) {
        return prev.map(i => i.menuItem.id === item.id ? { ...i, quantity: i.quantity + 1 } : i);
      }
      return [...prev, { menuItem: item, quantity: 1 }];
    });
  };

  const updateQuantity = (itemId: string, amount: number) => {
    setCart(prev => {
      const existing = prev.find(i => i.menuItem.id === itemId);
      if (!existing) return prev;
      const newQty = existing.quantity + amount;
      if (newQty <= 0) {
        return prev.filter(i => i.menuItem.id !== itemId);
      }
      return prev.map(i => i.menuItem.id === itemId ? { ...i, quantity: newQty } : i);
    });
  };

  const handleAddToCartClick = (item: DBMenuItem) => {
    if (item.variants && item.variants.filter((v: any) => v.isActive !== false).length > 0) {
      setVariantModalItem(item);
    } else {
      addToCart(item);
    }
  };

  const handleVariantSelect = (variant: { name: string; price: number }) => {
    if (!variantModalItem) return;
    const variantItem: DBMenuItem = {
      ...variantModalItem,
      id: `${variantModalItem.id}-${variant.name}`,
      name: `${variantModalItem.name} (${variant.name})`,
      price: Number(variant.price),
      variants: []
    };
    addToCart(variantItem);
    setVariantModalItem(null);
  };

  const totalCartItems = cart.reduce((sum, i) => sum + i.quantity, 0);
  const cartSubtotal = cart.reduce((sum, i) => sum + (i.menuItem.price * i.quantity), 0);

  // 4. Place Table Order
  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0) return;
    if (!customerName.trim() || !customerPhone.trim()) {
      alert('Please enter your name and phone number.');
      return;
    }

    setPlacingOrder(true);

    if (!supabase) {
      alert('Database connection unavailable.');
      setPlacingOrder(false);
      return;
    }

    // Verify PIN again before placing the order to prevent ordering after session ends (bill settlement)
    try {
      const { data: isPinStillValid, error: pinCheckError } = await supabase.rpc('verify_table_pin', {
        p_restaurant_code: restaurantCode,
        p_table_id: tableId,
        p_pin: verifiedPin
      });

      if (pinCheckError) throw pinCheckError;

      if (isPinStillValid !== true) {
        alert('This dining session has ended. Please scan the QR code again or ask the waiter for the new table PIN.');
        setIsVerified(false);
        setVerifiedPin('');
        setPin('');
        setCart([]);
        setPlacingOrder(false);
        return;
      }
    } catch (err) {
      console.error('Pre-order PIN verification failed:', err);
      alert('Security verification failed. Please try again.');
      setPlacingOrder(false);
      return;
    }

    try {
      const orderItemsPayload = cart.map(item => ({
        menuItem: {
          id: item.menuItem.id,
          name: item.menuItem.name,
          price: item.menuItem.price,
          category: item.menuItem.category,
          printerTarget: item.menuItem.printerTarget || 'kitchen'
        },
        quantity: item.quantity
      }));

      const { error: rpcErr } = await supabase.rpc('create_public_self_order', {
        p_restaurant_code: restaurantCode,
        p_table_id: String(tableId),
        p_pin: verifiedPin,
        p_customer_name: customerName,
        p_customer_phone: customerPhone,
        p_items: orderItemsPayload
      });

      if (rpcErr) {
        throw rpcErr;
      }

      setOrderSuccess(true);
      setCart([]);
    } catch (err: any) {
      console.error('Order Placement Error:', err);
      alert('Failed to place order. Please try again.');
    } finally {
      setPlacingOrder(false);
    }
  };

  const filteredMenuItems = menuItems.filter(item => {
    const matchesCategory = selectedCategory === 'All' || item.category === selectedCategory;
    const matchesSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  const renderMenuCard = (item: DBMenuItem) => {
    const cartQty = cart.find(i => i.menuItem.id === item.id)?.quantity || 0;
    const hasActiveVariants = item.variants && item.variants.filter((v: any) => v.isActive !== false).length > 0;
    return (
      <div key={item.id} className="bg-white border border-gray-100 rounded-2xl px-4 py-3.5 flex justify-between items-center shadow-sm transition-all duration-150 gap-3">
        <div className="flex flex-col gap-1 min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {item.dietary && (
              <span className={`w-4 h-4 border-[1.5px] flex items-center justify-center shrink-0 rounded ${item.dietary === 'veg' ? 'border-green-600' : 'border-red-600'}`}>
                <span className={`w-2 h-2 rounded-full ${item.dietary === 'veg' ? 'bg-green-600' : 'bg-red-600'}`} />
              </span>
            )}
            <span className="font-bold text-sm text-gray-800 leading-tight line-clamp-2">{item.name}</span>
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-[15px] font-black text-gray-900">&#8377;{item.price.toFixed(2)}</span>
            {hasActiveVariants && (
              <span className="text-[10px] text-orange-500 font-bold bg-orange-50 px-2 py-0.5 rounded-full border border-orange-100">Options</span>
            )}
          </div>
        </div>
        <div className="shrink-0">
          {hasActiveVariants ? (
            <button type="button" onClick={() => handleAddToCartClick(item)}
              className="min-w-[72px] h-10 px-4 bg-orange-50 border border-orange-200 text-orange-600 active:bg-orange-600 active:text-white font-black text-sm rounded-2xl active:scale-95 transition-all cursor-pointer">
              ADD
            </button>
          ) : cartQty > 0 ? (
            <div className="flex items-center gap-0 bg-orange-500 rounded-2xl overflow-hidden shadow-md shadow-orange-500/20">
              <button type="button" onClick={() => updateQuantity(item.id, -1)}
                className="w-10 h-10 flex items-center justify-center text-white active:bg-orange-600 transition-colors cursor-pointer">
                <Minus size={14} strokeWidth={3} />
              </button>
              <span className="font-black text-white text-sm w-7 text-center">{cartQty}</span>
              <button type="button" onClick={() => addToCart(item)}
                className="w-10 h-10 flex items-center justify-center text-white active:bg-orange-600 transition-colors cursor-pointer">
                <Plus size={14} strokeWidth={3} />
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => addToCart(item)}
              className="min-w-[72px] h-10 px-4 bg-orange-50 border border-orange-200 text-orange-600 active:bg-orange-600 active:text-white font-black text-sm rounded-2xl active:scale-95 transition-all cursor-pointer">
              ADD
            </button>
          )}
        </div>
      </div>
    );
  };

  if (!isOnline) {
    return (
      <div className="h-[100dvh] w-screen flex flex-col items-center justify-center bg-[#FAFBFC] p-6 text-center select-none">
        <div className="bg-white border border-gray-150 p-8 rounded-3xl max-w-sm shadow-xl flex flex-col items-center gap-6">
          <div className="w-16 h-16 bg-red-50 text-red-500 rounded-full flex items-center justify-center animate-pulse border border-red-100">
            <Utensils size={32} />
          </div>
          <div>
            <h1 className="text-lg font-black text-gray-800">Connection Offline</h1>
            <p className="text-[11px] text-gray-400 font-bold mt-2 leading-relaxed">
              Dine-in self ordering requires a live internet connection to communicate with the restaurant. Please check your data or Wi-Fi.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Success Screen
  if (orderSuccess) {
    return (
      <div className="h-[100dvh] w-screen bg-[#F3F4F6] flex flex-col items-center justify-center p-6 text-center">
        <div className="bg-white border border-gray-100 rounded-3xl p-8 max-w-md w-full shadow-2xl flex flex-col items-center gap-6 animate-fade-in">
          <div className="w-20 h-20 bg-green-50 text-green-500 rounded-full flex items-center justify-center shadow-inner animate-[pulse_2s_infinite] border border-green-150">
            <CheckCircle size={42} />
          </div>
          <div>
            <h1 className="text-2xl font-black text-gray-855 tracking-tight">Order Placed!</h1>
            <p className="text-xs text-gray-500 font-bold mt-2.5 leading-relaxed max-w-xs mx-auto">
              Your order has been submitted. Cooking will begin once the cashier confirms. Enjoy your meal!
            </p>
          </div>
          <button
            onClick={() => setOrderSuccess(false)}
            className="w-full py-3.5 bg-gradient-to-r from-orange-500 to-rose-600 hover:from-orange-600 hover:to-rose-700 text-white font-extrabold rounded-2xl text-xs shadow-lg shadow-orange-500/20 active:scale-95 transition-all cursor-pointer"
          >
            Order More Items
          </button>
        </div>
      </div>
    );
  }

  // PIN Verification Page
  if (!isVerified) {
    return (
      <div className="h-[100dvh] w-screen bg-gradient-to-tr from-slate-900 via-slate-800 to-indigo-950 flex flex-col items-center justify-center p-5 overflow-hidden relative">
        <div className="absolute top-[-10%] left-[-10%] w-72 h-72 rounded-full bg-orange-500/10 blur-3xl" />
        <div className="absolute bottom-[-10%] right-[-10%] w-80 h-80 rounded-full bg-rose-500/10 blur-3xl" />

        <form onSubmit={handleVerifyPin} className="bg-white/10 backdrop-blur-md border border-white/20 rounded-3xl p-7 max-w-sm w-full shadow-2xl flex flex-col gap-7 animate-fade-in relative z-10">
          <div className="flex flex-col items-center text-center gap-3">
            <div className="w-20 h-20 bg-gradient-to-tr from-orange-500 to-rose-500 text-white rounded-3xl flex items-center justify-center shadow-lg shadow-orange-500/30">
              <Utensils size={36} />
            </div>
            <div>
              <h1 className="text-2xl font-black text-white tracking-tight leading-tight">Dine-in Ordering</h1>
              <p className="text-sm text-orange-400 font-bold mt-1">Table {tableId}</p>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <label className="text-xs font-black uppercase text-slate-400 tracking-wider text-center">Enter Table PIN</label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={3}
              placeholder="&#8226; &#8226; &#8226;"
              value={pin}
              autoFocus
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
              className="w-full px-4 py-4 bg-white/5 border border-white/15 rounded-2xl font-black text-center text-4xl text-white focus:outline-none focus:border-orange-500 tracking-[0.6em] focus:bg-white/15 transition-all shadow-inner placeholder:text-slate-600 placeholder:text-3xl"
            />
            {pinError && (
              <p className="text-sm text-red-400 font-bold text-center animate-shake">{pinError}</p>
            )}
          </div>

          <button
            type="submit"
            disabled={verifying || pin.length !== 3}
            className="w-full py-4 bg-gradient-to-r from-orange-500 to-rose-600 active:from-orange-600 active:to-rose-700 disabled:from-slate-800 disabled:to-slate-900 disabled:text-slate-600 text-white font-black rounded-2xl text-base shadow-lg shadow-orange-500/20 transition-all duration-200 cursor-pointer active:scale-95 flex justify-center items-center gap-2 border border-white/5"
          >
            {verifying ? (
              <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : 'Access Digital Menu'}
          </button>
        </form>
      </div>
    );
  }

  // Dine-in Restaurant Menu View
  return (
    <div className="h-[100dvh] flex flex-col bg-[#F9FAFB] font-sans text-gray-800 select-none overflow-hidden relative">

      {/* Header */}
      <header className="bg-gradient-to-r from-slate-900 via-slate-850 to-indigo-950 px-4 pb-3 flex justify-between items-center shrink-0 shadow-md relative" style={{ paddingTop: 'max(env(safe-area-inset-top), 16px)' }}>
        <div className="absolute inset-0 bg-gradient-to-r from-orange-500/10 to-rose-500/10 pointer-events-none" />
        <div className="relative z-10 min-w-0 flex-1 pr-3">
          <h1 className="text-base font-black text-white leading-snug truncate">{restaurantName}</h1>
          <p className="text-[11px] text-orange-400 font-black uppercase mt-0.5 tracking-widest">
            Table {tableId}
          </p>
        </div>
        <div className="relative z-10 shrink-0 flex items-center gap-1.5 text-[10px] font-black uppercase text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-full shadow-sm whitespace-nowrap">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" /> Live
        </div>
      </header>

      {/* Main View Area */}
      <div className="flex-1 overflow-hidden relative flex flex-col">

        {/* TAB 1: MENU VIEW */}
        {activeMobileTab === 'menu' && (
          <div className="flex-1 flex flex-col overflow-hidden animate-fade-in">
            <div className="bg-white border-b border-gray-100 px-3 py-3 shrink-0 flex gap-2 overflow-x-auto scrollbar-hide shadow-sm">
              <button
                type="button"
                onClick={() => setSelectedCategory('All')}
                className={`px-4 py-2.5 rounded-full text-[11px] font-black tracking-wide uppercase whitespace-nowrap transition-all border cursor-pointer shrink-0 ${
                  selectedCategory === 'All'
                    ? 'bg-gradient-to-r from-orange-500 to-rose-500 text-white border-transparent shadow-md shadow-orange-500/20'
                    : 'bg-gray-50 text-gray-500 border-gray-200 active:bg-gray-100'
                }`}
              >
                All Items
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.name)}
                  className={`px-4 py-2.5 rounded-full text-[11px] font-black tracking-wide uppercase whitespace-nowrap transition-all border cursor-pointer shrink-0 ${
                    selectedCategory === cat.name
                      ? 'bg-gradient-to-r from-orange-500 to-rose-500 text-white border-transparent shadow-md shadow-orange-500/20'
                      : 'bg-gray-50 text-gray-500 border-gray-200 active:bg-gray-100'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-3 flex flex-col gap-3 scrollbar-hide pb-32">
              {loadingMenu ? (
                <div className="h-full flex items-center justify-center">
                  <div className="w-9 h-9 border-[3px] border-orange-500 border-t-transparent rounded-full animate-spin" />
                </div>
              ) : filteredMenuItems.length === 0 ? (
                <div className="text-center py-16 text-sm font-bold text-gray-400">
                  No dishes found in this category.
                </div>
              ) : (
                filteredMenuItems.map(renderMenuCard)
              )}
            </div>
          </div>
        )}

        {/* TAB 2: SEARCH VIEW */}
        {activeMobileTab === 'search' && (
          <div className="flex-1 flex flex-col overflow-hidden px-3 pt-3 gap-3 animate-fade-in">
            <div className="shrink-0">
              <input
                ref={searchInputRef}
                type="search"
                placeholder="Search dishes..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full px-4 py-3.5 bg-white border border-gray-200 rounded-2xl text-sm font-medium text-gray-800 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/10 placeholder:text-gray-400 shadow-sm transition-all"
              />
            </div>

            <div className="flex-1 overflow-y-auto flex flex-col gap-3 scrollbar-hide pb-32">
              {filteredMenuItems.length === 0 ? (
                <div className="text-center py-16 text-sm font-bold text-gray-400">
                  {searchQuery ? `No results for "${searchQuery}"` : 'Start typing to search dishes...'}
                </div>
              ) : (
                filteredMenuItems.map(renderMenuCard)
              )}
            </div>
          </div>
        )}

        {/* TAB 3: CART & CHECKOUT VIEW */}
        {activeMobileTab === 'cart' && (
          <div className="flex-1 flex flex-col overflow-hidden animate-fade-in bg-slate-50/50">
            {cart.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-white">
                <div className="w-20 h-20 bg-slate-100 text-gray-400 rounded-3xl flex items-center justify-center border border-gray-200 shadow-inner mb-5">
                  <ShoppingBag size={34} />
                </div>
                <h3 className="font-black text-gray-800 text-lg">Your basket is empty</h3>
                <p className="text-sm text-gray-400 font-medium mt-2 max-w-[240px] leading-relaxed">
                  Add delicious items from our menu to start your order.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveMobileTab('menu')}
                  className="mt-6 px-8 py-3.5 bg-orange-600 active:bg-orange-700 text-white font-black text-sm uppercase tracking-wider rounded-2xl shadow-md shadow-orange-500/15 active:scale-95 cursor-pointer transition-all"
                >
                  Browse Menu
                </button>
              </div>
            ) : (
              <div className="flex-1 flex flex-col overflow-hidden">
                <div className="flex-1 overflow-y-auto px-4 pt-4 pb-2 flex flex-col gap-3 scrollbar-hide">
                  {cart.map((item) => (
                    <div key={item.menuItem.id} className="flex justify-between items-center bg-white border border-gray-100 p-4 rounded-2xl shadow-sm gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-sm text-gray-800 leading-snug line-clamp-2">{item.menuItem.name}</p>
                        <p className="text-sm text-orange-600 font-black mt-1">&#8377;{item.menuItem.price.toFixed(2)}</p>
                      </div>
                      <div className="flex items-center bg-gray-100 rounded-2xl overflow-hidden shrink-0">
                        <button type="button" onClick={() => updateQuantity(item.menuItem.id, -1)}
                          className="w-11 h-11 flex items-center justify-center text-gray-600 active:bg-gray-200 transition-colors cursor-pointer">
                          <Minus size={15} strokeWidth={3} />
                        </button>
                        <span className="font-black text-gray-800 text-base w-8 text-center">{item.quantity}</span>
                        <button type="button" onClick={() => updateQuantity(item.menuItem.id, 1)}
                          className="w-11 h-11 flex items-center justify-center text-gray-600 active:bg-gray-200 transition-colors cursor-pointer">
                          <Plus size={15} strokeWidth={3} />
                        </button>
                      </div>
                      <div className="text-sm font-black text-gray-800 shrink-0 min-w-[56px] text-right">
                        &#8377;{(item.menuItem.price * item.quantity).toFixed(2)}
                      </div>
                    </div>
                  ))}
                </div>

                <form onSubmit={handlePlaceOrder}
                  className="px-4 pt-4 border-t border-gray-100 bg-white flex flex-col gap-3.5 shrink-0 overflow-y-auto scrollbar-hide shadow-[0_-8px_32px_rgba(0,0,0,0.06)]"
                  style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 96px)' }}
                >
                  <input type="text" required placeholder="Your Name" value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-medium text-gray-800 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/10 placeholder:text-gray-400 transition-all" />

                  <input type="tel" inputMode="numeric" maxLength={10} required placeholder="10-Digit Mobile Number"
                    value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, ''))}
                    className="w-full px-4 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-medium text-gray-800 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/10 placeholder:text-gray-400 transition-all" />

                  <div className="flex justify-between items-center py-2 border-t border-gray-100">
                    <span className="text-sm text-gray-500 font-black uppercase tracking-wide">Total</span>
                    <span className="text-xl font-black text-gray-900">&#8377;{cartSubtotal.toFixed(2)}</span>
                  </div>

                  <button type="submit" disabled={placingOrder}
                    className="w-full py-4 bg-gradient-to-r from-orange-500 to-rose-600 active:from-orange-600 active:to-rose-700 text-white font-black rounded-2xl text-base shadow-lg shadow-orange-500/20 transition-all cursor-pointer flex justify-center items-center gap-2 active:scale-95 border border-white/5">
                    {placingOrder ? (
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : '🍽️ Place Order & Send to Kitchen'}
                  </button>
                </form>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Floating View Cart Trigger */}
      {totalCartItems > 0 && activeMobileTab !== 'cart' && (
        <div className="absolute bottom-20 left-4 right-4 bg-gradient-to-r from-orange-500 to-rose-600 text-white rounded-2xl p-4.5 flex justify-between items-center shadow-lg shadow-orange-500/30 animate-[pulse_2.5s_infinite] z-30">
          <div className="flex items-center gap-2 text-xs font-black">
            <ShoppingBag size={18} className="animate-bounce" />
            <span>{totalCartItems} Items | ₹{cartSubtotal.toFixed(2)}</span>
          </div>
          <button
            type="button"
            onClick={() => setActiveMobileTab('cart')}
            className="flex items-center gap-1.5 text-[9px] font-black uppercase bg-white/15 hover:bg-white/25 px-4 py-2.5 rounded-xl transition-all cursor-pointer border border-white/10"
          >
            Review Cart
            <ChevronRight size={14} strokeWidth={3} />
          </button>
        </div>
      )}

      {/* Bottom Navigation Tab Bar */}
      <div
        className="bg-white border-t border-gray-200 px-2 pt-2 flex justify-around items-start shrink-0 shadow-[0_-4px_16px_rgba(0,0,0,0.04)] z-40 relative"
        style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 8px)' }}
      >
        <button type="button" onClick={() => setActiveMobileTab('menu')}
          className={`flex flex-col items-center gap-1.5 py-2 px-4 rounded-2xl transition-all cursor-pointer min-w-[64px] ${
            activeMobileTab === 'menu' ? 'text-orange-600 bg-orange-50' : 'text-gray-400 active:text-gray-600'
          }`}>
          <Utensils size={22} />
          <span className="text-[10px] font-black uppercase tracking-wide">Menu</span>
        </button>

        <button type="button" onClick={() => setActiveMobileTab('search')}
          className={`flex flex-col items-center gap-1.5 py-2 px-4 rounded-2xl transition-all cursor-pointer min-w-[64px] ${
            activeMobileTab === 'search' ? 'text-orange-600 bg-orange-50' : 'text-gray-400 active:text-gray-600'
          }`}>
          <Search size={22} />
          <span className="text-[10px] font-black uppercase tracking-wide">Search</span>
        </button>

        <button type="button" onClick={() => setActiveMobileTab('cart')}
          className={`flex flex-col items-center gap-1.5 py-2 px-4 rounded-2xl transition-all cursor-pointer min-w-[64px] relative ${
            activeMobileTab === 'cart' ? 'text-orange-600 bg-orange-50' : 'text-gray-400 active:text-gray-600'
          }`}>
          <div className="relative">
            <ShoppingBag size={22} />
            {totalCartItems > 0 && (
              <span className="absolute -top-2 -right-2.5 bg-rose-500 text-white text-[9px] font-black min-w-[18px] h-[18px] rounded-full flex items-center justify-center px-1 border-2 border-white">
                {totalCartItems}
              </span>
            )}
          </div>
          <span className="text-[10px] font-black uppercase tracking-wide">Cart</span>
        </button>
      </div>

      {/* Variant Selection Modal */}
      {variantModalItem && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center"
          onClick={(e) => { if (e.target === e.currentTarget) setVariantModalItem(null); }}
        >
          <div
            className="bg-white rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl w-full sm:max-w-sm flex flex-col gap-4 text-left"
            style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 24px)' }}
          >
            <div className="flex justify-between items-start gap-3">
              <div>
                <h3 className="font-black text-xl text-gray-800 leading-snug">{variantModalItem.name}</h3>
                <p className="text-xs text-gray-400 font-bold mt-1 uppercase tracking-wider">Choose a variant</p>
              </div>
              <button
                type="button"
                onClick={() => setVariantModalItem(null)}
                className="p-2.5 text-gray-400 active:bg-gray-100 rounded-full transition-colors cursor-pointer shrink-0"
                title="Close"
              >
                <XCircle size={22} />
              </button>
            </div>
            <div className="flex flex-col gap-2.5">
              {variantModalItem.variants?.filter((v: any) => v.isActive !== false).map((v: any, idx: number) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleVariantSelect(v)}
                  className="w-full flex justify-between items-center p-4 rounded-2xl border border-gray-200 active:border-orange-500 active:bg-orange-50/40 transition-all cursor-pointer"
                >
                  <span className="font-bold text-sm text-gray-700">{v.name}</span>
                  <span className="font-black text-sm text-orange-600">&#8377;{Number(v.price).toFixed(2)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
