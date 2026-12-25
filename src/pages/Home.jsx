import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Coffee,
  Star,
  ArrowRight,
  Croissant,
  Quote,
  Search,
  CupSoda,
  Sparkles,
  Plus,
  Check,
  CakeSlice,
} from "lucide-react";
import { formatINR } from "../utils/format";
import { FALLBACK_ITEMS } from "../data/menuItems";
import { useCart } from "../context/CartContext";
import ProductImage from "../components/ProductImage";

const POPULAR_META = [
  { id: 1, badge: "BESTSELLER", rating: "4.9 (1.2k+)" },
  { id: 4, badge: "POPULAR", rating: "4.8 (960+)" },
  { id: 7, badge: "CHEF'S PICK", rating: "4.9 (840+)" },
  { id: 8, badge: "FAVORITE", rating: "4.8 (710+)" },
];

const BAKERY_META = [
  { id: 12, badge: "FRESH DAILY", rating: "4.9 (650+)" },
  { id: 11, badge: "POPULAR", rating: "4.7 (520+)" },
  { id: 17, badge: "CHEF'S PICK", rating: "4.9 (890+)" },
  { id: 23, badge: "ARTISAN", rating: "4.8 (410+)" },
];

const quickCategories = [
  { label: "Coffee", to: "/menu?category=espresso", Icon: Coffee, active: true },
  { label: "Cold Brew", to: "/menu?category=cold", Icon: CupSoda },
  { label: "Specialty", to: "/menu?category=specialty", Icon: Sparkles },
  { label: "Pastries", to: "/menu?category=pastry", Icon: Croissant },
  { label: "Bakery", to: "/bakery", Icon: CakeSlice },
];

const testimonials = [
  {
    id: 1,
    name: "Sarah M.",
    text: "Best coffee in town! The atmosphere is incredible and the baristas really know their craft.",
    rating: 5,
  },
  {
    id: 2,
    name: "James K.",
    text: "I have been coming here for years. The cold brew is absolutely unmatched anywhere else.",
    rating: 5,
  },
  {
    id: 3,
    name: "Emily R.",
    text: "Perfect place to work or relax. Amazing pastries to go with your coffee too!",
    rating: 5,
  },
];

const renderStars = (count) => {
  const s = [];
  for (let i = 0; i < count; i++) s.push(<Star key={i} size={15} className="fill-gold text-gold" />);
  return s;
};

const PillTag = ({ children }) => (
  <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-gold/15 text-gold text-xs font-bold tracking-[0.18em] uppercase">
    {children}
  </span>
);

const ProductCard = ({ item, badge, rating, added, onAdd }) => (
  <div className="bg-surface rounded-2xl border border-border p-3 sm:p-4 shadow-soft hover:shadow-hover hover:-translate-y-1 transition-all duration-300 flex flex-col gap-2.5 sm:gap-3">
    <Link to={`/menu/${item.id}`} className="relative overflow-hidden rounded-xl block">
      <ProductImage
        src={item.image}
        alt={item.name}
        emoji={item.emoji}
        className="w-full h-36 sm:h-52 object-cover hover:scale-105 transition-transform duration-500"
      />
      {badge && (
        <span className="absolute top-2 left-2 px-2.5 py-1 rounded-full bg-espresso/90 backdrop-blur-sm text-cream text-[10px] font-bold tracking-wider uppercase">
          {badge}
        </span>
      )}
    </Link>

    <div className="flex-1 flex flex-col gap-1">
      <Link to={`/menu/${item.id}`}>
        <h3 className="font-serif text-base sm:text-lg font-semibold text-inktone leading-snug line-clamp-1">
          {item.name}
        </h3>
      </Link>
      <p className="text-muted text-xs sm:text-sm leading-snug line-clamp-2">{item.desc}</p>
    </div>

    <div className="flex items-center gap-1 text-[11px] sm:text-xs text-muted font-medium">
      <Star size={12} className="fill-gold text-gold shrink-0" />
      <span>{rating}</span>
    </div>

    <div className="mt-auto pt-1 flex items-center justify-between gap-2">
      <span className="text-sm sm:text-lg font-bold text-espresso">{formatINR(item.price)}</span>
      <button
        type="button"
        onClick={() => onAdd(item)}
        aria-label={`Add ${item.name} to cart`}
        className={`w-9 h-9 sm:w-auto sm:px-3.5 sm:py-2 rounded-full grid place-items-center sm:inline-flex sm:items-center sm:gap-1.5 text-xs sm:text-sm font-semibold transition-all duration-200 shadow-sm ${
          added
            ? "bg-success text-white"
            : "bg-espresso text-cream hover:bg-espresso-light"
        }`}
      >
        {added ? (
          <>
            <Check size={15} />
            <span className="hidden sm:inline">Added</span>
          </>
        ) : (
          <>
            <Plus size={16} />
            <span className="hidden sm:inline">Add</span>
          </>
        )}
      </button>
    </div>
  </div>
);

