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
process.env.MONGODB_URI = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';

const app = require('./server');
const db = require('./db');

let server;
let baseUrl;

const makeOrderPayload = (overrides = {}) => ({
  customer: {
    name: 'Test Customer',
    phone: '9876543210',
    email: 'test@example.com',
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
    await db.initDB();
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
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

  it('allows admin access only with valid x-admin-key header', async () => {
    const res = await fetch(`${baseUrl}/api/orders`, {
      headers: { 'x-admin-key': 'test_strong_admin_key_123' },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.success, true);
    assert.ok(Array.isArray(json.data));
  });

  it('fails closed with 503 in production when ADMIN_SECRET_KEY is missing', async () => {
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

  it('rejects client-side price tampering on POST /api/orders', async () => {
    const menuRes = await fetch(`${baseUrl}/api/menu`);
    const menuJson = await menuRes.json();
    const firstItem = menuJson.data[0];

    const res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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

  it('rejects invalid payment methods and masks sensitive card data', async () => {
    const menuRes = await fetch(`${baseUrl}/api/menu`);
    const menuJson = await menuRes.json();
    const firstItem = menuJson.data[0];

    const badPayRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        makeOrderPayload({
          items: [{ id: firstItem.id, quantity: 1 }],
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
