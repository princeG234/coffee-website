const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Isolate test storage and environment before loading Express app
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brew-bliss-sec-'));
const tempDataFile = path.join(tempDir, 'data.json');
fs.copyFileSync(path.join(__dirname, 'data.json'), tempDataFile);

process.env.DATA_FILE = tempDataFile;
process.env.ADMIN_SECRET_KEY = 'test_strong_admin_key_123';
process.env.SESSION_SECRET = 'test_strong_session_secret_456';
process.env.MONGODB_URI = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';

const app = require('./server');
const db = require('./db');

let server;
let baseUrl;
let userCookie = '';

const extractCookie = (res, cookieName) => {
  const setCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
  for (const raw of setCookies) {
    if (raw.startsWith(`${cookieName}=`)) {
      return raw.split(';')[0];
    }
  }
  return '';
};

const makeOrderPayload = (overrides = {}) => ({
  customer: {
    name: 'Test Customer',
    phone: '9876543210',
    email: 'buyer@example.com',
  },
  address: {
    house: '101 Bean Street',
    area: 'Roast Nagar',
    city: 'Mumbai',
    state: 'Maharashtra',
    pincode: '400001',
  },
  items: [{ id: 1, quantity: 1 }],
  payment: { method: 'cod' },
  delivery: { type: 'standard', slot: 'morning' },
  notes: 'Extra hot please',
  ...overrides,
});

