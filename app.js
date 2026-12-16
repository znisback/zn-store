const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const state = {
  products: {}, selectedProduct: null, orderId: null, orderCode: null,
  pollTimer: null, pixKey: '', receiverName: '', customer: null
};
const money = (cents) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  window.setTimeout(() => element.classList.remove('show'), 2600);
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Não foi possível concluir a operação.');
  return data;
}

async function loadConfig() {
  try {
    const config = await api('/api/config');
    state.receiverName = config.receiverName || 'ROBERTO FRANÇA DE JESUS';
    state.products = Object.fromEntries((config.products || []).map((product) => [product.id, product]));
    if (!config.pixReady) $$('.buy-button').forEach((button) => { button.title = 'Pagamento Pix ainda não configurado'; });
  } catch {
    toast('Não foi possível carregar a loja. Atualize a página.');
  }
}

async function loadCurrentCustomer() {
  try {
    const data = await api('/api/auth/me');
    setCustomer(data.customer);
  } catch {
    setCustomer(null);
  }
}

function setCustomer(customer) {
  state.customer = customer || null;
  $('#account-button').textContent = customer ? 'MINHA CONTA' : 'ENTRAR';
  $('#account-button').setAttribute('aria-label', customer ? 'Abrir minha conta' : 'Entrar ou criar conta');
}

function switchTab(tabName) {
  $$('.tab').forEach((tab) => {
    const active = tab.dataset.tab === tabName;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  $('#panel-proxy').hidden = tabName !== 'proxy';
  $('#panel-proxy').classList.toggle('hidden', tabName !== 'proxy');
  $('#panel-mods').hidden = tabName !== 'mods';
  $('#panel-mods').classList.toggle('hidden', tabName !== 'mods');
}

function showAuthMode(mode) {
  const register = mode === 'register';
  $('#login-form').classList.toggle('hidden', register);
  $('#register-form').classList.toggle('hidden', !register);
  $('#show-login').classList.toggle('active', !register);
  $('#show-register').classList.toggle('active', register);
  $('#account-title').innerHTML = register ? 'Criar <span>conta.</span>' : 'Sua <span>conta.</span>';
  $('#login-error').textContent = '';
  $('#register-error').textContent = '';
}

function openAccountModal() {
  $('#account-modal').classList.remove('hidden');
  $('#account-modal').setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  if (state.customer) {
    $('#auth-view').classList.add('hidden');
    $('#account-dashboard').classList.remove('hidden');
    $('#account-customer-name').textContent = `${state.customer.name.split(' ')[0]}.`;
    $('#account-customer-email').textContent = state.customer.email;
    loadAccountOrders();
  } else {
    $('#auth-view').classList.remove('hidden');
    $('#account-dashboard').classList.add('hidden');
    showAuthMode('login');
    $('#login-email').focus();
  }
}

function closeAccountModal() {
  $('#account-modal').classList.add('hidden');
  $('#account-modal').setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
}

function openCheckoutModal() {
  if (!state.customer || !state.selectedProduct) return;
  state.orderId = null;
  state.orderCode = null;
  $('#summary-product').textContent = state.selectedProduct.name;
  $('#summary-price').textContent = money(state.selectedProduct.priceCents);
  $('#checkout-buyer-name').textContent = state.customer.name;
  $('#checkout-buyer-email').textContent = state.customer.email;
  $('#form-error').textContent = '';
  $('#checkout-form').reset();
  $('#buyer-step').classList.remove('hidden');
  $('#pix-step').classList.add('hidden');
  $('#delivery-panel').classList.add('hidden');
  $('#checkout-modal').classList.remove('hidden');
  $('#checkout-modal').setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
}

function openModal(productId) {
  const product = state.products[productId];
  if (!product) return toast('Produto indisponível no momento.');
  state.selectedProduct = product;
  if (!state.customer) return openAccountModal();
  openCheckoutModal();
}

function closeModal() {
  $('#checkout-modal').classList.add('hidden');
  $('#checkout-modal').setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  stopPolling();
}

function stopPolling() {
  if (state.pollTimer) window.clearInterval(state.pollTimer);
  state.pollTimer = null;
}

async function createOrder(event) {
  event.preventDefault();
  if (!state.customer) return toast('Entre na sua conta antes de comprar.');
  const submitButton = $('#create-order');
  const errorBox = $('#form-error');
  errorBox.textContent = '';
  submitButton.disabled = true;
  submitButton.innerHTML = 'CRIANDO PEDIDO...';
  try {
    const data = await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ productId: state.selectedProduct.id })
    });
    state.orderId = data.orderId;
    state.orderCode = data.orderCode;
    state.pixKey = data.pixKey || '';
    state.receiverName = data.receiverName || 'ROBERTO FRANÇA DE JESUS';
    showPixStep();
  } catch (error) {
    errorBox.textContent = error.message;
  } finally {
    submitButton.disabled = false;
    submitButton.innerHTML = 'CRIAR PEDIDO <span>↗</span>';
  }
}

