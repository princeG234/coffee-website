import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { FALLBACK_ITEMS } from "../data/menuItems";

const AuthContext = createContext();

// Clean up any legacy client-side auth/user records so credentials never linger in localStorage
try {
  localStorage.removeItem("brewbliss_users");
  localStorage.removeItem("brewbliss_user");
} catch {
  // Ignore
}

const sanitizeFavoritesList = (list) => {
  if (!Array.isArray(list)) return [];
  return list.map((item) => {
    const canonical = FALLBACK_ITEMS.find((f) => f.id === item.id);
    let price =
      typeof item.price === "number"
        ? item.price
        : parseFloat(String(item.price).replace(/[^0-9.-]+/g, ""));
    if (canonical) {
      price = canonical.price;
    } else if (price >= 30) {
      price = Math.round((price / 83) * 100) / 100;
    }
    return {
      ...item,
      price,
      image: canonical?.image || item.image,
      name: canonical?.name || item.name,
      desc: canonical?.desc || item.desc,
    };
  });
};

const apiJson = async (url, options = {}) => {
  const res = await fetch(url, {
    credentials: "include",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });
  const json = await res.json().catch(() => ({}));
  return { res, json };
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [orderHistory, setOrderHistory] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [authReady, setAuthReady] = useState(false);

  const applySessionPayload = useCallback((data) => {
    if (!data?.user) {
      setUser(null);
      setOrderHistory([]);
      setFavorites([]);
      return;
    }
    setUser(data.user);
    setOrderHistory(Array.isArray(data.orderHistory) ? data.orderHistory : []);
    setFavorites(sanitizeFavoritesList(data.favorites || []));
  }, []);

  // Hydrate authenticated session from HttpOnly cookie on load
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { res, json } = await apiJson("/api/auth/me");
        if (active && res.ok && json.success) {
          applySessionPayload(json.data);
        }
      } catch {
        // Offline or unauthenticated
      } finally {
        if (active) setAuthReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [applySessionPayload]);

  const login = async (email, password) => {
    const { res, json } = await apiJson("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: email.trim(), password }),
    });
    if (!res.ok || !json.success) {
      throw new Error(json.message || "Invalid email or password.");
    }
    applySessionPayload(json.data);
    return json.data.user;
  };

  const register = async (name, email, password) => {
    const { res, json } = await apiJson("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name: name.trim(), email: email.trim(), password }),
    });
    if (!res.ok || !json.success) {
      throw new Error(json.message || "Registration failed.");
    }
    applySessionPayload(json.data);
    return json.data.user;
  };

  const updateProfile = async (updates) => {
    if (!user) return null;
    const { res, json } = await apiJson("/api/auth/profile", {
      method: "PATCH",
      body: JSON.stringify(updates),
    });
    if (!res.ok || !json.success) {
      throw new Error(json.message || "Failed to update profile.");
    }
    setUser(json.data.user);
    return json.data.user;
  };

  const resetPassword = async (email, resetToken, newPassword) => {
    const { res, json } = await apiJson("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({
        email: email.trim(),
        resetToken,
        newPassword,
      }),
    });
    if (!res.ok || !json.success) {
      throw new Error(json.message || "Password reset failed.");
    }
    return true;
  };

  const logout = async () => {
    try {
      await apiJson("/api/auth/logout", { method: "POST" });
    } catch {
      // Clear local state regardless
    }
    setUser(null);
    setOrderHistory([]);
    setFavorites([]);
    try {
      localStorage.removeItem("brewbliss_cart");
      sessionStorage.removeItem("brewbliss_cart");
    } catch {
      // Ignore
    }
  };

  const deleteAccount = async () => {
    if (!user) return;
    const { res, json } = await apiJson("/api/auth/me", { method: "DELETE" });
    if (!res.ok || !json.success) {
      throw new Error(json.message || "Failed to delete account.");
    }
    setUser(null);
    setOrderHistory([]);
    setFavorites([]);
  };

  const addOrder = (order) => {
    setOrderHistory((prev) => [order, ...prev]);
  };

  const addFavorite = async (item) => {
    if (!user || !item?.id) return;
    const { res, json } = await apiJson("/api/auth/favorites", {
      method: "POST",
      body: JSON.stringify({ id: item.id }),
    });
    if (res.ok && json.success && Array.isArray(json.data)) {
      setFavorites(sanitizeFavoritesList(json.data));
    }
  };

  const removeFavorite = async (itemId) => {
    if (!user) return;
    const { res, json } = await apiJson(`/api/auth/favorites/${encodeURIComponent(itemId)}`, {
      method: "DELETE",
    });
    if (res.ok && json.success && Array.isArray(json.data)) {
      setFavorites(sanitizeFavoritesList(json.data));
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        login,
        register,
        logout,
        deleteAccount,
        updateProfile,
        resetPassword,
        orderHistory,
        favorites,
        addOrder,
        addFavorite,
        removeFavorite,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};

export default AuthContext;
