const PRODUCTS = {
  proxy_ios: {
    id: 'proxy_ios', name: 'Proxy iOS', priceCents: 5090,
    description: 'Acesso digital para iOS',
    deliveryEnv: 'PROXY_IOS_DELIVERY_URL', tutorialEnv: 'PROXY_IOS_TUTORIAL_URL'
  },
  proxy_android: {
    id: 'proxy_android', name: 'Proxy Android', priceCents: 4090,
    description: 'Acesso digital para Android',
    deliveryEnv: 'PROXY_ANDROID_DELIVERY_URL', tutorialEnv: 'PROXY_ANDROID_TUTORIAL_URL'
  }
};

const CUSTOMER_COOKIE = 'zn_customer_session';
const ADMIN_COOKIE = 'zn_admin_session';
const CUSTOMER_TTL = 30 * 24 * 60 * 60;
const ADMIN_TTL = 8 * 60 * 60;
const encoder = new TextEncoder();

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

function getCookie(request, name) {
  const cookie = request.headers.get('Cookie') || '';
  for (const part of cookie.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return '';
}

function cookieHeader(name, value, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

function randomHex(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return [...data].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function randomInt(max) {
  const range = 0x100000000;
  const limit = Math.floor(range / max) * max;
  const sample = new Uint32Array(1);
  do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
  return sample[0] % max;
}

async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function safeEqualText(a, b) {
  const left = encoder.encode(String(a ?? ''));
  const right = encoder.encode(String(b ?? ''));
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

function toBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function passwordHash(password, saltBase64) {
  const salt = Uint8Array.from(atob(saltBase64), (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' },
    key,
    256
  );
  return toBase64(new Uint8Array(bits));
}

async function readJson(request) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > 30_000) throw new Error('Requisição muito grande.');
  try { return await request.json(); }
  catch { throw new Error('Envie dados válidos.'); }
}

function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

async function allowRequest(db, bucket, limit, windowMs) {
  const now = Date.now();
  const row = await db.prepare(`
    INSERT INTO rate_limits (bucket_key, window_started_at, count)
    VALUES (?, ?, 1)
    ON CONFLICT(bucket_key) DO UPDATE SET
      count = CASE
        WHEN ? - rate_limits.window_started_at >= ? THEN 1
        ELSE rate_limits.count + 1
      END,
      window_started_at = CASE
        WHEN ? - rate_limits.window_started_at >= ? THEN ?
        ELSE rate_limits.window_started_at
      END
    RETURNING count
  `).bind(bucket, now, now, windowMs, now, windowMs, now).first();
  return Number(row?.count || 0) <= limit;
}

async function currentCustomer(request, env) {
  const token = getCookie(request, CUSTOMER_COOKIE);
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const tokenHash = await sha256(token);
  return env.DB.prepare(`
    SELECT u.id, u.full_name, u.email, s.token_hash
    FROM customer_sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).bind(tokenHash, Date.now()).first();
}

async function currentAdmin(request, env) {
  const token = getCookie(request, ADMIN_COOKIE);
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const tokenHash = await sha256(token);
  return env.DB.prepare('SELECT token_hash FROM admin_sessions WHERE token_hash = ? AND expires_at > ?')
    .bind(tokenHash, Date.now()).first();
}

async function startSession(db, userId, responseHeaders) {
  const token = randomHex(32);
  const now = Date.now();
  await db.prepare(`
    INSERT INTO customer_sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).bind(await sha256(token), userId, now + CUSTOMER_TTL * 1000, now).run();
  responseHeaders.append('Set-Cookie', cookieHeader(CUSTOMER_COOKIE, token, CUSTOMER_TTL));
}

async function startAdminSession(db, responseHeaders) {
  const token = randomHex(32);
  const now = Date.now();
  await db.prepare('INSERT INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), now + ADMIN_TTL * 1000, now).run();
  responseHeaders.append('Set-Cookie', cookieHeader(ADMIN_COOKIE, token, ADMIN_TTL));
}

function publicCustomer(user) {
  return { id: user.id, name: user.full_name, email: user.email };
}

function productDelivery(product, env) {
  return {
    deliveryUrl: env[product.deliveryEnv] || null,
    tutorialUrl: env[product.tutorialEnv] || null
  };
}

function productForOrder(order) {
  return PRODUCTS[order.product_id] || { name: 'Produto' };
}

async function requireCustomer(request, env) {
  const customer = await currentCustomer(request, env);
  return customer;
}

async function handleApi(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();
  const db = env.DB;

  if (!db) return json({ error: 'Banco de dados não conectado. Configure o binding D1 chamado DB.' }, 503);

  if (method === 'POST') {
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json({ error: 'Origem não autorizada.' }, 403);
  }

  if (method === 'GET' && pathname === '/api/config') {
    const pixReady = Boolean(env.PIX_KEY_1 && env.PIX_KEY_2);
    return json({
      storeName: 'zn store', pixReady,
      receiverName: env.PIX_RECEIVER_NAME || 'ROBERTO FRANÇA DE JESUS',
      products: Object.values(PRODUCTS).map(({ id, name, priceCents, description }) => ({ id, name, priceCents, description }))
    });
  }

  if (method === 'POST' && pathname === '/api/auth/register') {
    if (!await allowRequest(db, `register:${clientIp(request)}`, 8, 15 * 60 * 1000)) {
      return json({ error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' }, 429);
    }
    const body = await readJson(request);
    const name = String(body?.name || '').trim().replace(/\s+/g, ' ');
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');
    if (name.length < 3 || name.length > 100) return json({ error: 'Informe o nome completo do titular da conta que fará o Pix.' }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 150) return json({ error: 'Informe um e-mail válido.' }, 400);
    if (password.length < 8 || password.length > 128) return json({ error: 'A senha deve ter entre 8 e 128 caracteres.' }, 400);

    const userId = crypto.randomUUID();
    const salt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await passwordHash(password, salt);
    const now = Date.now();
    try {
      await db.prepare(`
        INSERT INTO users (id, full_name, email, password_salt, password_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).bind(userId, name, email, salt, hash, now).run();
    } catch (error) {
      if (String(error?.message || '').toLowerCase().includes('unique')) {
        return json({ error: 'Este e-mail já possui uma conta. Entre nela ou use outro e-mail.' }, 409);
      }
      throw error;
    }
    const headers = new Headers();
    await startSession(db, userId, headers);
    return json({ authenticated: true, customer: { id: userId, name, email } }, 201, Object.fromEntries(headers));
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    if (!await allowRequest(db, `login:${clientIp(request)}`, 10, 15 * 60 * 1000)) {
      return json({ error: 'Muitas tentativas de acesso. Aguarde antes de tentar novamente.' }, 429);
    }
    const body = await readJson(request);
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');
    const user = await db.prepare(`
      SELECT id, full_name, email, password_salt, password_hash
      FROM users WHERE email = ? COLLATE NOCASE
    `).bind(email).first();
    if (!user || password.length > 128 || !safeEqualText(await passwordHash(password, user?.password_salt || toBase64(new Uint8Array(16))), user?.password_hash || 'invalid')) {
      return json({ error: 'E-mail ou senha incorretos.' }, 401);
    }
    const headers = new Headers();
    await startSession(db, user.id, headers);
    return json({ authenticated: true, customer: publicCustomer(user) }, 200, Object.fromEntries(headers));
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    const customer = await requireCustomer(request, env);
    if (!customer) return json({ authenticated: false }, 401);
    return json({ authenticated: true, customer: { id: customer.id, name: customer.full_name, email: customer.email } });
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const customer = await requireCustomer(request, env);
    if (customer) await db.prepare('DELETE FROM customer_sessions WHERE token_hash = ?').bind(customer.token_hash).run();
    return json({ authenticated: false }, 200, { 'Set-Cookie': cookieHeader(CUSTOMER_COOKIE, '', 0) });
  }

  if (method === 'POST' && pathname === '/api/orders') {
    const customer = await requireCustomer(request, env);
    if (!customer) return json({ error: 'Entre na sua conta para continuar.' }, 401);
    if (!env.PIX_KEY_1 || !env.PIX_KEY_2) return json({ error: 'As duas chaves Pix precisam ser configuradas nos Secrets da hospedagem.' }, 503);
    if (!await allowRequest(db, `checkout:${customer.id}`, 10, 10 * 60 * 1000)) {
      return json({ error: 'Muitas compras em pouco tempo. Aguarde alguns minutos.' }, 429);
    }
    const body = await readJson(request);
    const product = PRODUCTS[body?.productId];
    if (!product) return json({ error: 'Produto inválido.' }, 400);

    // A atualização do índice é atômica no D1: compras simultâneas recebem chaves alternadas.
    const rotation = await db.prepare(`
      UPDATE app_settings
      SET setting_value = CASE WHEN setting_value = '0' THEN '1' ELSE '0' END
      WHERE setting_key = 'next_pix_key_index'
      RETURNING setting_value
    `).first();
    if (!rotation) return json({ error: 'A tabela de configurações ainda não foi inicializada. Execute schema.sql no D1.' }, 503);
    const pixKey = rotation.setting_value === '1' ? env.PIX_KEY_1 : env.PIX_KEY_2;

    const orderId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    let orderCode = null;
    let inserted = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const candidate = 157 + randomInt(998 - 157 + 1);
      try {
        await db.prepare(`
          INSERT INTO orders (id, customer_id, product_id, amount_cents, status, created_at, order_code, buyer_name, buyer_email, pix_key)
          VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
        `).bind(orderId, customer.id, product.id, product.priceCents, createdAt, candidate, customer.full_name, customer.email, pixKey).run();
        orderCode = candidate;
        inserted = true;
        break;
      } catch (error) {
        const message = String(error?.message || '').toLowerCase();
        if (!message.includes('unique') && !message.includes('constraint')) throw error;
      }
    }
    if (!inserted) return json({ error: 'Não foi possível gerar um ID livre para a compra. Tente novamente.' }, 503);
    return json({
      orderId, orderCode, buyerName: customer.full_name, buyerEmail: customer.email,
      pixKey, receiverName: env.PIX_RECEIVER_NAME || 'ROBERTO FRANÇA DE JESUS',
      productName: product.name, amountCents: product.priceCents, status: 'pending'
    }, 201);
  }

  const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)$/);
  if (method === 'GET' && orderMatch) {
    const customer = await requireCustomer(request, env);
    if (!customer) return json({ error: 'Entre na sua conta para continuar.' }, 401);
    const orderId = decodeURIComponent(orderMatch[1]);
    const order = await db.prepare(`
      SELECT id, customer_id, order_code, buyer_name, buyer_email, product_id, amount_cents,
             status, created_at, paid_at, pix_key
      FROM orders WHERE id = ? AND customer_id = ?
    `).bind(orderId, customer.id).first();
    if (!order) return json({ error: 'Pedido não encontrado na sua conta.' }, 404);
    const product = productForOrder(order);
    return json({
      id: order.id, orderCode: order.order_code, buyerName: order.buyer_name,
      buyerEmail: order.buyer_email, pixKey: order.pix_key,
      receiverName: env.PIX_RECEIVER_NAME || 'ROBERTO FRANÇA DE JESUS',
      status: order.status, productName: product.name, amountCents: order.amount_cents,
      paidAt: order.paid_at,
      delivery: order.status === 'paid' ? productDelivery(product, env) : null
    });
  }

  if (method === 'GET' && pathname === '/api/account/orders') {
    const customer = await requireCustomer(request, env);
    if (!customer) return json({ error: 'Entre na sua conta para continuar.' }, 401);
    const result = await db.prepare(`
      SELECT id, order_code, product_id, amount_cents, status, created_at, paid_at
      FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 100
    `).bind(customer.id).all();
    return json({ orders: (result.results || []).map((order) => {
      const product = productForOrder(order);
      return {
        ...order, productName: product.name,
        delivery: order.status === 'paid' ? productDelivery(product, env) : null
      };
    }) });
  }

  if (method === 'POST' && pathname === '/api/admin/login') {
    if (!await allowRequest(db, `admin-login:${clientIp(request)}`, 6, 15 * 60 * 1000)) {
      return json({ error: 'Muitas tentativas de acesso. Aguarde antes de tentar novamente.' }, 429);
    }
    const adminEmail = String(env.ADMIN_EMAIL || 'znstore@dev.com').trim().toLowerCase();
    const adminPassword = String(env.ADMIN_PASSWORD || '');
    if (adminPassword.length < 14) return json({ error: 'Configure uma senha administrativa forte (mínimo de 14 caracteres) nos Secrets.' }, 503);
    const body = await readJson(request);
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');
    if (!safeEqualText(email, adminEmail) || !safeEqualText(password, adminPassword)) {
      return json({ error: 'E-mail ou senha incorretos.' }, 401);
    }
    const headers = new Headers();
    await startAdminSession(db, headers);
    return json({ authenticated: true }, 200, Object.fromEntries(headers));
  }

  if (method === 'POST' && pathname === '/api/admin/logout') {
    const admin = await currentAdmin(request, env);
    if (admin) await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(admin.token_hash).run();
    return json({ authenticated: false }, 200, { 'Set-Cookie': cookieHeader(ADMIN_COOKIE, '', 0) });
  }

  if (method === 'GET' && pathname === '/api/admin/orders') {
    const admin = await currentAdmin(request, env);
    if (!admin) return json({ error: 'Entre no painel administrativo novamente.' }, 401);
    const result = await db.prepare(`
      SELECT id, order_code, buyer_name, buyer_email, product_id, amount_cents,
             status, created_at, paid_at, pix_key
      FROM orders ORDER BY created_at DESC LIMIT 250
    `).all();
    return json({ orders: (result.results || []).map((order) => ({ ...order, productName: productForOrder(order).name })) });
  }

  if (method === 'POST' && pathname === '/api/admin/orders/approve') {
    const admin = await currentAdmin(request, env);
    if (!admin) return json({ error: 'Entre no painel administrativo novamente.' }, 401);
    const body = await readJson(request);
    const orderCode = Number(String(body?.orderCode ?? '').replace(/\D/g, ''));
    if (!Number.isInteger(orderCode) || orderCode < 157 || orderCode > 998) {
      return json({ error: 'Informe um ID entre 157 e 998.' }, 400);
    }
    const paidAt = new Date().toISOString();
    const result = await db.prepare(`
      UPDATE orders SET status = 'paid', paid_at = ?
      WHERE order_code = ? AND status = 'pending'
      RETURNING buyer_name
    `).bind(paidAt, orderCode).first();
    if (!result) return json({ error: 'Nenhum pedido pendente encontrado com esse ID.' }, 404);
    return json({ approved: true, orderCode, buyerName: result.buyer_name, paidAt });
  }

  return json({ error: 'Recurso não encontrado.' }, 404);
}

export async function onRequest(context) {
  const { request } = context;
  const pathname = new URL(request.url).pathname;
  if (!pathname.startsWith('/api/')) return context.next();
  try {
    return await handleApi(context);
  } catch (error) {
    console.error('Falha na API ZN Store:', error?.message || error);
    const message = String(error?.message || '');
    if (message === 'Envie dados válidos.' || message === 'Requisição muito grande.') {
      return json({ error: message }, 400);
    }
    return json({ error: 'Ocorreu um erro interno. Confira as configurações do backend.' }, 500);
  }
}
