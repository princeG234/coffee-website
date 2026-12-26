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

// Ephemeral per-process fallback used ONLY in local dev/test when SESSION_SECRET is unset.
const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');
const USER_SESSION_COOKIE = 'bb_session';
const ADMIN_SESSION_COOKIE = 'bb_admin';
const USER_SESSION_TTL_SEC = 7 * 24 * 60 * 60;
const ADMIN_SESSION_TTL_SEC = 8 * 60 * 60;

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
  credentials: true,
}));
app.use(express.json({ limit: '250kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// ===== Rate Limiters =====
const createLimiter = (max, message) => rateLimit({
  windowMs: 15 * 60 * 1000,
  max,
  message: { success: false, message },
  standardHeaders: true,
  legacyHeaders: false,
});

const generalLimiter = createLimiter(300, 'Too many requests. Please slow down.');
const authLimiter = createLimiter(25, 'Too many authentication attempts. Please wait 15 minutes.');
const otpLimiter = createLimiter(10, 'Too many OTP requests. Please wait 15 minutes.');
const contactLimiter = createLimiter(10, 'Too many messages sent. Please wait 15 minutes.');
const adminLimiter = createLimiter(30, 'Too many admin login attempts. Please wait 15 minutes.');
const orderLimiter = createLimiter(20, 'Too many order attempts. Please wait 15 minutes before trying again.');

app.use('/api', generalLimiter);

// Ensure database is initialized on serverless cold starts
app.use('/api', async (req, res, next) => {
  await db.initDB();
  next();
});

// ===== Cryptographic & Sanitization Helpers =====
const sanitizeText = (str, maxLen = 1000) => {
  if (typeof str !== 'string') return '';
  return str.replace(/<[^>]*>?/gm, '').trim().slice(0, maxLen);
};

const hashSha256 = (value) =>
  crypto.createHash('sha256').update(String(value)).digest('hex');

const timingSafeEqualHex = (hexA, hexB) => {
  if (typeof hexA !== 'string' || typeof hexB !== 'string' || hexA.length !== hexB.length || !hexA) {
    return false;
  }
  const bufA = Buffer.from(hexA, 'hex');
  const bufB = Buffer.from(hexB, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

const hashPassword = (password) => {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
};

const verifyPassword = (password, storedHash) => {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt:')) {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, originalHex] = parts;
  const derivedHex = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return timingSafeEqualHex(derivedHex, originalHex);
};

const getSessionSecret = () => {
  const configured = process.env.SESSION_SECRET || process.env.ADMIN_SECRET_KEY;
  if (configured) return configured;
  if (process.env.NODE_ENV === 'production') return null;
  return EPHEMERAL_DEV_SECRET;
};

const signToken = (payload, secret, ttlSeconds) => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const body = Buffer.from(
    JSON.stringify({ ...payload, iat: nowSec, exp: nowSec + ttlSeconds })
  ).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
};

const verifyToken = (token, secret) => {
  if (typeof token !== 'string' || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
};

const parseCookies = (req) => {
  const result = Object.create(null);
  const header = req.headers.cookie;
  if (!header || typeof header !== 'string') return result;
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key && key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
};

const setCookie = (res, req, name, value, maxAgeSec) => {
  const isHttps =
    process.env.NODE_ENV === 'production' ||
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https';
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (isHttps) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
};

const toPublicUser = (u) => {
  if (!u) return null;
  return {
    name: u.name,
    email: u.email,
    phone: u.phone || '',
    location: u.location || '',
    memberSince: u.memberSince || '',
    avatar: u.avatar || '',
  };
};

const formatClientOrders = (orders) =>
  (orders || []).map((o) => ({
    id: o.orderId,
    orderId: o.orderId,
    items: Array.isArray(o.items) ? o.items.map((i) => i.name) : [],
    total: o.total,
    date: o.createdAt ? new Date(o.createdAt).toLocaleDateString('en-IN') : '',
    status: o.status || 'confirmed',
  }));

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_DIGITS_REGEX = /^[6-9]\d{9}$/;
const PINCODE_REGEX = /^\d{6}$/;
const AVATAR_DATA_URL_REGEX = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

const sendServerError = (res, context, err) => {
  console.error(`[Error] ${context}:`, err.message);
  return res.status(500).json({
    success: false,
    message: process.env.NODE_ENV === 'production' ? 'Internal server error.' : err.message,
  });
};

// ===== Authentication Middlewares =====
const requireAuth = async (req, res, next) => {
  const secret = getSessionSecret();
  if (!secret) {
    return res.status(503).json({
      success: false,
      message: 'Authentication is not configured on the server.',
    });
  }
  const cookies = parseCookies(req);
  const bearer = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7).trim()
    : '';
  const token = cookies[USER_SESSION_COOKIE] || bearer;
  const payload = verifyToken(token, secret);
  if (!payload || payload.scope !== 'user' || !payload.email) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required. Please sign in.',
    });
  }
  const user = await db.findUserByEmail(payload.email);
  if (!user) {
    return res.status(401).json({
      success: false,
      message: 'Session invalid. Please sign in again.',
    });
  }
  req.authUser = user;
  next();
};

const requireAdminAuth = (req, res, next) => {
  const configuredKey = process.env.ADMIN_SECRET_KEY;
  if (!configuredKey) {
    return res.status(503).json({
      success: false,
      message: 'Admin authentication is not configured on the server.',
    });
  }

  // Allow signed HttpOnly admin session cookie
  const secret = getSessionSecret();
  const cookies = parseCookies(req);
  const adminToken = cookies[ADMIN_SESSION_COOKIE];
  if (secret && adminToken) {
    const payload = verifyToken(adminToken, secret);
    if (payload && payload.scope === 'admin') {
      return next();
    }
  }

  // Allow explicit X-Admin-Key header for API clients
  const adminKeyHeader = req.headers['x-admin-key'];
  const adminKey = typeof adminKeyHeader === 'string' ? adminKeyHeader : '';
  if (adminKey && timingSafeEqualHex(hashSha256(adminKey), hashSha256(configuredKey))) {
    return next();
  }

  return res.status(403).json({
    success: false,
    message: 'Access Denied: Valid Admin authentication required.',
  });
};

// ===== Email / OTP configuration =====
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

const generateOtpCode = () => String(crypto.randomInt(100000, 1000000));

const sendOtpEmail = async (email, otpCode) => {
  if (smtpConfigured && transporter) {
    await transporter.sendMail({
      from: process.env.SMTP_FROM || `"Brew Bliss Coffee" <${process.env.SMTP_USER}>`,
      to: email,
      subject: `Your Brew Bliss Password Reset OTP: ${otpCode}`,
      html: `
        <div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:auto;border:1px solid #e5c9a8;border-radius:12px;overflow:hidden">
          <div style="background:#3a2a25;padding:20px;text-align:center">
            <span style="color:#e0b673;font-size:22px;font-weight:bold">Brew Bliss</span>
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
  } else {
    console.log(`[OTP] ${email} -> ${otpCode} (valid 10 min) [SMTP not configured]`);
  }
};

// ===== AUTH & USER SESSION ROUTES =====

app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const secret = getSessionSecret();
    if (!secret) {
      return res.status(503).json({ success: false, message: 'Server session secret not configured.' });
    }
    const name = sanitizeText(req.body?.name, 80);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!name) {
      return res.status(400).json({ success: false, message: 'Name is required.' });
    }
    if (!email || !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ success: false, message: 'Invalid email format.' });
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ success: false, message: 'Password must be between 6 and 128 characters.' });
    }

    const existing = await db.findUserByEmail(email);
    if (existing) {
      return res.status(409).json({ success: false, message: 'An account with this email already exists.' });
    }

    const memberSince = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long' });
    const avatar = name
      .split(/\s+/)
      .filter(Boolean)
      .map((n) => n.charAt(0))
      .join('')
      .toUpperCase()
      .slice(0, 2) || 'U';

    const created = await db.createUser({
      name,
      email,
      passwordHash: hashPassword(password),
      phone: '',
      location: '',
      memberSince,
      avatar,
      role: 'customer',
      favorites: [],
      createdAt: new Date().toISOString(),
    });

    const token = signToken({ scope: 'user', email: created.email }, secret, USER_SESSION_TTL_SEC);
    setCookie(res, req, USER_SESSION_COOKIE, token, USER_SESSION_TTL_SEC);

    return res.status(201).json({
      success: true,
      data: {
        user: toPublicUser(created),
        orderHistory: [],
        favorites: [],
      },
    });
  } catch (error) {
    return sendServerError(res, 'POST /api/auth/register', error);
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const secret = getSessionSecret();
    if (!secret) {
      return res.status(503).json({ success: false, message: 'Server session secret not configured.' });
    }
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required.' });
    }

    const user = await db.findUserByEmail(email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    const token = signToken({ scope: 'user', email: user.email }, secret, USER_SESSION_TTL_SEC);
    setCookie(res, req, USER_SESSION_COOKIE, token, USER_SESSION_TTL_SEC);

    const orders = await db.getOrdersByEmail(user.email);
    return res.json({
      success: true,
      data: {
        user: toPublicUser(user),
        orderHistory: formatClientOrders(orders),
        favorites: Array.isArray(user.favorites) ? user.favorites : [],
      },
    });
  } catch (error) {
    return sendServerError(res, 'POST /api/auth/login', error);
  }
});

app.post('/api/auth/logout', (req, res) => {
  setCookie(res, req, USER_SESSION_COOKIE, '', 0);
  res.json({ success: true, message: 'Logged out successfully.' });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const orders = await db.getOrdersByEmail(req.authUser.email);
    return res.json({
      success: true,
      data: {
        user: toPublicUser(req.authUser),
        orderHistory: formatClientOrders(orders),
        favorites: Array.isArray(req.authUser.favorites) ? req.authUser.favorites : [],
      },
    });
  } catch (error) {
    return sendServerError(res, 'GET /api/auth/me', error);
  }
});

app.patch('/api/auth/profile', requireAuth, async (req, res) => {
  try {
    const updates = {};
    if (typeof req.body?.name === 'string') {
      const cleanName = sanitizeText(req.body.name, 80);
      if (!cleanName) {
        return res.status(400).json({ success: false, message: 'Name cannot be empty.' });
      }
      updates.name = cleanName;
      if (!req.body?.avatar && !(req.authUser.avatar || '').startsWith('data:')) {
        updates.avatar = cleanName
          .split(/\s+/)
          .filter(Boolean)
          .map((n) => n.charAt(0))
          .join('')
          .toUpperCase()
          .slice(0, 2);
      }
    }
    if (typeof req.body?.phone === 'string') {
      const digits = req.body.phone.replace(/\D/g, '');
      if (digits && !PHONE_DIGITS_REGEX.test(digits)) {
        return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Indian mobile number.' });
      }
      updates.phone = digits;
    }
    if (typeof req.body?.location === 'string') {
      updates.location = sanitizeText(req.body.location, 250);
    }
    if (typeof req.body?.avatar === 'string') {
      const avatarVal = req.body.avatar.trim();
      if (avatarVal.length > 200000 || !AVATAR_DATA_URL_REGEX.test(avatarVal)) {
        return res.status(400).json({ success: false, message: 'Invalid avatar image format or size.' });
      }
      updates.avatar = avatarVal;
    }

    const updated = await db.updateUserByEmail(req.authUser.email, updates);
    return res.json({ success: true, data: { user: toPublicUser(updated) } });
  } catch (error) {
    return sendServerError(res, 'PATCH /api/auth/profile', error);
  }
});

app.delete('/api/auth/me', requireAuth, async (req, res) => {
  try {
    await db.deleteUserByEmail(req.authUser.email);
    setCookie(res, req, USER_SESSION_COOKIE, '', 0);
    return res.json({ success: true, message: 'Account deleted successfully.' });
  } catch (error) {
    return sendServerError(res, 'DELETE /api/auth/me', error);
  }
});

app.post('/api/auth/favorites', requireAuth, async (req, res) => {
  try {
    const itemId = Number(req.body?.id);
    const catalog = await db.getMenuItems('all');
    const canonical = catalog.find((m) => m.id === itemId);
    if (!canonical) {
      return res.status(400).json({ success: false, message: 'Invalid menu item ID.' });
    }
    const existingFavs = Array.isArray(req.authUser.favorites) ? req.authUser.favorites : [];
    if (existingFavs.some((f) => f.id === canonical.id)) {
      return res.json({ success: true, data: existingFavs });
    }
    const nextFavs = [
      ...existingFavs,
      {
        id: canonical.id,
        name: canonical.name,
        desc: canonical.desc,
        price: canonical.price,
        emoji: canonical.emoji,
        image: canonical.image,
        category: canonical.category,
        addedAt: new Date().toISOString(),
      },
    ];
    await db.updateUserByEmail(req.authUser.email, { favorites: nextFavs });
    return res.json({ success: true, data: nextFavs });
  } catch (error) {
    return sendServerError(res, 'POST /api/auth/favorites', error);
  }
});

app.delete('/api/auth/favorites/:itemId', requireAuth, async (req, res) => {
  try {
    const itemId = Number(req.params.itemId);
    const existingFavs = Array.isArray(req.authUser.favorites) ? req.authUser.favorites : [];
    const nextFavs = existingFavs.filter((f) => f.id !== itemId);
    await db.updateUserByEmail(req.authUser.email, { favorites: nextFavs });
    return res.json({ success: true, data: nextFavs });
  } catch (error) {
    return sendServerError(res, 'DELETE /api/auth/favorites/:itemId', error);
  }
});

// ===== OTP & PASSWORD RESET ROUTES =====

app.post('/api/auth/request-otp', otpLimiter, async (req, res) => {
  try {
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    if (!email || !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ success: false, message: 'Invalid email address' });
    }

    const user = await db.findUserByEmail(email);
    const isProd = process.env.NODE_ENV === 'production';

    if (!user) {
      // Do not enumerate accounts; return generic success response
      return res.json({
        success: true,
        message: smtpConfigured
          ? 'If an account matches this email, an OTP has been dispatched.'
          : 'If an account matches this email, an OTP has been generated.',
        isRealEmailSent: smtpConfigured,
      });
    }

    const otpCode = generateOtpCode();
    await db.saveOtpRecord(email, {
      otpHash: hashSha256(otpCode),
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
      resetTokenHash: '',
      resetExpiresAt: 0,
    });

    try {
      await sendOtpEmail(email, otpCode);
    } catch (err) {
      console.error('Failed to send OTP email:', err.message);
      return res.status(500).json({ success: false, message: 'Failed to send OTP email.' });
    }

    const shouldExposeDemoOtp = !smtpConfigured && !isProd;
    return res.json({
      success: true,
      message: smtpConfigured
        ? 'If an account matches this email, an OTP has been dispatched.'
        : 'OTP generated. Please check server logs or use the local verification code.',
      ...(shouldExposeDemoOtp ? { demoOtp: otpCode } : {}),
      isRealEmailSent: smtpConfigured,
    });
  } catch (error) {
    return sendServerError(res, 'POST /api/auth/request-otp', error);
  }
});

app.post('/api/auth/verify-otp', otpLimiter, async (req, res) => {
  try {
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const otp = typeof req.body?.otp === 'string' || typeof req.body?.otp === 'number'
      ? String(req.body.otp).trim()
      : '';
    if (!email || !otp) {
      return res.status(400).json({ success: false, message: 'Email and OTP are required' });
    }

    const record = await db.getOtpRecord(email);
    if (!record || !record.otpHash) {
      return res.status(400).json({ success: false, message: 'No active OTP found. Please request a new one.' });
    }
    if (record.expiresAt < Date.now()) {
      await db.deleteOtpRecord(email);
      return res.status(400).json({ success: false, message: 'OTP has expired. Please request a new one.' });
    }
    if ((record.attempts || 0) >= 5) {
      await db.deleteOtpRecord(email);
      return res.status(429).json({ success: false, message: 'Too many incorrect OTP attempts. Please request a new OTP.' });
    }

    if (!timingSafeEqualHex(hashSha256(otp), record.otpHash)) {
      const nextAttempts = (record.attempts || 0) + 1;
      if (nextAttempts >= 5) {
        await db.deleteOtpRecord(email);
        return res.status(429).json({ success: false, message: 'Too many incorrect OTP attempts. Please request a new OTP.' });
      }
      await db.saveOtpRecord(email, { ...record, attempts: nextAttempts });
      return res.status(400).json({ success: false, message: 'Incorrect OTP. Please try again.' });
    }

    // Single-use OTP consumed; issue one-time reset token valid for 10 min
    const resetToken = crypto.randomBytes(32).toString('hex');
    await db.saveOtpRecord(email, {
      otpHash: '',
      expiresAt: 0,
      attempts: 0,
      resetTokenHash: hashSha256(resetToken),
      resetExpiresAt: Date.now() + 10 * 60 * 1000,
    });

    return res.json({
      success: true,
      message: 'OTP verified successfully',
      resetToken,
    });
  } catch (error) {
    return sendServerError(res, 'POST /api/auth/verify-otp', error);
  }
});

app.post('/api/auth/reset-password', otpLimiter, async (req, res) => {
  try {
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const resetToken = typeof req.body?.resetToken === 'string' ? req.body.resetToken.trim() : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!email || !resetToken || !newPassword) {
      return res.status(400).json({ success: false, message: 'Email, reset token, and new password are required.' });
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      return res.status(400).json({ success: false, message: 'Password must be between 6 and 128 characters.' });
    }

    const record = await db.getOtpRecord(email);
    if (
      !record ||
      !record.resetTokenHash ||
      record.resetExpiresAt < Date.now() ||
      !timingSafeEqualHex(hashSha256(resetToken), record.resetTokenHash)
    ) {
      return res.status(403).json({ success: false, message: 'Invalid or expired password reset token.' });
    }

    const updated = await db.updateUserByEmail(email, { passwordHash: hashPassword(newPassword) });
    if (!updated) {
      return res.status(404).json({ success: false, message: 'User account not found.' });
    }

    // Consume reset token immediately
    await db.deleteOtpRecord(email);

    return res.json({ success: true, message: 'Password reset successfully. Please sign in.' });
  } catch (error) {
    return sendServerError(res, 'POST /api/auth/reset-password', error);
  }
});

// ===== ADMIN SESSION ROUTES =====

app.post('/api/admin/login', adminLimiter, (req, res) => {
  const configuredKey = process.env.ADMIN_SECRET_KEY;
  if (!configuredKey) {
    return res.status(503).json({
      success: false,
      message: 'Admin authentication is not configured on the server.',
    });
  }
  const secret = getSessionSecret();
  if (!secret) {
    return res.status(503).json({
      success: false,
      message: 'Session secret is not configured on the server.',
    });
  }

  const key = typeof req.body?.key === 'string' ? req.body.key : '';
  if (!key || !timingSafeEqualHex(hashSha256(key), hashSha256(configuredKey))) {
    return res.status(403).json({
      success: false,
      message: 'Invalid Admin Secret Key. Access denied.',
    });
  }

  const token = signToken({ scope: 'admin' }, secret, ADMIN_SESSION_TTL_SEC);
  setCookie(res, req, ADMIN_SESSION_COOKIE, token, ADMIN_SESSION_TTL_SEC);
  return res.json({ success: true, message: 'Admin authenticated.' });
});

app.post('/api/admin/logout', (req, res) => {
  setCookie(res, req, ADMIN_SESSION_COOKIE, '', 0);
  res.json({ success: true, message: 'Admin session locked.' });
});

app.get('/api/admin/session', adminLimiter, requireAdminAuth, (req, res) => {
  res.json({ success: true, authenticated: true });
});

// ===== MENU, CONTACT & ORDER ROUTES =====

app.get('/api/menu', async (req, res) => {
  try {
    const category = typeof req.query?.category === 'string' ? sanitizeText(req.query.category, 40) : undefined;
    const items = await db.getMenuItems(category);
    return res.json({ success: true, data: items });
  } catch (error) {
    return sendServerError(res, 'GET /api/menu', error);
  }
});

app.post('/api/contact', contactLimiter, async (req, res) => {
  try {
    const name = sanitizeText(req.body?.name, 100);
    const email = sanitizeText(req.body?.email, 160).toLowerCase();
    const message = sanitizeText(req.body?.message, 2000);

    if (!name || !email || !message) {
      return res.status(400).json({ success: false, message: 'All fields are required' });
    }
    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({ success: false, message: 'Invalid email format' });
    }

    const newMessage = {
      id: Date.now(),
      name,
      email,
      message,
      createdAt: new Date().toISOString(),
    };

    const saved = await db.saveMessage(newMessage);
    return res.status(201).json({
      success: true,
      message: 'Message sent successfully!',
      data: saved,
    });
  } catch (error) {
    return sendServerError(res, 'POST /api/contact', error);
  }
});

app.get('/api/messages', adminLimiter, requireAdminAuth, async (req, res) => {
  try {
    const limit = Math.min(Math.max(1, Number(req.query?.limit) || 100), 200);
    const page = Math.max(1, Number(req.query?.page) || 1);
    const skip = (page - 1) * limit;
    const messages = await db.getMessages({ limit, skip });
    return res.json({ success: true, data: messages, pagination: { page, limit } });
  } catch (error) {
    return sendServerError(res, 'GET /api/messages', error);
  }
});

// CSPRNG Order ID generator
const generateOrderId = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += chars.charAt(crypto.randomInt(0, chars.length));
  }
  return `BB-${code}`;
};

app.post('/api/orders', orderLimiter, requireAuth, async (req, res) => {
  try {
    const {
      customer,
      address,
      items,
      payment,
      delivery,
      coupon,
      notes,
      total,
    } = req.body;

    if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
      return res.status(400).json({
        success: false,
        message: 'Order must contain between 1 and 50 items',
      });
    }

    const cleanName = sanitizeText(customer?.name, 100);
    const cleanPhone = String(customer?.phone || '').replace(/\D/g, '');
    if (!cleanName || !PHONE_DIGITS_REGEX.test(cleanPhone)) {
      return res.status(400).json({
        success: false,
        message: 'Valid customer name and 10-digit mobile number are required',
      });
    }

    const cleanHouse = sanitizeText(address?.house, 150);
    const cleanArea = sanitizeText(address?.area, 150);
    const cleanCity = sanitizeText(address?.city, 80);
    const cleanState = sanitizeText(address?.state, 80);
    const cleanPincode = String(address?.pincode || '').trim();
    if (!cleanHouse || !cleanArea || !cleanCity || !cleanState || !PINCODE_REGEX.test(cleanPincode)) {
      return res.status(400).json({
        success: false,
        message: 'Complete delivery address and 6-digit pincode are required',
      });
    }

    const ALLOWED_PAYMENT_METHODS = ['cod', 'upi', 'card', 'netbanking', 'wallet'];
    if (!payment || typeof payment.method !== 'string' || !ALLOWED_PAYMENT_METHODS.includes(payment.method.toLowerCase())) {
      return res.status(400).json({
        success: false,
        message: 'Valid payment method is required',
      });
    }

    // SERVER-SIDE PRICE RECALCULATION & VALIDATION (Zero-Trust Security)
    const menuCatalog = await db.getMenuItems('all');
    let calculatedSubtotal = 0;
    const verifiedItems = [];

    for (const item of items) {
      const dbItem = menuCatalog.find((m) => m.id === Number(item?.id));
      if (!dbItem) {
        return res.status(400).json({ success: false, message: `Invalid item with ID ${item?.id}` });
      }
      const unitPrice = dbItem.price < 30 ? Math.round(dbItem.price * 83 * 100) / 100 : dbItem.price;
      const qtyNum = Number(item?.quantity);
      const quantity = Number.isInteger(qtyNum) ? Math.min(Math.max(1, qtyNum), 50) : 1;
      const cleanIngredients = Array.isArray(item?.selectedIngredients)
        ? item.selectedIngredients
            .slice(0, 20)
            .map((ing) => sanitizeText(ing, 60))
            .filter(Boolean)
        : [];

      calculatedSubtotal += unitPrice * quantity;
      verifiedItems.push({
        id: dbItem.id,
        name: dbItem.name,
        desc: dbItem.desc,
        price: unitPrice,
        emoji: dbItem.emoji,
        image: dbItem.image,
        quantity,
        selectedIngredients: cleanIngredients,
      });
    }
    calculatedSubtotal = Math.round(calculatedSubtotal * 100) / 100;

    // Verify Coupon Server-Side
    let calculatedDiscount = 0;
    const couponCode = coupon?.code ? sanitizeText(String(coupon.code), 24).toUpperCase() : null;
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

    const isExpress = delivery?.type === 'express';
    const baseDeliveryFee = isExpress ? 120 : 40;
    const calculatedDeliveryFee = couponCode === 'FREESHIP' ? 0 : baseDeliveryFee;
    const calculatedGst = Math.round(calculatedSubtotal * 0.08 * 100) / 100;
    const calculatedTotal = Math.round(
      (calculatedSubtotal + calculatedDeliveryFee - calculatedDiscount + calculatedGst) * 100
    ) / 100;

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
        last4: sanitizeText(last4Raw || (cardNumber ? cardNumber.replace(/\D/g, '').slice(-4) : ''), 4),
        name: sanitizeText(payment.details.name || '', 80),
      };
    } else if (normalizedMethod === 'upi') {
      if (payment.details && typeof payment.details === 'object') {
        safePayment.details = {
          mode: sanitizeText(payment.details.mode || 'UPI', 40),
          upiId: sanitizeText(payment.details.upiId || '', 80),
          utr: sanitizeText(payment.details.utr || '', 40),
        };
      } else if (typeof payment.details === 'string') {
        safePayment.details = sanitizeText(payment.details, 80);
      }
    } else if (typeof payment.details === 'string') {
      safePayment.details = sanitizeText(payment.details, 80);
    }

    const cleanDelivery = delivery && typeof delivery === 'object'
      ? {
          type: isExpress ? 'express' : 'standard',
          label: sanitizeText(delivery.label || (isExpress ? 'Express Delivery' : 'Standard Delivery'), 60),
          expectedDate: sanitizeText(delivery.expectedDate || '', 40),
          slot: sanitizeText(delivery.slot || '', 40),
          fee: calculatedDeliveryFee,
        }
      : sanitizeText(delivery || 'standard', 40);

    const newOrder = {
      orderId: generateOrderId(),
      userEmail: req.authUser.email,
      customer: {
        name: cleanName,
        phone: cleanPhone,
        email: req.authUser.email,
      },
      address: {
        house: cleanHouse,
        area: cleanArea,
        city: cleanCity,
        state: cleanState,
        pincode: cleanPincode,
      },
      items: verifiedItems,
      payment: safePayment,
      delivery: cleanDelivery,
      coupon: couponCode && VALID_COUPONS[couponCode] ? { code: couponCode } : null,
      notes: sanitizeText(notes || '', 500),
      subtotal: calculatedSubtotal,
      deliveryFee: calculatedDeliveryFee,
      discount: calculatedDiscount,
      gst: calculatedGst,
      total: calculatedTotal,
      status: 'confirmed',
      createdAt: new Date().toISOString(),
    };

    const savedOrder = await db.saveOrder(newOrder);

    return res.status(201).json({
      success: true,
      message: 'Order placed successfully!',
      data: savedOrder,
    });
  } catch (error) {
    return sendServerError(res, 'POST /api/orders', error);
  }
});

app.get('/api/orders', adminLimiter, requireAdminAuth, async (req, res) => {
  try {
    const limit = Math.min(Math.max(1, Number(req.query?.limit) || 100), 200);
    const page = Math.max(1, Number(req.query?.page) || 1);
    const skip = (page - 1) * limit;
    const orders = await db.getOrders({ limit, skip });
    return res.json({ success: true, data: orders, pagination: { page, limit } });
  } catch (error) {
    return sendServerError(res, 'GET /api/orders', error);
  }
});

const ALLOWED_ORDER_STATUSES = ['confirmed', 'processing', 'on the way', 'delivered', 'cancelled'];
app.patch('/api/orders/:orderId/status', adminLimiter, requireAdminAuth, async (req, res) => {
  try {
    const orderId = sanitizeText(req.params?.orderId, 32);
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
    return res.json({ success: true, data: updated });
  } catch (error) {
    return sendServerError(res, 'PATCH /api/orders/:orderId/status', error);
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
    console.log(`\n☕ Brew Bliss Backend Server running on http://localhost:${PORT}`);
  });
};

if (require.main === module) {
  startServer();
}

module.exports = app;
