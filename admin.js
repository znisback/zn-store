const $ = (selector) => document.querySelector(selector);
const money = (cents) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
const dateTime = (value) => value ? new Date(value).toLocaleString('pt-BR') : '—';

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Não foi possível concluir a operação.');
  return data;
}

function showDashboard(show) {
  $('#login-card').classList.toggle('hidden', show);
  $('#dashboard').classList.toggle('hidden', !show);
}

function renderOrders(orders) {
  $('#order-count').textContent = `${orders.length} ${orders.length === 1 ? 'pedido' : 'pedidos'}`;
  const container = $('#orders-list');
  if (!orders.length) {
    container.innerHTML = '<div class="empty-admin">Nenhum pedido foi criado ainda.</div>';
    return;
  }
  container.replaceChildren(...orders.map((order) => {
    const card = document.createElement('article');
    card.className = 'order-card';
    const top = document.createElement('div'); top.className = 'order-card-top';
    const code = document.createElement('strong'); code.className = 'order-id';
    code.textContent = `ID ${order.order_code ?? '—'}`;
    const badge = document.createElement('span'); badge.className = `order-status ${order.status === 'paid' ? 'paid' : ''}`;
    badge.textContent = order.status === 'paid' ? 'APROVADO' : 'AGUARDANDO';
    top.append(code, badge);
    const name = document.createElement('p'); name.className = 'order-name';
    name.textContent = order.buyer_name || 'Nome não informado';
    const details = document.createElement('div'); details.className = 'order-detail-grid';
    const fields = [
      ['E-MAIL', order.buyer_email],
      ['PRODUTO', order.productName],
      ['VALOR', money(order.amount_cents)],
      ['CHAVE PIX', order.pix_key || '—'],
      ['CRIADO EM', dateTime(order.created_at)],
      ['APROVADO EM', dateTime(order.paid_at)]
    ];
    fields.forEach(([label, value]) => {
      const item = document.createElement('div'); item.className = 'order-detail';
      const strong = document.createElement('strong'); strong.textContent = label;
      const text = document.createElement('span'); text.textContent = value || '—';
      item.append(strong, text); details.append(item);
    });
    card.append(top, name, details);
    if (order.status === 'pending') {
      const actions = document.createElement('div'); actions.className = 'order-card-actions';
      const approve = document.createElement('button'); approve.type = 'button';
      approve.textContent = `APROVAR ID ${order.order_code}`;
      approve.addEventListener('click', () => approveOrder(order.order_code));
      actions.append(approve); card.append(actions);
    }
    return card;
  }));
}

async function loadOrders() {
  const data = await api('/api/admin/orders');
  renderOrders(data.orders || []);
}

async function approveOrder(orderCode) {
  if (!window.confirm(`Você conferiu no extrato bancário que o Pix do pedido ${orderCode} foi recebido no valor correto?`)) return false;
  try {
    const result = await api('/api/admin/orders/approve', { method: 'POST', body: JSON.stringify({ orderCode }) });
    $('#approve-success').textContent = `ID ${result.orderCode} aprovado para ${result.buyerName}.`;
    $('#approve-error').textContent = '';
    await loadOrders();
    return true;
  } catch (error) {
    $('#approve-error').textContent = error.message;
    return false;
  }
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#login-error').textContent = '';
  const button = $('#login-button'); button.disabled = true;
  try {
    await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ email: $('#admin-email').value, password: $('#admin-password').value }) });
    $('#admin-password').value = '';
    showDashboard(true);
    await loadOrders();
  } catch (error) {
    $('#login-error').textContent = error.message;
  } finally { button.disabled = false; }
});

$('#approve-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#approve-error').textContent = '';
  $('#approve-success').textContent = '';
  const ok = await approveOrder(Number($('#approve-code').value));
  if (ok) $('#approve-code').value = '';
});

$('#refresh-orders').addEventListener('click', async () => {
  try { await loadOrders(); } catch (error) { showDashboard(false); $('#login-error').textContent = error.message; }
});

$('#logout-button').addEventListener('click', async () => {
  try { await api('/api/admin/logout', { method: 'POST', body: '{}' }); } catch { /* expiração já encerra o acesso */ }
  showDashboard(false);
});

// Restaura a sessão administrativa ao carregar a página.
(async () => {
  try {
    await loadOrders();
    showDashboard(true);
  } catch {
    showDashboard(false);
  }
})();