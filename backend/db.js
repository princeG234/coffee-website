const mongoose = require('mongoose');
const path = require('path');
const fs = require('fs');

const DATA_FILE = process.env.DATA_FILE
  ? path.resolve(process.env.DATA_FILE)
  : path.join(__dirname, 'data.json');
let memoryDataCache = null;

// Local file-based helpers (with in-memory fallback for read-only serverless filesystems)
const readDataFile = () => {
  if (memoryDataCache) return memoryDataCache;
  try {
    if (!fs.existsSync(DATA_FILE)) {
      memoryDataCache = { messages: [], menuItems: [], orders: [], users: [], otps: {} };
      return memoryDataCache;
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    memoryDataCache = {
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      menuItems: Array.isArray(parsed.menuItems) ? parsed.menuItems : [],
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      users: Array.isArray(parsed.users) ? parsed.users : [],
      otps: parsed.otps && typeof parsed.otps === 'object' ? parsed.otps : {},
    };
    return memoryDataCache;
  } catch (err) {
    console.error('[Storage] Error reading data.json:', err.message);
    return { messages: [], menuItems: [], orders: [], users: [], otps: {} };
  }
};

const writeDataFile = (data) => {
  memoryDataCache = data;
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error('[Storage] Error writing data.json (using memory cache):', err.message);
  }
};

// Reset in-memory cache (used by tests when switching DATA_FILE)
const resetMemoryCache = () => {
  memoryDataCache = null;
};

// Mongoose Schemas (MongoDB Atlas)
const orderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true },
  userEmail: { type: String, default: '', index: true },
  customer: {
    name: { type: String, required: true },
    phone: { type: String, required: true },
    email: { type: String, required: true },
  },
  address: {
    house: String,
    area: String,
    city: String,
    state: String,
    pincode: String,
  },
  items: Array,
  payment: Object,
  delivery: Object,
  coupon: Object,
  notes: String,
  subtotal: Number,
  deliveryFee: Number,
  discount: Number,
  gst: Number,
  total: Number,
  status: { type: String, default: 'confirmed' },
  createdAt: { type: Date, default: Date.now },
});

const messageSchema = new mongoose.Schema({
  id: Number,
  name: { type: String, required: true },
  email: { type: String, required: true },
  message: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
});

const menuItemSchema = new mongoose.Schema({
  id: { type: Number, required: true, unique: true },
  name: String,
  desc: String,
  price: Number,
  emoji: String,
  category: String,
  image: String,
  ingredients: [String],
});

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, index: true },
  passwordHash: { type: String, required: true },
  phone: { type: String, default: '' },
  location: { type: String, default: '' },
  memberSince: { type: String, default: '' },
  avatar: { type: String, default: '' },
  role: { type: String, default: 'customer' },
  favorites: { type: Array, default: [] },
  createdAt: { type: Date, default: Date.now },
});

const otpSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, index: true },
  otpHash: { type: String, default: '' },
  expiresAt: { type: Number, default: 0 },
  attempts: { type: Number, default: 0 },
  resetTokenHash: { type: String, default: '' },
  resetExpiresAt: { type: Number, default: 0 },
  updatedAt: { type: Date, default: Date.now },
});

let OrderModel = null;
let MessageModel = null;
let MenuItemModel = null;
let UserModel = null;
let OtpModel = null;
let isMongoConnected = false;
let initPromise = null;

const initDB = async () => {
  if (isMongoConnected) return true;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      console.log('[Database] MONGODB_URI not set. Running with local data.json storage.');
      return false;
    }

    try {
      await mongoose.connect(uri);
      isMongoConnected = true;
      OrderModel = mongoose.models.Order || mongoose.model('Order', orderSchema);
      MessageModel = mongoose.models.Message || mongoose.model('Message', messageSchema);
      MenuItemModel = mongoose.models.MenuItem || mongoose.model('MenuItem', menuItemSchema);
      UserModel = mongoose.models.User || mongoose.model('User', userSchema);
      OtpModel = mongoose.models.Otp || mongoose.model('Otp', otpSchema);
      console.log('🍃 [MongoDB Atlas] Connected successfully to cloud database!');

      // Seed menu items into MongoDB if empty
      const count = await MenuItemModel.countDocuments();
      if (count === 0) {
        const local = readDataFile();
        if (local.menuItems && local.menuItems.length > 0) {
          await MenuItemModel.insertMany(local.menuItems);
          console.log(`🍃 [MongoDB Atlas] Seeded ${local.menuItems.length} menu items from local data.`);
        }
      }
      return true;
    } catch (err) {
      console.error('⚠️ [MongoDB Atlas] Connection failed:', err.message);
      console.log('[Storage] Falling back to local data.json.');
      isMongoConnected = false;
      initPromise = null;
      return false;
    }
  })();

  return initPromise;
};

// Storage API (Works seamlessly with either MongoDB or local file fallback)
const getMenuItems = async (category) => {
  if (isMongoConnected && MenuItemModel) {
    const query = category && category !== 'all' ? { category } : {};
    return await MenuItemModel.find(query).lean();
  }
  const data = readDataFile();
  let items = data.menuItems || [];
  if (category && category !== 'all') {
    items = items.filter((item) => item.category === category);
  }
  return items;
};

const saveOrder = async (order) => {
  if (isMongoConnected && OrderModel) {
    const doc = new OrderModel(order);
    return await doc.save();
  }
  const data = readDataFile();
  if (!data.orders) data.orders = [];
  data.orders.unshift(order);
  writeDataFile(data);
  return order;
};

