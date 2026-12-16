import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ============================================================
// ⚙️  CONFIGURAÇÃO INTEGRADA
// ============================================================
const PIX_KEY_1_INTEGRADA = 'c122bb59-0afc-4ac2-8e87-0446235d5f7d';
const PIX_KEY_2_INTEGRADA = 'e74497f4-bffc-402e-93f3-106b469d989b';

// Senha do painel /admin — troque por uma senha forte antes de publicar.
const ADMIN_PASSWORD_INTEGRADA = 'devz';
// ============================================================

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const isProduction = process.env.NODE_ENV === 'production';
app.set('trust proxy', isProduction ? 1 : false);

const products = {
  proxy_ios: { id: 'proxy_ios', name: 'Proxy iOS', priceCents: 5090, description: 'Acesso digital para iOS', deliveryUrl: process.env.PROXY_IOS_DELIVERY_URL || '', tutorialUrl: process.env.PROXY_IOS_TUTORIAL_URL || '' },
  proxy_android: { id: 'proxy_android', name: 'Proxy Android', priceCents: 4090, description: 'Acesso digital para Android', deliveryUrl: process.env.PROXY_ANDROID_DELIVERY_URL || '', tutorialUrl: process.env.PROXY_ANDROID_TUTORIAL_URL || '' }
};

// Prioridade: variável de ambiente > valor integrado no código.
const pixKeys = [
  String(process.env.PIX_KEY_1 || PIX_KEY_1_INTEGRADA).trim(),
  String(process.env.PIX_KEY_2 || PIX_KEY_2_INTEGRADA).trim()
];
const receiverName = String(process.env.PIX_RECEIVER_NAME || 'ROBERTO FRANÇA DE JESUS').trim();
const adminEmail = String(process.env.ADMIN_EMAIL || 'znstore@dev.com').trim().toLowerCase();
const adminPassword = String(process.env.ADMIN_PASSWORD || ADMIN_PASSWORD_INTEGRADA);

const PIX_NAO_EDITADO = pixKeys.some(key => !key || key.startsWith('COLE_AQUI'));

const db = new Database(path.join(__dirname, 'zn-store.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS customer_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    customer_id TEXT REFERENCES users(id),
    product_id TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    paid_at TEXT,
    order_code INTEGER,
    buyer_name TEXT,
    buyer_email TEXT,
    pix_key TEXT
  );
  CREATE TABLE IF NOT EXISTS app_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL
  );
  INSERT OR IGNORE INTO app_settings (setting_key, setting_value) VALUES ('next_pix_key_index', '0');
`);

const existingColumns = new Set(db.prepare('PRAGMA table_info(orders)').all().map(column => column.name));
for (const [name, declaration] of Object.entries({
  customer_id: 'TEXT', order_code: 'INTEGER', buyer_name: 'TEXT', buyer_email: 'TEXT', pix_key: 'TEXT'
})) {
  if (!existingColumns.has(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${declaration}`);
}
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_pending_code
          ON orders(order_code) WHERE status = 'pending' AND order_code IS NOT NULL;`);
db.exec('CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders(customer_id, created_at DESC);');
db.exec('CREATE INDEX IF NOT EXISTS idx_customer_sessions_expiry ON customer_sessions(expires_at);');

const digitsOnly = value => String(value ?? '').replace(/\D/g, '');
function timingSafeEqualText(received, expected) {
  if (typeof received !== 'string' || typeof expected !== 'string') return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function hashToken(token) { return crypto.createHash('sha256').update(token).digest('hex'); }
function parseCookies(header = '') {
  const result = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try { result[key] = decodeURIComponent(value); } catch { result[key] = value; }
  }
  return result;
}
function cookieOptions(maxAge) {
  return { httpOnly: true, secure: isProduction, sameSite: 'strict', maxAge, path: '/' };
}
function setCustomerSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  db.prepare('INSERT INTO customer_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(hashToken(token), userId, expires.toISOString(), now.toISOString());
  db.prepare('DELETE FROM customer_sessions WHERE expires_at <= ?').run(now.toISOString());
  res.cookie('zn_customer_session', token, cookieOptions(30 * 24 * 60 * 60 * 1000));
}
function getCustomer(req) {
  const token = parseCookies(req.headers.cookie).zn_customer_session;
  if (!token || token.length > 200) return null;
  const session = db.prepare(`SELECT u.id, u.full_name, u.email, s.token_hash
    FROM customer_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).get(hashToken(token), new Date().toISOString());
  if (!session) return null;
  return { id: session.id, name: session.full_name, email: session.email, tokenHash: session.token_hash };
}
function requireCustomer(req, res, next) {
  const customer = getCustomer(req);
  if (!customer) return res.status(401).json({ error: 'Entre na sua conta para continuar.' });
  req.customer = customer;
  next();
}
function makeAdminCookie() {
  const expires = String(Date.now() + 8 * 60 * 60 * 1000);
  const signature = crypto.createHmac('sha256', adminPassword).update(`${adminEmail}|${expires}`).digest('hex');
  return `${expires}.${signature}`;
}
function isAdminAuthenticated(req) {
  if (!adminPassword) return false;
  const token = parseCookies(req.headers.cookie).zn_admin_session;
  if (!token) return false;
  const [expires, signature, extra] = token.split('.');
  if (!expires || !signature || extra || !/^\d+$/.test(expires)) return false;
  const expiry = Number(expires);
  if (!Number.isSafeInteger(expiry) || expiry <= Date.now() || expiry > Date.now() + 8 * 60 * 60 * 1000 + 60_000) return false;
  const expected = crypto.createHmac('sha256', adminPassword).update(`${adminEmail}|${expires}`).digest('hex');
  return timingSafeEqualText(signature, expected);
}
function requireAdmin(req, res, next) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Entre no painel administrativo novamente.' });
  next();
}
function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}
function publicCustomer(customer) { return { id: customer.id, name: customer.full_name, email: customer.email }; }
function nextOrderCode() {
  const range = 998 - 157 + 1;
  const start = crypto.randomInt(0, range);
  for (let offset = 0; offset < range; offset += 1) {
    const code = 157 + ((start + offset) % range);
    if (!db.prepare("SELECT 1 FROM orders WHERE order_code = ? AND status = 'pending'").get(code)) return code;
  }
  throw new Error('Todos os IDs possíveis estão ocupados por pedidos pendentes.');
}
function nextPixKey() {
  const row = db.prepare("SELECT setting_value FROM app_settings WHERE setting_key = 'next_pix_key_index'").get();
  const index = Number(row?.setting_value || 0) % 2;
  db.prepare("UPDATE app_settings SET setting_value = ? WHERE setting_key = 'next_pix_key_index'").run(String((index + 1) % 2));
  return pixKeys[index];
}

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'], imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));
app.use(express.json({ limit: '30kb' }));

const checkoutLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' } });
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Muitas tentativas de acesso. Aguarde antes de tentar novamente.' } });
const adminLoginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 6, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Muitas tentativas de acesso. Aguarde antes de tentar novamente.' } });

app.get('/api/config', (_req, res) => {
  res.json({
    storeName: 'zn store', pixReady: pixKeys.every(Boolean) && !PIX_NAO_EDITADO, receiverName,
    products: Object.values(products).map(({ id, name, priceCents, description }) => ({ id, name, priceCents, description }))
  });
});

app.post('/api/auth/register', authLimiter, (req, res) => {
  const name = String(req.body?.name || '').trim().replace(/\s+/g, ' ');
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (name.length < 3 || name.length > 100) return res.status(400).json({ error: 'Informe o nome completo que aparece na conta bancária usada para fazer o Pix.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 150) return res.status(400).json({ error: 'Informe um e-mail válido.' });
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'A senha deve ter entre 8 e 128 caracteres.' });
  try {
    const id = crypto.randomUUID();
    const salt = crypto.randomBytes(16).toString('hex');
    const createdAt = new Date().toISOString();
    db.prepare('INSERT INTO users (id, full_name, email, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, name, email, salt, hashPassword(password, salt), createdAt);
    const user = { id, full_name: name, email };
    setCustomerSession(res, id);
    res.status(201).json({ authenticated: true, customer: publicCustomer(user) });
  } catch (error) {
    if (String(error.code || '').includes('SQLITE_CONSTRAINT')) return res.status(409).json({ error: 'Este e-mail já possui uma conta. Entre nela ou use outro e-mail.' });
    console.error('Falha ao criar conta:', error.message);
    res.status(500).json({ error: 'Não foi possível criar sua conta. Tente novamente.' });
  }
});

app.post('/api/auth/login', authLimiter, (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = db.prepare('SELECT id, full_name, email, password_salt, password_hash FROM users WHERE email = ? COLLATE NOCASE').get(email);
  if (!user || !timingSafeEqualText(hashPassword(password, user.password_salt), user.password_hash)) {
    return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
  }
  setCustomerSession(res, user.id);
  res.json({ authenticated: true, customer: publicCustomer(user) });
});

app.get('/api/auth/me', (req, res) => {
  const customer = getCustomer(req);
  if (!customer) return res.status(401).json({ authenticated: false });
  res.json({ authenticated: true, customer: { id: customer.id, name: customer.name, email: customer.email } });
});

app.post('/api/auth/logout', (req, res) => {
  const customer = getCustomer(req);
  if (customer) db.prepare('DELETE FROM customer_sessions WHERE token_hash = ?').run(customer.tokenHash);
  res.clearCookie('zn_customer_session', cookieOptions(0));
  res.json({ authenticated: false });
});

app.post('/api/orders', requireCustomer, checkoutLimiter, (req, res) => {
  if (pixKeys.length !== 2 || pixKeys.some(key => !key) || PIX_NAO_EDITADO) {
    return res.status(503).json({ error: 'As chaves Pix ainda não foram integradas corretamente no server.js.' });
  }
  const product = products[req.body?.productId];
  if (!product) return res.status(400).json({ error: 'Produto inválido.' });
  try {
    const orderId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    let orderCode;
    let selectedPixKey;
    const createOrderTransaction = db.transaction(() => {
      orderCode = nextOrderCode();
      selectedPixKey = nextPixKey();
      db.prepare(`INSERT INTO orders (id, customer_id, product_id, amount_cents, status, created_at, order_code, buyer_name, buyer_email, pix_key)
                  VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`)
        .run(orderId, req.customer.id, product.id, product.priceCents, createdAt, orderCode, req.customer.name, req.customer.email, selectedPixKey);
    });
    createOrderTransaction();
    res.status(201).json({ orderId, orderCode, buyerName: req.customer.name, buyerEmail: req.customer.email,
      pixKey: selectedPixKey, receiverName, productName: product.name, amountCents: product.priceCents, status: 'pending' });
  } catch (error) {
    console.error('Falha ao criar pedido:', error.message);
    res.status(500).json({ error: 'Não foi possível criar o pedido. Tente novamente.' });
  }
});

app.get('/api/orders/:id', requireCustomer, (req, res) => {
  const order = db.prepare(`SELECT id, customer_id, order_code, buyer_name, buyer_email, product_id, amount_cents, status, created_at, paid_at, pix_key
    FROM orders WHERE id = ? AND customer_id = ?`).get(req.params.id, req.customer.id);
  if (!order) return res.status(404).json({ error: 'Pedido não encontrado na sua conta.' });
  const product = products[order.product_id];
  const delivered = order.status === 'paid';
  res.json({ id: order.id, orderCode: order.order_code, buyerName: order.buyer_name, buyerEmail: order.buyer_email,
    pixKey: order.pix_key, receiverName, status: order.status, productName: product?.name || 'Produto',
    amountCents: order.amount_cents, paidAt: order.paid_at,
    delivery: delivered ? { deliveryUrl: product?.deliveryUrl || null, tutorialUrl: product?.tutorialUrl || null } : null });
});

app.get('/api/account/orders', requireCustomer, (req, res) => {
  const orders = db.prepare(`SELECT id, order_code, product_id, amount_cents, status, created_at, paid_at
    FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 100`).all(req.customer.id);
  res.json({ orders: orders.map(order => ({ ...order, productName: products[order.product_id]?.name || 'Produto',
    delivery: order.status === 'paid' ? { deliveryUrl: products[order.product_id]?.deliveryUrl || null,
      tutorialUrl: products[order.product_id]?.tutorialUrl || null } : null })) });
});

app.post('/api/admin/login', adminLoginLimiter, (req, res) => {
  if (!adminPassword) return res.status(503).json({ error: 'Defina a senha administrativa no topo do server.js (ADMIN_PASSWORD_INTEGRADA).' });
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (email !== adminEmail || !timingSafeEqualText(password, adminPassword)) return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
  res.cookie('zn_admin_session', makeAdminCookie(), { ...cookieOptions(8 * 60 * 60 * 1000) });
  res.json({ authenticated: true });
});
app.post('/api/admin/logout', requireAdmin, (_req, res) => {
  res.clearCookie('zn_admin_session', cookieOptions(0));
  res.json({ authenticated: false });
});
app.get('/api/admin/orders', requireAdmin, (_req, res) => {
  const orders = db.prepare(`SELECT id, order_code, buyer_name, buyer_email, product_id, amount_cents, status, created_at, paid_at, pix_key
    FROM orders ORDER BY created_at DESC LIMIT 250`).all();
  res.json({ orders: orders.map(order => ({ ...order, productName: products[order.product_id]?.name || 'Produto' })) });
});
app.post('/api/admin/orders/approve', requireAdmin, (req, res) => {
  const orderCode = Number(digitsOnly(req.body?.orderCode));
  if (!Number.isInteger(orderCode) || orderCode < 157 || orderCode > 998) return res.status(400).json({ error: 'Informe um ID entre 157 e 998.' });
  const order = db.prepare("SELECT id, buyer_name FROM orders WHERE order_code = ? AND status = 'pending'").get(orderCode);
  if (!order) return res.status(404).json({ error: 'Nenhum pedido pendente encontrado com esse ID.' });
  const paidAt = new Date().toISOString();
  const result = db.prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'pending'").run(paidAt, order.id);
  if (result.changes !== 1) return res.status(409).json({ error: 'O pedido já foi atualizado. Atualize a lista.' });
  res.json({ approved: true, orderCode, buyerName: order.buyer_name, paidAt });
});

app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: isProduction ? '1h' : 0 }));
app.use((_req, res) => res.status(404).json({ error: 'Recurso não encontrado.' }));
app.use((error, _req, res, _next) => {
  if (error.type === 'entity.parse.failed' || error instanceof SyntaxError) {
    return res.status(400).json({ error: 'Requisição inválida.' });
  }
  console.error('Erro interno:', error.message);
  res.status(500).json({ error: 'Ocorreu um erro interno.' });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => {
  console.log(`zn store na porta ${port}.`);
  if (PIX_NAO_EDITADO) {
    console.warn('⚠️  As chaves Pix ainda NÃO foram configuradas corretamente.');
  } else {
    console.log('✅ Pix: 2 chaves em alternância (integradas no código).');
    console.log(`   Chave 1: ${pixKeys[0]}`);
    console.log(`   Chave 2: ${pixKeys[1]}`);
  }
});