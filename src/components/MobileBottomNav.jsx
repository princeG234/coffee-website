import { NavLink } from "react-router-dom";
import { Home, BookOpen, ShoppingBag, Croissant, User } from "lucide-react";
import { useCart } from "../context/CartContext";

const MobileBottomNav = () => {
  const { totalItems } = useCart();

  const tabClass = ({ isActive }) =>
    `flex flex-col items-center justify-center gap-0.5 flex-1 py-1.5 text-[11px] font-medium transition-colors ${
      isActive ? "text-espresso font-semibold" : "text-muted hover:text-espresso"
    }`;

  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-50 bg-surface/95 backdrop-blur-md border-t border-espresso/10 shadow-[0_-8px_24px_rgba(43,26,18,0.08)] px-2 pb-[max(0.35rem,env(safe-area-inset-bottom))] pt-1"
    >
      <div className="flex items-end justify-around max-w-md mx-auto">
        <NavLink to="/" end className={tabClass}>
          {({ isActive }) => (
            <>
              <Home size={20} strokeWidth={isActive ? 2.3 : 1.8} />
              <span>Home</span>
            </>
          )}
        </NavLink>

        <NavLink to="/menu" className={tabClass}>
          {({ isActive }) => (
            <>
              <BookOpen size={20} strokeWidth={isActive ? 2.3 : 1.8} />
              <span>Menu</span>
            </>
          )}
        </NavLink>

        <NavLink
          to="/cart"
          aria-label="Order cart"
          className="relative -mt-4 flex flex-col items-center justify-center flex-1 pb-1"
        >
          {({ isActive }) => (
            <>
              <span
                className={`relative w-12 h-12 rounded-full grid place-items-center shadow-lg transition-transform duration-200 ${
                  isActive
                    ? "bg-gold text-espresso-dark scale-105 shadow-gold/35"
                    : "bg-espresso text-cream shadow-espresso/30"
                }`}
              >
                <ShoppingBag size={21} strokeWidth={2} />
                {totalItems > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[19px] h-[19px] px-1 rounded-full bg-gold text-espresso-dark border-2 border-surface text-[10px] font-bold grid place-items-center">
                    {totalItems}
                  </span>
                )}
              </span>
              <span className="mt-1 text-[11px] font-semibold text-espresso">Order</span>
            </>
          )}
        </NavLink>

        <NavLink to="/bakery" className={tabClass}>
          {({ isActive }) => (
            <>
              <Croissant size={20} strokeWidth={isActive ? 2.3 : 1.8} />
              <span>Bakery</span>
            </>
          )}
        </NavLink>

        <NavLink to="/profile" className={tabClass}>
          {({ isActive }) => (
            <>
              <User size={20} strokeWidth={isActive ? 2.3 : 1.8} />
              <span>Profile</span>
            </>
          )}
        </NavLink>
      </div>
    </nav>
  );
};

export default MobileBottomNav;
