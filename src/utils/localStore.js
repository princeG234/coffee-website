const STORAGE_KEY_ORDERS = "brewbliss_orders";
const STORAGE_KEY_MESSAGES = "brewbliss_contact_messages";

/** Strip HTML/script tags and trim user-entered text. */
export const sanitizeText = (str) =>
  typeof str === "string" ? str.replace(/<[^>]*>?/gm, "").trim() : "";

/** Generate a unique BB-XXXXXX order identifier. */
export const generateOrderId = () =>
  "BB-" + Math.random().toString(36).substring(2, 8).toUpperCase();

/** Generate a 6-digit OTP code using Web Crypto when available. */
export const generateOtpCode = () => {
  if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
    const array = new Uint32Array(1);
    window.crypto.getRandomValues(array);
    return String(100000 + (array[0] % 900000));
  }
  return String(Math.floor(100000 + Math.random() * 900000));
};

const readArray = (key) => {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeArray = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
};

export const getLocalOrders = () => readArray(STORAGE_KEY_ORDERS);

export const saveLocalOrder = (order) => {
  const existing = getLocalOrders();
  writeArray(STORAGE_KEY_ORDERS, [order, ...existing]);
  return order;
};

export const updateLocalOrderStatus = (orderId, nextStatus) => {
  const existing = getLocalOrders();
  let updatedOrder = null;
  const next = existing.map((order) => {
    if (order.orderId === orderId) {
      updatedOrder = { ...order, status: nextStatus };
      return updatedOrder;
    }
    return order;
  });
  writeArray(STORAGE_KEY_ORDERS, next);
  return updatedOrder;
};

export const saveLocalMessage = (msg) => {
  const existing = readArray(STORAGE_KEY_MESSAGES);
  writeArray(STORAGE_KEY_MESSAGES, [msg, ...existing]);
  return msg;
};