function showPixStep() {
  $('#buyer-step').classList.add('hidden');
  $('#pix-step').classList.remove('hidden');
  $('#order-reference').textContent = `${state.orderCode} · ${state.customer.name}`;
  $('#order-buyer').textContent = `Conta: ${state.customer.email}`;
  $('#pix-key').textContent = state.pixKey || 'Chave Pix não configurada';
  $('#pix-amount').textContent = money(state.selectedProduct.priceCents);
  $('#receiver-name').textContent = `NOME DO RECEBEDOR: ${state.receiverName}`;
  $('#pix-reference-instruction').textContent = `ZN ${state.orderCode} - ${state.customer.name}`;
  $('#payment-status').innerHTML = '<span class="status-pulse"></span><span>O pagamento pode demorar até 5 minutos para aparecer no banco. A confirmação na loja acontece após a conferência e aprovação pelo administrador.</span>';
  stopPolling();
  checkOrderStatus();
  state.pollTimer = window.setInterval(checkOrderStatus, 5000);
}

async function checkOrderStatus() {
  if (!state.orderId) return;
  try {
    const order = await api(`/api/orders/${encodeURIComponent(state.orderId)}`);
    if (order.status !== 'paid') return;
    stopPolling();
    $('#payment-status').innerHTML = '<span class="secure-dot"></span><span>Pagamento conferido e pedido aprovado pelo administrador.</span>';
    $('#delivery-panel').classList.remove('hidden');
    const deliveryLink = $('#delivery-url');
    const tutorialLink = $('#tutorial-url');
    if (order.delivery?.deliveryUrl) {
      deliveryLink.href = order.delivery.deliveryUrl;
      deliveryLink.classList.remove('hidden');
    } else deliveryLink.classList.add('hidden');
    if (order.delivery?.tutorialUrl) {
      tutorialLink.href = order.delivery.tutorialUrl;
      tutorialLink.classList.remove('hidden');
    } else tutorialLink.classList.add('hidden');
    $('#delivery-message').textContent = order.delivery?.deliveryUrl
      ? 'Seu pagamento foi aprovado. O produto está liberado abaixo e também aparece na sua conta.'
      : 'O pedido foi aprovado. O proprietário ainda precisa cadastrar o link de acesso ao produto.';
    loadAccountOrders();
  } catch {
    // Falhas temporárias de rede não mudam o status do pedido.
  }
}

async function copyPix() {
  const text = $('#pix-key').textContent;
  if (!text || text.includes('não configurada')) return toast('A chave Pix ainda não foi configurada.');
  try {
    await navigator.clipboard.writeText(text);
    toast('Chave Pix copiada.');
  } catch {
    toast('Não foi possível copiar automaticamente.');
  }
}

function appendText(parent, tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  parent.append(element);
  return element;
}