const getOrders = async ({ limit = 100, skip = 0 } = {}) => {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 200);
  const safeSkip = Math.max(0, Number(skip) || 0);
  if (isMongoConnected && OrderModel) {
    return await OrderModel.find()
      .sort({ createdAt: -1 })
      .skip(safeSkip)
      .limit(safeLimit)
      .lean();
  }
  const data = readDataFile();
  const sorted = [...(data.orders || [])].sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
  );
  return sorted.slice(safeSkip, safeSkip + safeLimit);
};

const getOrdersByEmail = async (email, { limit = 50, skip = 0 } = {}) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return [];
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 100);
  const safeSkip = Math.max(0, Number(skip) || 0);
  if (isMongoConnected && OrderModel) {
    return await OrderModel.find({
      $or: [{ userEmail: normalized }, { 'customer.email': normalized }],
    })
      .sort({ createdAt: -1 })
      .skip(safeSkip)
      .limit(safeLimit)
      .lean();
  }
  const data = readDataFile();
  const filtered = (data.orders || [])
    .filter(
      (o) =>
        String(o.userEmail || '').toLowerCase() === normalized ||
        String(o.customer?.email || '').toLowerCase() === normalized
    )
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return filtered.slice(safeSkip, safeSkip + safeLimit);
};

const saveMessage = async (msg) => {
  if (isMongoConnected && MessageModel) {
    const doc = new MessageModel(msg);
    return await doc.save();
  }
  const data = readDataFile();
  if (!data.messages) data.messages = [];
  data.messages.unshift(msg);
  writeDataFile(data);
  return msg;
};

const getMessages = async ({ limit = 100, skip = 0 } = {}) => {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 200);
  const safeSkip = Math.max(0, Number(skip) || 0);
  if (isMongoConnected && MessageModel) {
    return await MessageModel.find()
      .sort({ createdAt: -1 })
      .skip(safeSkip)
      .limit(safeLimit)
      .lean();
  }
  const data = readDataFile();
  const sorted = [...(data.messages || [])].sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
  );
  return sorted.slice(safeSkip, safeSkip + safeLimit);
};

const updateOrderStatus = async (orderId, status) => {
  if (isMongoConnected && OrderModel) {
    return await OrderModel.findOneAndUpdate(
      { orderId },
      { $set: { status } },
      { new: true }
    ).lean();
  }
  const data = readDataFile();
  if (!Array.isArray(data.orders)) return null;
  const idx = data.orders.findIndex((o) => o.orderId === orderId);
  if (idx === -1) return null;
  data.orders[idx] = { ...data.orders[idx], status };
  writeDataFile(data);
  return data.orders[idx];
};

// User storage helpers
const findUserByEmail = async (email) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;
  if (isMongoConnected && UserModel) {
    return await UserModel.findOne({ email: normalized }).lean();
  }
  const data = readDataFile();
  return (data.users || []).find((u) => u.email === normalized) || null;
};

const createUser = async (userObj) => {
  const normalized = { ...userObj, email: String(userObj.email || '').trim().toLowerCase() };
  if (isMongoConnected && UserModel) {
    const doc = new UserModel(normalized);
    const saved = await doc.save();
    return saved.toObject();
  }
  const data = readDataFile();
  if (!Array.isArray(data.users)) data.users = [];
  data.users.push(normalized);
  writeDataFile(data);
  return normalized;
};

const updateUserByEmail = async (email, updates) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;
  if (isMongoConnected && UserModel) {
    return await UserModel.findOneAndUpdate(
      { email: normalized },
      { $set: updates },
      { new: true }
    ).lean();
  }
  const data = readDataFile();
  if (!Array.isArray(data.users)) return null;
  const idx = data.users.findIndex((u) => u.email === normalized);
  if (idx === -1) return null;
  data.users[idx] = { ...data.users[idx], ...updates };
  writeDataFile(data);
  return data.users[idx];
};

const deleteUserByEmail = async (email) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  if (isMongoConnected && UserModel) {
    const res = await UserModel.deleteOne({ email: normalized });
    return res.deletedCount > 0;
  }
  const data = readDataFile();
  if (!Array.isArray(data.users)) return false;
  const prevLen = data.users.length;
  data.users = data.users.filter((u) => u.email !== normalized);
  if (data.users.length === prevLen) return false;
  writeDataFile(data);
  return true;
};

// Persistent OTP & password-reset token store
const saveOtpRecord = async (email, record) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (isMongoConnected && OtpModel) {
    return await OtpModel.findOneAndUpdate(
      { email: normalized },
      { $set: { ...record, email: normalized, updatedAt: new Date() } },
      { upsert: true, new: true }
    ).lean();
  }
  const data = readDataFile();
  if (!data.otps || typeof data.otps !== 'object') data.otps = {};
  data.otps[normalized] = { ...record, email: normalized, updatedAt: new Date().toISOString() };
  writeDataFile(data);
  return data.otps[normalized];
};

const getOtpRecord = async (email) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;
  if (isMongoConnected && OtpModel) {
    return await OtpModel.findOne({ email: normalized }).lean();
  }
  const data = readDataFile();
  return data.otps?.[normalized] || null;
};

const deleteOtpRecord = async (email) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return;
  if (isMongoConnected && OtpModel) {
    await OtpModel.deleteOne({ email: normalized });
    return;
  }
  const data = readDataFile();
  if (data.otps && data.otps[normalized]) {
    delete data.otps[normalized];
    writeDataFile(data);
  }
};

module.exports = {
  initDB,
  getMenuItems,
  saveOrder,
  getOrders,
  getOrdersByEmail,
  updateOrderStatus,
  saveMessage,
  getMessages,
  findUserByEmail,
  createUser,
  updateUserByEmail,
  deleteUserByEmail,
  saveOtpRecord,
  getOtpRecord,
  deleteOtpRecord,
  readDataFile,
  writeDataFile,
  resetMemoryCache,
};
