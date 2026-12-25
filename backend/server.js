const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
const nodemailer = require('nodemailer');

// Load environment variables from backend/.env
try {
  require('dotenv').config({ path: path.join(__dirname, '.env') });
} catch {
  // Ignore
}

const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 5000;

// Trust reverse proxy headers (Vercel / Render) for accurate rate limiting
app.set('trust proxy', 1);

// Security Headers & Request Body Limits
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));
const allowedOrigins = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'https://brew-bliss-coffee-henna.vercel.app',
  'https://brew-bliss-coffee-choose-a-plan.vercel.app',
  ...(process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
    : []),
]);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.has(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
}));
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// ===== Security: Rate Limiting & Admin Access Control =====
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: { success: false, message: 'Too many requests. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api', generalLimiter);

// Ensure database is initialized on serverless cold starts
app.use('/api', async (req, res, next) => {
  await db.initDB();
  next();
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { success: false, message: 'Too many OTP requests. Please wait 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const contactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { success: false, message: 'Too many messages sent. Please wait 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Admin Brute-Force Protection Limiter
const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { success: false, message: 'Too many admin login attempts. Please wait 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Order Creation Rate Limiter
const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, message: 'Too many order attempts. Please wait 15 minutes before trying again.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Admin Authentication Middleware (Blocks unauthorized data leak of customer orders & messages)
const requireAdminAuth = (req, res, next) => {
  const adminKeyHeader = req.headers['x-admin-key'];
  const adminKey = typeof adminKeyHeader === 'string' ? adminKeyHeader : '';
  const configuredKey = process.env.ADMIN_SECRET_KEY;

  if (process.env.NODE_ENV === 'production' && !configuredKey) {
    return res.status(503).json({
      success: false,
      message: 'Admin authentication is not configured on the server.',
    });
  }

  const expectedKey = configuredKey || 'brewbliss_secret_admin_2026';
  const providedHash = crypto.createHash('sha256').update(adminKey).digest();
  const expectedHash = crypto.createHash('sha256').update(expectedKey).digest();

  if (!adminKey || !crypto.timingSafeEqual(providedHash, expectedHash)) {
    return res.status(403).json({
      success: false,
      message: 'Access Denied: Valid Admin Secret Key required.',
    });
  }
  next();
};

// Input sanitizer (strips HTML and script tags to prevent XSS)
const sanitizeText = (str) => (typeof str === 'string' ? str.replace(/<[^>]*>?/gm, '').trim() : '');

// ===== Email / OTP configuration =====
// Configure SMTP via backend/.env:
//   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM
const smtpConfigured = Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);

const transporter = smtpConfigured
  ? nodemailer.createTransport({
    service: process.env.SMTP_SERVICE || (process.env.SMTP_HOST ? undefined : 'gmail'),
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT) || 465,
    secure: Number(process.env.SMTP_PORT) === 465 || !process.env.SMTP_PORT,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS ? process.env.SMTP_PASS.replace(/\s+/g, '') : '',
    },
  })
  : null;

// In-memory OTP store: email -> { otp, expiresAt, verified }
const otpStore = new Map();

const generateOtpCode = () => {
  return String(crypto.randomInt(100000, 1000000)); // 6-digit CSPRNG
};

const sendOtpEmail = async (email, otpCode) => {
  if (smtpConfigured && transporter) {
    console.log(`[SMTP] Sending real OTP email to ${email}...`);
    await transporter.sendMail({
      from: process.env.SMTP_FROM || `"Brew Bliss Coffee" <${process.env.SMTP_USER}>`,
      to: email,
      subject: `Your Brew Bliss Password Reset OTP: ${otpCode}`,
      html: `
        <div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:auto;border:1px solid #e5c9a8;border-radius:12px;overflow:hidden">
          <div style="background:#3a2a25;padding:20px;text-align:center">
            <span style="color:#e0b673;font-size:22px;font-weight:bold">☕ Brew Bliss</span>
          </div>
          <div style="padding:28px">
            <h2 style="color:#3a2a25;margin:0 0 12px">Reset Your Password</h2>
            <p style="color:#5a4a42;font-size:15px;line-height:1.6">
              We received a request to reset your password. Use the OTP below to verify your email.
              This code is valid for <strong>10 minutes</strong>.
            </p>
            <div style="background:#f7efe4;border-radius:8px;padding:20px;text-align:center;margin:20px 0">
              <span style="font-size:32px;letter-spacing:8px;font-weight:bold;color:#3a2a25">${otpCode}</span>
            </div>
            <p style="color:#8a7a72;font-size:13px;line-height:1.5">
              If you didn't request this, you can safely ignore this email.
            </p>
          </div>
        </div>
      `,
    });
    console.log(`[SMTP] Real OTP email successfully sent to ${email}!`);
  } else {
    // No SMTP configured — log the OTP so the flow can be tested.
    console.log(`\n[OTP] ${email} -> ${otpCode} (valid 10 min) [SMTP not configured]\n`);
  }
};

// ===== OTP ROUTES =====

// POST /api/auth/request-otp - Generate + send OTP to the given email
app.post('/api/auth/request-otp', otpLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: 'Invalid email address' });
    }

    const otpCode = generateOtpCode();
    otpStore.set(email.toLowerCase(), {
      otp: otpCode,
      expiresAt: Date.now() + 10 * 60 * 1000, // 10 minutes
      verified: false,
    });

    try {
      await sendOtpEmail(email, otpCode);
    } catch (err) {
      console.error('Failed to send OTP email:', err.message);
      return res.status(500).json({ success: false, message: 'Failed to send OTP email: ' + err.message });
    }

    const isProd = process.env.NODE_ENV === 'production';
    const shouldExposeDemoOtp = !smtpConfigured && !isProd;

    res.json({
      success: true,
      message: smtpConfigured
        ? 'Real OTP email dispatched to your inbox!'
        : 'OTP generated. Please check server console or local logs.',
      ...(shouldExposeDemoOtp ? { demoOtp: otpCode } : {}),
      isRealEmailSent: smtpConfigured,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/verify-otp - Verify the OTP for an email
app.post('/api/auth/verify-otp', otpLimiter, (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ success: false, message: 'Email and OTP are required' });
    }

    const record = otpStore.get(email.toLowerCase());
    if (!record) {
      return res.status(400).json({ success: false, message: 'No OTP was requested for this email' });
    }
    if (record.expiresAt < Date.now()) {
      otpStore.delete(email.toLowerCase());
      return res.status(400).json({ success: false, message: 'OTP has expired. Please request a new one.' });
    }
    if (record.otp !== String(otp).trim()) {
      return res.status(400).json({ success: false, message: 'Incorrect OTP. Please try again.' });
    }

    record.verified = true;
    res.json({ success: true, message: 'OTP verified successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ===== API Routes =====

// GET /api/menu - Get all menu items (MongoDB Atlas with fallback)
app.get('/api/menu', async (req, res) => {
  try {
    const { category } = req.query;
    const items = await db.getMenuItems(category);
    res.json({ success: true, data: items });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/contact - Submit contact form (with rate limiting & sanitization)
app.post('/api/contact', contactLimiter, async (req, res) => {
  try {
    const { name, email, message } = req.body;

    // Validation
    if (!name || !email || !message) {
      return res.status(400).json({
        success: false,
        message: 'All fields are required'
      });
    }

    // Basic email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid email format'
      });
    }

    const newMessage = {
      id: Date.now(),
      name: sanitizeText(name),
      email: sanitizeText(email).toLowerCase(),
      message: sanitizeText(message),
      createdAt: new Date().toISOString()
    };

    const saved = await db.saveMessage(newMessage);

    res.status(201).json({
      success: true,
      message: 'Message sent successfully!',
      data: saved
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/messages - Get all contact messages (Protected with Admin Auth & Rate Limiting)
app.get('/api/messages', adminLimiter, requireAdminAuth, async (req, res) => {
  try {
    const messages = await db.getMessages();
    res.json({ success: true, data: messages });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Helper: Generate a friendly order ID like BB-7K2M9X
const generateOrderId = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `BB-${code}`;
};

// POST /api/orders - Place a new order with Server-Side Price Verification
app.post('/api/orders', orderLimiter, async (req, res) => {
  try {
    const {
      customer,
      address,
      items,
      payment,
      delivery,
      coupon,
      notes,
      total
    } = req.body;

    // Validation
    if (!items || !items.length) {
      return res.status(400).json({
        success: false,
        message: 'Order must contain at least one item'
      });
    }
    if (!customer || !customer.name || !customer.phone) {
      return res.status(400).json({
        success: false,
        message: 'Customer name and phone are required'
      });
    }
    if (!address || !address.house || !address.area || !address.city || !address.state || !address.pincode) {
      return res.status(400).json({
        success: false,
        message: 'Complete delivery address is required'
      });
    }
    const ALLOWED_PAYMENT_METHODS = ['cod', 'upi', 'card', 'netbanking', 'wallet'];
    if (!payment || typeof payment.method !== 'string' || !ALLOWED_PAYMENT_METHODS.includes(payment.method.toLowerCase())) {
      return res.status(400).json({
        success: false,
        message: 'Valid payment method is required'
      });
    }

    // SERVER-SIDE PRICE RECALCULATION & VALIDATION (Zero-Trust Security)
    const menuCatalog = await db.getMenuItems('all');
    let calculatedSubtotal = 0;
    const verifiedItems = [];

    for (const item of items) {
      const dbItem = menuCatalog.find((m) => m.id === item.id);
      if (!dbItem) {
        return res.status(400).json({ success: false, message: `Invalid item with ID ${item.id}` });
      }
      // Convert to INR canonical price
      const unitPrice = dbItem.price < 30 ? Math.round(dbItem.price * 83 * 100) / 100 : dbItem.price;
      const quantity = Math.max(1, Number(item.quantity) || 1);
      calculatedSubtotal += unitPrice * quantity;
      verifiedItems.push({
        id: dbItem.id,
        name: dbItem.name,
        desc: dbItem.desc,
        price: unitPrice,
        emoji: dbItem.emoji,
        image: dbItem.image,
        quantity,
        selectedIngredients: Array.isArray(item.selectedIngredients) ? item.selectedIngredients : [],
      });
    }
    calculatedSubtotal = Math.round(calculatedSubtotal * 100) / 100;

    // Verify Coupon Server-Side
    let calculatedDiscount = 0;
    const couponCode = coupon?.code ? String(coupon.code).trim().toUpperCase() : null;
    const VALID_COUPONS = {
      FREESHIP: { discount: 'freeship' },
      SAVE10: { discount: 0.10 },
      SAVE20: { discount: 0.20 },
      FLAT50: { discount: 50 },
      BLISS50: { discount: 50 },
    };
    if (couponCode && VALID_COUPONS[couponCode]) {
      const c = VALID_COUPONS[couponCode];
      if (c.discount === 'freeship') {
        calculatedDiscount = 0;
      } else if (c.discount > 0 && c.discount < 1) {
        calculatedDiscount = Math.round(calculatedSubtotal * c.discount * 100) / 100;
      } else {
        calculatedDiscount = Math.min(c.discount, calculatedSubtotal);
      }
    }

    // Verify Delivery Fee Server-Side
    const isExpress = delivery?.type === 'express';
    const baseDeliveryFee = isExpress ? 120 : 40;
    const calculatedDeliveryFee = couponCode === 'FREESHIP' ? 0 : baseDeliveryFee;

    // Verify GST (8%) Server-Side
    const calculatedGst = Math.round(calculatedSubtotal * 0.08 * 100) / 100;

    // Authoritative Server Total
    const calculatedTotal = Math.round((calculatedSubtotal + calculatedDeliveryFee - calculatedDiscount + calculatedGst) * 100) / 100;

    // Anti-Tampering Check: Client total cannot be lower than authoritative server calculation
    if (typeof total === 'number' && Math.abs(total - calculatedTotal) > 3) {
      return res.status(400).json({
        success: false,
        message: `Security Alert: Price mismatch detected. Authoritative total is ₹${calculatedTotal}. Order rejected.`,
      });
    }

    const normalizedMethod = payment.method.toLowerCase();
    const safePayment = { method: normalizedMethod };
    if (normalizedMethod === 'card' && payment.details && typeof payment.details === 'object') {
      const cardNumber = typeof payment.details.number === 'string' ? payment.details.number : '';
      const last4Raw = typeof payment.details.last4 === 'string' ? payment.details.last4 : '';
      safePayment.details = {
        last4: sanitizeText(last4Raw || (cardNumber ? cardNumber.replace(/\s/g, '').slice(-4) : '')).slice(-4),
        name: sanitizeText(payment.details.name || ''),
      };
    } else if (normalizedMethod === 'upi') {
      if (payment.details && typeof payment.details === 'object') {
        safePayment.details = {
          mode: sanitizeText(payment.details.mode || 'UPI'),
          upiId: sanitizeText(payment.details.upiId || ''),
          utr: sanitizeText(payment.details.utr || ''),
        };
      } else if (typeof payment.details === 'string') {
        safePayment.details = sanitizeText(payment.details);
      }
    } else if (typeof payment.details === 'string') {
      safePayment.details = sanitizeText(payment.details);
    }

    const cleanDelivery = delivery && typeof delivery === 'object'
      ? {
          type: sanitizeText(delivery.type || 'standard'),
          label: sanitizeText(delivery.label || (isExpress ? 'Express Delivery' : 'Standard Delivery')),
          expectedDate: sanitizeText(delivery.expectedDate || ''),
          slot: sanitizeText(delivery.slot || ''),
          fee: calculatedDeliveryFee,
        }
      : sanitizeText(delivery || 'standard');

    const cleanCustomer = {
      name: sanitizeText(customer.name),
      phone: sanitizeText(customer.phone),
      email: sanitizeText(customer.email).toLowerCase(),
    };

    const cleanAddress = {
      house: sanitizeText(address.house),
      area: sanitizeText(address.area),
      city: sanitizeText(address.city),
      state: sanitizeText(address.state),
      pincode: sanitizeText(address.pincode),
    };

    const newOrder = {
      orderId: generateOrderId(),
      customer: cleanCustomer,
      address: cleanAddress,
      items: verifiedItems,
      payment: safePayment,
      delivery: cleanDelivery,
      coupon: couponCode ? { code: couponCode } : null,
      notes: sanitizeText(notes || ''),
      subtotal: calculatedSubtotal,
      deliveryFee: calculatedDeliveryFee,
      discount: calculatedDiscount,
      gst: calculatedGst,
      total: calculatedTotal,
      status: 'confirmed',
      createdAt: new Date().toISOString()
    };

    const savedOrder = await db.saveOrder(newOrder);

    res.status(201).json({
      success: true,
      message: 'Order placed successfully!',
      data: savedOrder
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/orders - Get all orders (Protected with Admin Auth & Rate Limiting)
app.get('/api/orders', adminLimiter, requireAdminAuth, async (req, res) => {
  try {
    const orders = await db.getOrders();
    res.json({ success: true, data: orders });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PATCH /api/orders/:orderId/status - Update order status (Admin only)
const ALLOWED_ORDER_STATUSES = ['confirmed', 'processing', 'on the way', 'delivered', 'cancelled'];
app.patch('/api/orders/:orderId/status', adminLimiter, requireAdminAuth, async (req, res) => {
  try {
    const { orderId } = req.params;
    const status = typeof req.body?.status === 'string' ? req.body.status.trim().toLowerCase() : '';
    if (!ALLOWED_ORDER_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Allowed values: ${ALLOWED_ORDER_STATUSES.join(', ')}`,
      });
    }
    const updated = await db.updateOrderStatus(orderId, status);
    if (!updated) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    res.json({ success: true, data: updated });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Root & Health check
app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'Brew Bliss API' });
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Initialize storage then start server when run directly
const startServer = async () => {
  await db.initDB();
  app.listen(PORT, () => {
    console.log(`\n☕ Brew Bliss Backend Server`);
    console.log(`   Server running on http://localhost:${PORT}`);
    console.log(`   API: http://localhost:${PORT}/api`);
    console.log(`   Menu: http://localhost:${PORT}/api/menu`);
    console.log(`   Health: http://localhost:${PORT}/api/health\n`);
  });
};

if (require.main === module) {
  startServer();
}

module.exports = app;