describe('Brew Bliss API Security Controls', () => {
  before(async () => {
    db.resetMemoryCache();
    await db.initDB();
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    // Register a verified test customer and capture HttpOnly session cookie
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Buyer',
        email: 'buyer@example.com',
        password: 'strongPass123',
      }),
    });
    assert.equal(regRes.status, 201);
    userCookie = extractCookie(regRes, 'bb_session');
    assert.ok(userCookie.startsWith('bb_session='));
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('sets Helmet security headers on responses', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('x-frame-options'));
    assert.equal(res.headers.get('x-powered-by'), null);
  });

  it('authenticates users with scrypt + HttpOnly cookie and never exposes passwordHash', async () => {
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: userCookie },
    });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.data.user.email, 'buyer@example.com');
    assert.equal(meJson.data.user.passwordHash, undefined);

    const stored = await db.findUserByEmail('buyer@example.com');
    assert.ok(stored.passwordHash.startsWith('scrypt:'));

    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'buyer@example.com', password: 'wrongPassword' }),
    });
    assert.equal(badLogin.status, 401);
  });

  it('rejects unauthenticated access to user orders and SVG avatar XSS payloads', async () => {
    const unauthOrder = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeOrderPayload()),
    });
    assert.equal(unauthOrder.status, 401);

    const svgAvatarRes = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({
        avatar: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIj48L3N2Zz4=',
      }),
    });
    assert.equal(svgAvatarRes.status, 400);
  });

  it('enforces single-use OTPs, attempt lockout, and server-verified password reset tokens', async () => {
    const otpReq = await fetch(`${baseUrl}/api/auth/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'buyer@example.com' }),
    });
    assert.equal(otpReq.status, 200);
    const otpJson = await otpReq.json();
    assert.ok(/^\d{6}$/.test(otpJson.demoOtp));

    // Reject bogus reset token before verification
    const bogusReset = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'buyer@example.com',
        resetToken: 'fake-reset-token',
        newPassword: 'hackedPassword123',
      }),
    });
    assert.equal(bogusReset.status, 403);

    // Verify OTP -> returns one-time resetToken and consumes OTP
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'buyer@example.com', otp: otpJson.demoOtp }),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    assert.ok(verifyJson.resetToken);

    // Reusing the same OTP must fail
    const reuseOtp = await fetch(`${baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'buyer@example.com', otp: otpJson.demoOtp }),
    });
    assert.equal(reuseOtp.status, 400);

    // Complete password reset using valid one-time resetToken
    const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'buyer@example.com',
        resetToken: verifyJson.resetToken,
        newPassword: 'newStrongPass456',
      }),
    });
    assert.equal(resetRes.status, 200);

    // Old password rejected, new password succeeds
    const oldPassLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'buyer@example.com', password: 'strongPass123' }),
    });
    assert.equal(oldPassLogin.status, 401);

    const newPassLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'buyer@example.com', password: 'newStrongPass456' }),
    });
    assert.equal(newPassLogin.status, 200);
    userCookie = extractCookie(newPassLogin, 'bb_session');
  });

  it('blocks unauthenticated access to admin endpoints with 403', async () => {
    const ordersRes = await fetch(`${baseUrl}/api/orders`);
    assert.equal(ordersRes.status, 403);

    const messagesRes = await fetch(`${baseUrl}/api/messages`);
    assert.equal(messagesRes.status, 403);

    const patchRes = await fetch(`${baseUrl}/api/orders/BB-FAKE01/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'delivered' }),
    });
    assert.equal(patchRes.status, 403);
  });

  it('rejects query-param adminKey bypass attempts', async () => {
    const res = await fetch(`${baseUrl}/api/orders?adminKey=test_strong_admin_key_123`);
    assert.equal(res.status, 403);
  });

  it('supports HttpOnly admin session cookie login and x-admin-key header', async () => {
    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'test_strong_admin_key_123' }),
    });
    assert.equal(loginRes.status, 200);
    const adminCookie = extractCookie(loginRes, 'bb_admin');
    assert.ok(adminCookie.startsWith('bb_admin='));

    const cookieOrdersRes = await fetch(`${baseUrl}/api/orders?limit=5`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(cookieOrdersRes.status, 200);

    const headerRes = await fetch(`${baseUrl}/api/orders`, {
      headers: { 'x-admin-key': 'test_strong_admin_key_123' },
    });
    assert.equal(headerRes.status, 200);
    const json = await headerRes.json();
    assert.equal(json.success, true);
    assert.ok(Array.isArray(json.data));
  });

  it('fails closed with 503 when ADMIN_SECRET_KEY is missing', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAdminKey = process.env.ADMIN_SECRET_KEY;
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.ADMIN_SECRET_KEY;

      const res = await fetch(`${baseUrl}/api/orders`, {
        headers: { 'x-admin-key': 'brewbliss_secret_admin_2026' },
      });
      assert.equal(res.status, 503);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      process.env.ADMIN_SECRET_KEY = prevAdminKey;
    }
  });

  it('enforces CORS origin allowlist', async () => {
    const evilRes = await fetch(`${baseUrl}/api/menu`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(evilRes.headers.get('access-control-allow-origin'), null);

    const allowedRes = await fetch(`${baseUrl}/api/menu`, {
      headers: { Origin: 'https://brew-bliss-coffee-henna.vercel.app' },
    });
    assert.equal(
      allowedRes.headers.get('access-control-allow-origin'),
      'https://brew-bliss-coffee-henna.vercel.app',
    );
  });

  it('rejects client-side price tampering on authenticated POST /api/orders', async () => {
    const menuRes = await fetch(`${baseUrl}/api/menu`);
    const menuJson = await menuRes.json();
    const firstItem = menuJson.data[0];

    const res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify(
        makeOrderPayload({
          items: [{ id: firstItem.id, quantity: 1 }],
          total: 1,
        }),
      ),
    });
    assert.equal(res.status, 400);
    const json = await res.json();
    assert.equal(json.success, false);
    assert.match(json.message, /Price mismatch/i);
  });

  it('rejects invalid payment methods, masks card data, and sanitizes selectedIngredients', async () => {
    const menuRes = await fetch(`${baseUrl}/api/menu`);
    const menuJson = await menuRes.json();
    const firstItem = menuJson.data[0];

    const badPayRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify(
        makeOrderPayload({
          items: [{ id: firstItem.id, quantity: 1 }],
          payment: { method: 'free_hack' },
        }),
      ),
    });
    assert.equal(badPayRes.status, 400);

    const cardOrderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify(
        makeOrderPayload({
          items: [
            {
              id: firstItem.id,
              quantity: 1,
              selectedIngredients: ['<script>xss()</script>Oat Milk'],
            },
          ],
          payment: {
            method: 'card',
            details: {
              number: '4111 2222 3333 4444',
              cvv: '999',
              expiry: '12/30',
              name: '<b>Alice</b>',
            },
          },
          notes: '<script>alert(1)</script>Deliver hot',
        }),
      ),
    });
    assert.equal(cardOrderRes.status, 201);
    const saved = await cardOrderRes.json();
    assert.equal(saved.data.payment.details.last4, '4444');
    assert.equal(saved.data.payment.details.number, undefined);
    assert.equal(saved.data.payment.details.cvv, undefined);
    assert.equal(saved.data.payment.details.name, 'Alice');
    assert.equal(saved.data.notes, 'alert(1)Deliver hot');
    assert.deepEqual(saved.data.items[0].selectedIngredients, ['xss()Oat Milk']);
  });

  it('strips HTML/XSS tags on POST /api/contact', async () => {
    const res = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '<img src=x onerror=alert(1)>Prince',
        email: 'prince@example.com',
        message: '<script>steal()</script>Great coffee!',
      }),
    });
    assert.equal(res.status, 201);
    const json = await res.json();
    assert.equal(json.data.name, 'Prince');
    assert.equal(json.data.message, 'steal()Great coffee!');
  });

  it('enforces OTP brute-force rate limiting (429 after 10 requests)', async () => {
    let lastStatus = 0;
    for (let i = 0; i < 11; i += 1) {
      const res = await fetch(`${baseUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ratelimit-test@example.com' }),
      });
      lastStatus = res.status;
    }
    assert.equal(lastStatus, 429);
  });
});
