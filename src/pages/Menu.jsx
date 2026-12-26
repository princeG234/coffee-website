import { useEffect, useState } from "react";
import { Link, useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { useCart } from "../context/CartContext";
import { useAuth } from "../context/AuthContext";
import { Heart, Plus, Check, Coffee, Croissant, CupSoda, Sparkles, Search, X } from "lucide-react";
import { formatINR } from "../utils/format";
import { FALLBACK_ITEMS } from "../data/menuItems";
import ProductImage from "../components/ProductImage";

const categories = [
  { id: "all", label: "All" },
  { id: "espresso", label: "Espresso" },
  { id: "cold", label: "Cold Brew" },
  { id: "specialty", label: "Specialty" },
  { id: "pastry", label: "Pastries" },
  { id: "bakery", label: "Bakery" },
];

const PillTag = ({ children }) => (
  <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-gold/15 text-gold text-xs font-bold tracking-[0.18em] uppercase">
    {children}
  </span>
);

const Menu = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCat = searchParams.get("category") || "all";
  const initialQuery = searchParams.get("q") || "";

  const [menuItems, setMenuItems] = useState(FALLBACK_ITEMS);
  const [activeCategory, setActiveCategory] = useState(
    categories.some((c) => c.id === initialCat) ? initialCat : "all"
  );
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [addedItems, setAddedItems] = useState({});
  const { addItem, items } = useCart();
  const { user, favorites, addFavorite, removeFavorite } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const fetchMenu = async () => {
      try {
        const res = await fetch("/api/menu");
        const result = await res.json();
        if (result.success && Array.isArray(result.data) && result.data.length > 0) {
          setMenuItems(result.data);
        }
      } catch {
        // Fallback data already populated
      }
    };
    fetchMenu();
  }, []);

  useEffect(() => {
    const paramCat = searchParams.get("category") || "all";
    const paramQ = searchParams.get("q") || "";
    setActiveCategory(categories.some((c) => c.id === paramCat) ? paramCat : "all");
    setSearchQuery(paramQ);
  }, [searchParams]);

  const handleCategoryChange = (id) => {
    setActiveCategory(id);
    const next = {};
    if (id !== "all") next.category = id;
    if (searchQuery.trim()) next.q = searchQuery.trim();
    setSearchParams(next, { replace: true });
  };

  const filtered = menuItems.filter((item) => {
    const matchesCat = activeCategory === "all" || item.category === activeCategory;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      item.name.toLowerCase().includes(q) ||
      item.desc.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q);
    return matchesCat && matchesSearch;
  });

  const handleAddToCart = (item) => {
    addItem({ ...item, price: Number(item.price) });
    setAddedItems((prev) => ({ ...prev, [item.id]: true }));
    setTimeout(() => {
      setAddedItems((prev) => ({ ...prev, [item.id]: false }));
    }, 1500);
  };

  const getItemQuantity = (id) =>
    items.filter((item) => item.id === id).reduce((sum, item) => sum + item.quantity, 0);

  const isFavorite = (id) => favorites.some((fav) => fav.id === id);

  const handleToggleFavorite = (item) => {
    if (!user) {
      navigate("/login", { state: { from: location.pathname } });
      return;
    }
    if (isFavorite(item.id)) {
      removeFavorite(item.id);
    } else {
      addFavorite(item);
    }
  };

  const categoryIcon = (id) => {
    if (id === "espresso") return <Coffee size={13} />;
    if (id === "cold") return <CupSoda size={13} />;
    if (id === "specialty") return <Sparkles size={13} />;
    if (id === "pastry" || id === "bakery") return <Croissant size={13} />;
    return null;
  };

  return (
    <section className="bg-offwhite min-h-screen pt-24 sm:pt-28 lg:pt-36 pb-16 lg:pb-24">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-left sm:text-center max-w-2xl sm:mx-auto">
          <div className="hidden sm:block">
            <PillTag>Our Menu</PillTag>
          </div>
          <h1 className="sm:mt-4 font-serif text-3xl sm:text-5xl text-inktone">Our Menu</h1>
          <p className="mt-1.5 sm:mt-3 text-muted text-sm sm:text-lg">
            From bold espressos to freshly baked pastries, find your favorite brew
          </p>
          <div className="hidden sm:block mt-6 mx-auto w-24 h-0.5 bg-gold/60" />
        </div>

        {/* Search + Scrollable Category Pills */}
        <div className="mt-5 sm:mt-8 max-w-md sm:mx-auto relative">
          <Search
            size={17}
            className="absolute left-4 top-1/2 -translate-y-1/2 text-muted pointer-events-none"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search espresso, cold brew, croissant..."
            className="w-full pl-11 pr-10 py-3 rounded-full bg-surface border border-espresso/15 text-sm text-espresso placeholder:text-muted shadow-sm focus:outline-none focus:border-gold"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted hover:text-espresso"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="mt-4 sm:mt-6 flex items-center sm:justify-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => handleCategoryChange(cat.id)}
              className={`inline-flex items-center gap-1.5 px-4 sm:px-5 py-2 sm:py-2.5 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-all duration-200 ${
                activeCategory === cat.id
                  ? "bg-espresso text-cream shadow-md shadow-espresso/20"
                  : "bg-surface text-espresso border border-espresso/10 hover:border-gold/60 hover:text-gold"
              }`}
            >
              {categoryIcon(cat.id)}
              {cat.label}
            </button>
          ))}
        </div>

        {/* Mobile App Horizontal List (< sm) */}
        <div className="mt-5 sm:hidden flex flex-col gap-3">
          {filtered.map((item) => {
            const qty = getItemQuantity(item.id);
            const isAdded = Boolean(addedItems[item.id]);
            return (
              <div
                key={item.id}
                className="bg-surface rounded-2xl border border-espresso/10 p-3 shadow-soft flex items-center gap-3.5"
              >
                <Link
                  to={`/menu/${item.id}`}
                  className="w-20 h-20 rounded-xl overflow-hidden shrink-0 block"
                >
                  <ProductImage
                    src={item.image}
                    alt={item.name}
                    emoji={item.emoji}
                    className="w-full h-full object-cover"
                  />
                </Link>

                <div className="flex-1 min-w-0">
                  <Link to={`/menu/${item.id}`} className="block">
                    <h3 className="font-serif text-base font-semibold text-inktone truncate">
                      {item.name}
                    </h3>
                  </Link>
                  <p className="text-xs text-muted line-clamp-1 mt-0.5">{item.desc}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-sm font-bold text-espresso">{formatINR(item.price)}</span>
                    {qty > 0 && (
                      <span className="text-[11px] font-semibold text-gold bg-gold/10 px-2 py-0.5 rounded-full">
                        {qty} in cart
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleToggleFavorite(item)}
                    aria-label={isFavorite(item.id) ? "Remove favorite" : "Add favorite"}
                    className={`w-8 h-8 grid place-items-center rounded-full ${
                      isFavorite(item.id) ? "text-gold bg-gold/15" : "text-muted"
                    }`}
                  >
                    <Heart size={16} fill={isFavorite(item.id) ? "currentColor" : "none"} />
                  </button>
                  <button
                    onClick={() => handleAddToCart(item)}
                    aria-label={`Add ${item.name}`}
                    className={`w-9 h-9 grid place-items-center rounded-full font-semibold transition-all ${
                      isAdded
                        ? "bg-success text-white"
                        : "bg-espresso text-cream shadow-sm"
                    }`}
                  >
                    {isAdded ? <Check size={16} /> : <Plus size={17} />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Tablet & Desktop Grid (sm+) */}
        <div className="mt-10 hidden sm:grid sm:grid-cols-2 lg:grid-cols-3 gap-8">
          {filtered.map((item) => (
            <div
              key={item.id}
              className="bg-surface rounded-2xl border border-espresso/10 p-5 shadow-soft hover:shadow-hover hover:-translate-y-1.5 transition-all duration-300 flex flex-col gap-4"
            >
              <div className="relative overflow-hidden rounded-xl">
                <Link to={`/menu/${item.id}`} className="block">
                  <ProductImage
                    src={item.image}
                    alt={item.name}
                    emoji={item.emoji}
                    className="w-full h-56 object-cover hover:scale-105 transition-transform duration-500"
                  />
                </Link>
                <button
                  onClick={() => handleToggleFavorite(item)}
                  title={isFavorite(item.id) ? "Remove from Favorites" : "Add to Favorites"}
                  className={`absolute top-3 right-3 w-10 h-10 grid place-items-center rounded-full transition-all duration-200 ${
                    isFavorite(item.id)
                      ? "bg-gold text-surface"
                      : "bg-white/90 text-muted hover:text-gold shadow-md"
                  }`}
                >
                  <Heart size={18} fill={isFavorite(item.id) ? "currentColor" : "none"} />
                </button>
              </div>

              <div>
                <Link to={`/menu/${item.id}`} className="w-fit">
                  <h3 className="font-serif text-xl text-inktone">{item.name}</h3>
                </Link>
                <p className="mt-1 text-muted text-sm leading-relaxed">{item.desc}</p>
              </div>

              <div className="mt-auto flex items-center justify-between">
                <span className="text-lg font-bold text-gold">{formatINR(item.price)}</span>
                <button
                  onClick={() => handleAddToCart(item)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-semibold transition-all duration-200 ${
                    addedItems[item.id]
                      ? "bg-success text-white"
                      : "bg-espresso text-cream hover:bg-espresso-light hover:-translate-y-0.5 shadow-md shadow-espresso/25"
                  }`}
                >
                  {addedItems[item.id] ? (
                    "✓ Added"
                  ) : getItemQuantity(item.id) > 0 ? (
                    `Add + (${getItemQuantity(item.id)})`
                  ) : (
                    <>
                      <Plus size={16} /> Add
                    </>
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>

        {filtered.length === 0 && (
          <div className="mt-10 grid place-items-center py-16 text-muted bg-surface border border-espresso/10 rounded-2xl text-center px-4">
            <p>No items match "{searchQuery || activeCategory}".</p>
          </div>
        )}
      </div>
    </section>
  );
};

export default Menu;