async function loadAccountOrders() {
  if (!state.customer) return;
  const container = $('#account-orders');
  container.replaceChildren(appendText(document.createElement('div'), 'p', 'privacy-note', 'Carregando suas compras...'));
  try {
    const data = await api('/api/account/orders');
    container.replaceChildren();
    if (!data.orders?.length) {
      appendText(container, 'p', 'privacy-note', 'Você ainda não realizou nenhuma compra.');
      return;
    }
    data.orders.forEach((order) => {
      const card = document.createElement('article');
      card.className = 'account-order-card';
      const top = document.createElement('div');
      top.className = 'account-order-top';
      appendText(top, 'strong', '', `ID ${order.order_code} · ${order.productName}`);
      appendText(top, 'span', order.status === 'paid' ? 'account-order-status paid' : 'account-order-status', order.status === 'paid' ? 'APROVADO' : 'AGUARDANDO');
      card.append(top);
      appendText(card, 'p', 'account-order-meta', `${money(order.amount_cents)} · ${new Date(order.created_at).toLocaleString('pt-BR')}`);
      if (order.status === 'paid') {
        if (order.delivery?.deliveryUrl) {
          const link = document.createElement('a'); link.className = 'account-delivery-link'; link.href = order.delivery.deliveryUrl;
          link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = 'ACESSAR PRODUTO ↗'; card.append(link);
        }
        if (order.delivery?.tutorialUrl) {
          const link = document.createElement('a'); link.className = 'account-delivery-link secondary'; link.href = order.delivery.tutorialUrl;
          link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = 'ABRIR TUTORIAL ↗'; card.append(link);
        }
        if (!order.delivery?.deliveryUrl && !order.delivery?.tutorialUrl) appendText(card, 'p', 'privacy-note', 'Compra aprovada. O link do produto ainda não foi cadastrado.');
      } else {
        appendText(card, 'p', 'privacy-note', 'O pedido será atualizado depois da conferência do Pix pelo administrador.');
      }
      container.append(card);
    });
  } catch (error) {
    container.replaceChildren(appendText(document.createElement('div'), 'p', 'form-error', error.message));
  }
}

async function completeAuthentication(customer) {
  setCustomer(customer);
  $('#login-password').value = '';
  $('#register-password').value = '';
  $('#register-confirm').value = '';
  if (state.selectedProduct) {
    closeAccountModal();
    openCheckoutModal();
  } else {
    $('#auth-view').classList.add('hidden');
    $('#account-dashboard').classList.remove('hidden');
    $('#account-customer-name').textContent = `${customer.name.split(' ')[0]}.`;
    $('#account-customer-email').textContent = customer.email;
    loadAccountOrders();
  }
}

$$('.tab').forEach((tab) => tab.addEventListener('click', () => switchTab(tab.dataset.tab)));
$$('[data-buy]').forEach((button) => button.addEventListener('click', () => openModal(button.dataset.buy)));
$('#close-modal').addEventListener('click', closeModal);
$('#checkout-modal').addEventListener('click', (event) => { if (event.target === $('#checkout-modal')) closeModal(); });
$('#checkout-form').addEventListener('submit', createOrder);
$('#copy-pix').addEventListener('click', copyPix);

$('#account-button').addEventListener('click', openAccountModal);
$('#account-close').addEventListener('click', closeAccountModal);
$('#account-modal').addEventListener('click', (event) => { if (event.target === $('#account-modal')) closeAccountModal(); });
$('#show-login').addEventListener('click', () => showAuthMode('login'));
$('#show-register').addEventListener('click', () => showAuthMode('register'));
$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#login-error').textContent = '';
  const button = $('#login-submit'); button.disabled = true;
  try {
    const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: $('#login-email').value, password: $('#login-password').value }) });
    await completeAuthentication(data.customer);
  } catch (error) { $('#login-error').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#register-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#register-error').textContent = '';
  const password = $('#register-password').value;
  if (password !== $('#register-confirm').value) return void ($('#register-error').textContent = 'As senhas não coincidem.');
  const button = $('#register-submit'); button.disabled = true;
  try {
    const data = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({
      name: $('#register-name').value, email: $('#register-email').value, password
    }) });
    await completeAuthentication(data.customer);
  } catch (error) { $('#register-error').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#account-refresh').addEventListener('click', loadAccountOrders);
$('#customer-logout').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); } catch { /* a sessão pode já ter expirado */ }
  setCustomer(null);
  closeAccountModal();
  toast('Você saiu da sua conta.');
});
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!$('#checkout-modal').classList.contains('hidden')) closeModal();
  if (!$('#account-modal').classList.contains('hidden')) closeAccountModal();
});

(async () => {
  await loadConfig();
  await loadCurrentCustomer();
})();