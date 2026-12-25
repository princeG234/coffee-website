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
      memoryDataCache = { messages: [], menuItems: [], orders: [] };
      return memoryDataCache;
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    memoryDataCache = JSON.parse(raw);
    return memoryDataCache;
  } catch (err) {
    console.error('[Storage] Error reading data.json:', err.message);
    return { messages: [], menuItems: [], orders: [] };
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

// Mongoose Schemas (MongoDB Atlas)
const orderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true },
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

let OrderModel = null;
let MessageModel = null;
let MenuItemModel = null;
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

const getOrders = async () => {
  if (isMongoConnected && OrderModel) {
    return await OrderModel.find().sort({ createdAt: -1 }).lean();
  }
  const data = readDataFile();
  return data.orders || [];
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

const getMessages = async () => {
  if (isMongoConnected && MessageModel) {
    return await MessageModel.find().sort({ createdAt: -1 }).lean();
  }
  const data = readDataFile();
  return [...(data.messages || [])].sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
  );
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

module.exports = {
  initDB,
  getMenuItems,
  saveOrder,
  getOrders,
  updateOrderStatus,
  saveMessage,
  getMessages,
  readDataFile,
  writeDataFile,
};