const Home = () => {
  const [searchTerm, setSearchTerm] = useState("");
  const [addedIds, setAddedIds] = useState({});
  const { addItem } = useCart();
  const navigate = useNavigate();

  const popularProducts = POPULAR_META.map((meta) => ({
    ...FALLBACK_ITEMS.find((i) => i.id === meta.id),
    ...meta,
  })).filter((i) => Boolean(i.name));

  const bakeryProducts = BAKERY_META.map((meta) => ({
    ...FALLBACK_ITEMS.find((i) => i.id === meta.id),
    ...meta,
  })).filter((i) => Boolean(i.name));

  const handleSearch = (e) => {
    e.preventDefault();
    const trimmed = searchTerm.trim();
    navigate(trimmed ? `/menu?q=${encodeURIComponent(trimmed)}` : "/menu");
  };

  const handleQuickAdd = (item) => {
    addItem({ ...item, price: Number(item.price) });
    setAddedIds((prev) => ({ ...prev, [item.id]: true }));
    setTimeout(() => {
      setAddedIds((prev) => ({ ...prev, [item.id]: false }));
    }, 1200);
  };

  return (
    <>
      {/* Mobile-First App Top Section (< lg) */}
      <section className="lg:hidden bg-cream pt-20 pb-6 px-4">
        <div className="max-w-2xl mx-auto space-y-5">
          {/* App Search Bar */}
          <form onSubmit={handleSearch} className="flex items-center gap-2">
            <label className="relative flex-1 block">
              <Search
                size={18}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none"
              />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search coffee, pastries & more..."
                className="w-full pl-10 pr-4 py-3 rounded-full bg-surface border border-espresso/10 text-sm text-espresso placeholder:text-muted shadow-sm focus:outline-none focus:border-gold"
              />
            </label>
            <button
              type="submit"
              className="px-4 py-3 rounded-full bg-espresso text-cream text-xs font-semibold shrink-0 shadow-sm"
            >
              Find
            </button>
          </form>

          {/* Hero Promo Card */}
          <div className="relative overflow-hidden rounded-3xl bg-espresso-dark p-5 sm:p-7 text-offwhite shadow-hover">
            <div className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-gold/20 blur-2xl pointer-events-none" />
            <div className="relative flex items-center justify-between gap-4">
              <div className="flex-1 min-w-0">
                <span className="font-['Caveat',cursive] text-gold text-xl font-bold block">
                  Good Coffee
                </span>
                <h1 className="font-serif text-3xl sm:text-4xl leading-tight text-offwhite mt-0.5">
                  Good Vibes
                </h1>
                <p className="mt-2 text-xs sm:text-sm text-offwhite/75 leading-relaxed max-w-[14rem]">
                  Freshly brewed artisan coffee made to brighten your day.
                </p>
                <Link
                  to="/menu"
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-gold text-espresso-dark text-xs font-bold uppercase tracking-wide shadow-md"
                >
                  Order Now <ArrowRight size={14} />
                </Link>
              </div>
              <div className="w-28 h-28 sm:w-40 sm:h-40 shrink-0 rounded-full overflow-hidden border-4 border-gold/30 shadow-lg">
                <img
                  src="https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?w=400&h=400&fit=crop"
                  alt="Artisan Latte"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>

          {/* Circular Category Shortcuts */}
          <div className="flex items-center justify-between sm:justify-center gap-3 overflow-x-auto no-scrollbar py-1">
            {quickCategories.map(({ label, to, Icon, active }) => (
              <Link
                key={label}
                to={to}
                className="flex flex-col items-center gap-1.5 min-w-[60px] shrink-0 group"
              >
                <span
                  className={`w-13 h-13 w-12 h-12 rounded-full grid place-items-center transition-all duration-200 ${
                    active
                      ? "bg-espresso text-cream shadow-md shadow-espresso/20"
                      : "bg-surface text-espresso border border-espresso/15 group-hover:border-gold group-hover:text-gold"
                  }`}
                >
                  <Icon size={20} strokeWidth={1.8} />
                </span>
                <span className="text-[11px] font-medium text-espresso/85">{label}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Desktop Hero (lg+) */}
      <section className="hidden lg:block relative overflow-hidden bg-espresso-dark pt-36 pb-24">
        <div className="absolute -top-24 -left-24 w-96 h-96 rounded-full bg-gold/15 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-96 h-96 rounded-full bg-gold/10 blur-3xl pointer-events-none" />
        <div className="relative max-w-7xl mx-auto px-8 grid grid-cols-2 gap-12 items-center">
          <div>
            <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-gold/15 text-gold text-sm font-semibold">
              <Coffee size={16} /> Premium Coffee Since 2015
            </span>
            <h1 className="mt-6 font-serif text-7xl leading-none text-offwhite">
              Wake Up to <br />
              <span className="text-gold">Perfect Bliss</span>
            </h1>
            <p className="mt-6 text-offwhite/75 text-lg max-w-xl">
              Experience the art of coffee making. Every cup is crafted with love, using the finest beans from around the world.
            </p>
            <div className="mt-8 flex flex-wrap gap-4">
              <Link
                to="/menu"
                className="px-7 py-3.5 rounded-full bg-gold text-espresso-dark font-semibold hover:bg-gold/90 hover:-translate-y-0.5 transition-all duration-200 shadow-lg shadow-gold/25"
              >
                Explore Our Menu
              </Link>
              <Link
                to="/about"
                className="px-7 py-3.5 rounded-full border border-gold/50 text-offwhite font-semibold hover:bg-gold/10 transition-all duration-200"
              >
                Our Story
              </Link>
            </div>
          </div>
          <div className="relative max-w-md mx-auto w-full">
            <div className="rounded-full overflow-hidden border-8 border-gold/25 shadow-hover">
              <img
                src="https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?w=600&h=600&fit=crop"
                alt="Freshly brewed coffee"
                className="w-full aspect-square object-cover"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Section 1: Popular Picks */}
      <section className="bg-cream py-8 sm:py-16 lg:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-end justify-between gap-4 lg:flex-col lg:items-center lg:text-center lg:max-w-2xl lg:mx-auto">
            <div>
              <div className="hidden lg:block mb-4">
                <PillTag>Discover</PillTag>
              </div>
              <h2 className="font-serif text-2xl sm:text-4xl lg:text-5xl text-inktone">
                Popular Picks
              </h2>
              <p className="mt-1 sm:mt-3 text-muted text-xs sm:text-lg">
                Handpicked favorites our customers love
              </p>
            </div>
            <Link
              to="/menu"
              className="lg:hidden inline-flex items-center gap-1 text-xs font-semibold text-gold shrink-0"
            >
              View All <ArrowRight size={14} />
            </Link>
          </div>

          <div className="mt-5 sm:mt-10 grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-6">
            {popularProducts.map((item) => (
              <ProductCard
                key={item.id}
                item={item}
                badge={item.badge}
                rating={item.rating}
                added={Boolean(addedIds[item.id])}
                onAdd={handleQuickAdd}
              />
            ))}
          </div>

          {/* Weekend Promo Banner */}
          <div className="mt-8 sm:mt-12 rounded-2xl bg-gradient-to-r from-[#efe3d1] via-[#f6ede0] to-[#e9d7be] border border-gold/30 p-4 sm:p-6 flex items-center justify-between gap-4 shadow-soft">
            <div className="min-w-0">
              <span className="text-[10px] sm:text-xs font-bold tracking-[0.16em] uppercase text-gold">
                Weekend Special · Code SAVE20
              </span>
              <h3 className="font-serif text-2xl sm:text-3xl text-espresso font-bold mt-0.5">
                20% OFF
              </h3>
              <p className="text-xs sm:text-sm text-espresso/75 mt-0.5">
                On all coffee &amp; pastry orders at checkout
              </p>
              <Link
                to="/menu"
                className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-espresso text-cream text-xs font-semibold hover:bg-espresso-light transition-colors"
              >
                Order Now <ArrowRight size={14} />
              </Link>
            </div>
            <div className="relative w-24 h-24 sm:w-32 sm:h-32 shrink-0 rounded-2xl overflow-hidden shadow-md">
              <img
                src="https://images.unsplash.com/photo-1517701550927-30cf4ba1dba5?w=300&h=300&fit=crop"
                alt="Iced Cold Brew Offer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Bakery Corner */}
      <section className="bg-surface py-10 sm:py-16 lg:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-end justify-between gap-4 lg:flex-col lg:items-center lg:text-center lg:max-w-2xl lg:mx-auto">
            <div>
              <div className="hidden lg:block mb-4">
                <PillTag>
                  <Croissant size={14} /> Fresh from the Oven
                </PillTag>
              </div>
              <h2 className="font-serif text-2xl sm:text-4xl lg:text-5xl text-inktone">
                The Bakery Corner
              </h2>
              <p className="mt-1 sm:mt-3 text-muted text-xs sm:text-lg">
                Handcrafted breads, pastries &amp; desserts baked fresh daily
              </p>
            </div>
            <Link
              to="/bakery"
              className="lg:hidden inline-flex items-center gap-1 text-xs font-semibold text-gold shrink-0"
            >
              View All <ArrowRight size={14} />
            </Link>
          </div>

          <div className="mt-5 sm:mt-10 grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-6">
            {bakeryProducts.map((item) => (
              <ProductCard
                key={item.id}
                item={item}
                badge={item.badge}
                rating={item.rating}
                added={Boolean(addedIds[item.id])}
                onAdd={handleQuickAdd}
              />
            ))}
          </div>

          <div className="mt-8 sm:mt-12 text-center hidden sm:block">
            <Link
              to="/bakery"
              className="inline-flex items-center gap-2 px-8 py-4 rounded-full bg-espresso text-offwhite font-semibold hover:bg-espresso-light hover:-translate-y-0.5 transition-all duration-200 shadow-lg"
            >
              Explore the Bakery <ArrowRight size={18} />
            </Link>
          </div>
        </div>
      </section>

      {/* Section 3: Customer Reviews */}
      <section className="bg-cream py-10 sm:py-16 lg:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto">
            <PillTag>Reviews</PillTag>
            <h2 className="mt-4 font-serif text-2xl sm:text-4xl lg:text-5xl text-inktone">
              What Our Customers Say
            </h2>
          </div>

          <div className="mt-6 sm:mt-12 flex md:grid md:grid-cols-3 gap-4 sm:gap-8 overflow-x-auto no-scrollbar snap-x snap-mandatory pb-2">
            {testimonials.map((t) => (
              <div
                key={t.id}
                className="min-w-[270px] sm:min-w-[300px] md:min-w-0 snap-start bg-surface rounded-2xl border border-border p-5 sm:p-8 shadow-soft flex flex-col gap-4"
              >
                <div className="flex items-center justify-between">
                  <div className="flex gap-1">{renderStars(t.rating)}</div>
                  <Quote className="text-gold/30" size={24} />
                </div>
                <p className="text-inktone/80 italic text-sm sm:text-base leading-relaxed">
                  "{t.text}"
                </p>
                <div className="mt-auto flex items-center gap-3 pt-1">
                  <span className="w-10 h-10 rounded-full bg-gold/20 text-gold grid place-items-center font-bold text-sm">
                    {t.name.charAt(0)}
                  </span>
                  <span className="font-serif font-semibold text-inktone">{t.name}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Section 4: CTA Banner */}
      <section className="bg-espresso py-12 sm:py-16 lg:py-24">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <h2 className="font-serif text-3xl sm:text-5xl text-offwhite">
            Ready for the Perfect Cup?
          </h2>
          <p className="mt-3 text-offwhite/70 text-sm sm:text-lg">
            Visit us today or order online for pickup
          </p>
          <div className="mt-7 flex flex-col sm:flex-row gap-3 sm:gap-4 justify-center">
            <Link
              to="/menu"
              className="px-7 py-3.5 rounded-full bg-gold text-espresso-dark font-semibold hover:bg-gold/90 transition-all duration-200 shadow-lg shadow-gold/25"
            >
              View Full Menu
            </Link>
            <Link
              to="/contact"
              className="px-7 py-3.5 rounded-full border border-offwhite/40 text-offwhite font-semibold hover:bg-offwhite/10 transition-all duration-200"
            >
              Find Us
            </Link>
          </div>
        </div>
      </section>
    </>
  );
};

export default Home;
