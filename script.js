const SUPABASE_URL = 'https://bfvtaagpftjmaxjnawmn.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJmdnRhYWdwZnRqbWF4am5hd21uIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2ODUxNDUsImV4cCI6MjExMjI2MTE0NX0.ZW3VNHwRIkeIhAAmnQGyM5_ECpy8dPeHitUntl_7jA4';
const LOGO_BUCKET = 'store-logos';

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let currentStore = null;
let pendingLogoFile = null;
let selectedChartDays = 7;
let catalog = [];
let orders = [];
let transactions = [];

function getUrlParams() {
  const searchParams = new URLSearchParams(window.location.search || '');
  if (searchParams.get('portal') === 'cliente' && searchParams.get('loja')) {
    return searchParams;
  }

  const rawHash = (window.location.hash || '').replace(/^#/, '');
  const cleanHash = rawHash.startsWith('?') ? rawHash.slice(1) : rawHash;
  const hashParams = new URLSearchParams(cleanHash);
  if (hashParams.get('portal') === 'cliente' && hashParams.get('loja')) {
    return hashParams;
  }

  return searchParams;
}

const urlParams = getUrlParams();
const isPublicPortal = urlParams.get('portal') === 'cliente' && Boolean(urlParams.get('loja'));

// Link de recuperação de senha do Supabase: volta com type=recovery no hash
// (fluxo implícito) ou ?code= (PKCE). Nunca na vitrine pública do cliente.
function isPasswordRecoveryLink() {
  if (isPublicPortal) return false;
  const hash = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
  const search = new URLSearchParams(window.location.search || '');
  return hash.get('type') === 'recovery' || search.get('type') === 'recovery';
}
let passwordRecoveryActive = isPasswordRecoveryLink();

function showScreen(screenId) {
  ['authScreen', 'recoveryScreen', 'publicPortalScreen', 'appContainer'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', id !== screenId);
  });
}

function showToast(message) {
  const toast = document.getElementById('toastBanner');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.remove('hidden');
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => toast.classList.add('hidden'), 3500);
}

function formatBRL(v) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// Escapa texto de dados (cliente, loja, catálogo...) antes de ir para innerHTML/atributos.
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// Só aceita URLs de imagem http(s)/blob/data:image (logo da loja e pré-visualização).
function safeImageUrl(url) {
  const value = String(url || '').trim();
  return /^(https?:|blob:|data:image\/)/i.test(value) ? value : '';
}

function formatDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function getBadgeClass(s) {
  if (s === 'Concluído') return 'badge-concluido';
  if (s === 'Em andamento') return 'badge-andamento';
  return 'badge-pendente';
}

function getStoreInitials(name = 'OR') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'OR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function renderBrandLogo(elementId, logoUrl, storeName = 'Orbia') {
  const el = document.getElementById(elementId);
  if (!el) return;
  const safeLogo = safeImageUrl(logoUrl);
  if (safeLogo) {
    el.innerHTML = `<img src="${escapeHtml(safeLogo)}" alt="Logo de ${escapeHtml(storeName)}" />`;
  } else {
    el.textContent = getStoreInitials(storeName);
  }
}

function syncAllStoreVisuals() {
  if (!currentStore) return;
  const { name, nicho, logo_url } = currentStore;
  document.getElementById('topbarStoreName').textContent = name;
  document.getElementById('heroStoreName').textContent = `${name}!`;
  document.getElementById('heroStoreSubtitle').textContent = `Operação ${nicho} — Gerencie seu negócio de forma simples e eficiente.`;
  document.getElementById('storeNameInput').value = name;
  document.getElementById('nichoSelect').value = nicho;

  renderBrandLogo('heroStoreLogo', logo_url, name);
  renderBrandLogo('topbarAvatar', logo_url, name);
  renderBrandLogo('settingsLogoPreview', logo_url, name);
}

// RELÓGIO E DATA AO VIVO NA TOPBAR
function startLiveClock() {
  const days = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const update = () => {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    const dateEl = document.getElementById('liveDateText');
    const clockEl = document.getElementById('liveClockText');
    if (dateEl) dateEl.textContent = `${dd}/${mm}/${yyyy} - ${days[now.getDay()]}`;
    if (clockEl) clockEl.textContent = `${hh}:${min}`;
  };
  update();
  setInterval(update, 15000);
}

// NAVEGAÇÃO ENTRE ABAS
function switchTab(tabName, focusId = null) {
  document.querySelectorAll('.nav-btn[data-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-section').forEach((s) => {
    s.classList.toggle('active', s.id === `tab-${tabName}`);
  });
  document.querySelector('.sidebar')?.classList.remove('open');

  if (focusId) {
    setTimeout(() => document.getElementById(focusId)?.focus(), 60);
  }
}

document.querySelectorAll('.nav-btn[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.querySelectorAll('[data-goto]').forEach((el) => {
  el.addEventListener('click', () => switchTab(el.dataset.goto, el.dataset.focus || null));
});

document.getElementById('topStorePill')?.addEventListener('click', () => switchTab('configuracoes'));
document.getElementById('btnMobileMenu')?.addEventListener('click', () => {
  document.querySelector('.sidebar')?.classList.toggle('open');
});

// LOGIN EMAIL/SENHA
document.getElementById('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  const feedback = document.getElementById('authFeedback');

  feedback.textContent = 'Entrando...';
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    feedback.textContent = `Erro ao entrar: ${error.message}`;
    return;
  }
  currentUser = data.user;
  await loadMerchantWorkspace();
});

// CADASTRO EMAIL/SENHA
document.getElementById('btnRegister').addEventListener('click', async () => {
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  const storeName = document.getElementById('authStoreName').value.trim() || 'Minha Loja Delivery';
  const feedback = document.getElementById('authFeedback');

  if (!email || password.length < 6) {
    feedback.textContent = 'Preencha um e-mail válido e senha com pelo menos 6 caracteres.';
    return;
  }

  feedback.textContent = 'Criando conta e loja...';
  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) {
    feedback.textContent = `Erro no cadastro: ${error.message}`;
    return;
  }

  if (data.user) {
    currentUser = data.user;
    await createInitialStore(storeName, 'Delivery');
    await loadMerchantWorkspace();
  }
});

// LOGIN GOOGLE
document.getElementById('btnGoogleLogin')?.addEventListener('click', async () => {
  const feedback = document.getElementById('authFeedback');
  feedback.textContent = 'Redirecionando para o Google...';
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}${window.location.pathname}` }
  });
  if (error) feedback.textContent = `Erro no Google: ${error.message}`;
});

// ESQUECI MINHA SENHA (e-mail de recuperação via Supabase)
document.getElementById('btnForgotPassword')?.addEventListener('click', async () => {
  const email = document.getElementById('authEmail').value.trim();
  const feedback = document.getElementById('authFeedback');
  if (!email) {
    feedback.textContent = 'Digite seu e-mail no campo acima e toque em "Esqueci minha senha" de novo.';
    document.getElementById('authEmail').focus();
    return;
  }
  feedback.textContent = 'Enviando...';
  const { error } = await sb.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}${window.location.pathname}`
  });
  if (error) {
    // Não revelar se a conta existe; só orientar a tentar de novo.
    feedback.textContent = 'Não foi possível enviar agora. Confira o e-mail e tente de novo em alguns minutos.';
    return;
  }
  feedback.textContent = 'Se o e-mail estiver cadastrado, enviamos o link de recuperação. Confira sua caixa de entrada e o spam.';
});

// DEFINIR NOVA SENHA (após clicar no link do e-mail)
document.getElementById('recoveryForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const password = document.getElementById('recoveryPassword').value;
  const confirm = document.getElementById('recoveryPasswordConfirm').value;
  const feedback = document.getElementById('recoveryFeedback');
  if (password.length < 6) {
    feedback.textContent = 'A nova senha precisa ter pelo menos 6 caracteres.';
    return;
  }
  if (password !== confirm) {
    feedback.textContent = 'As senhas não conferem. Digite a mesma senha nos dois campos.';
    return;
  }
  feedback.textContent = 'Salvando nova senha...';
  const { data, error } = await sb.auth.updateUser({ password });
  if (error) {
    feedback.textContent = 'Não foi possível salvar. O link pode ter expirado — peça um novo em "Esqueci minha senha" na tela de login.';
    return;
  }
  passwordRecoveryActive = false;
  history.replaceState(null, '', `${window.location.origin}${window.location.pathname}`);
  currentUser = data.user;
  showToast('Senha alterada com sucesso!');
  await loadMerchantWorkspace();
});

document.getElementById('btnLogout').addEventListener('click', async () => {
  await sb.auth.signOut();
  currentUser = null;
  currentStore = null;
  pendingLogoFile = null;
  showScreen('authScreen');
});

async function createInitialStore(storeName, nicho = 'Delivery') {
  const { data: existing } = await sb
    .from('stores')
    .select('*')
    .eq('owner_id', currentUser.id)
    .limit(1);

  if (existing && existing.length > 0) return existing[0];

  const { data: newStore, error } = await sb
    .from('stores')
    .insert({ owner_id: currentUser.id, name: storeName, nicho, logo_url: null })
    .select()
    .single();

  if (error) throw new Error(error.message);

  if (newStore) {
    await sb.from('catalog_items').insert([
      { store_id: newStore.id, name: 'Combo Especial da Casa', duration: '35 min', price: 38 },
      { store_id: newStore.id, name: 'Bebida / Acompanhamento', duration: '15 min', price: 12 }
    ]);
  }
  return newStore;
}

async function loadMerchantWorkspace() {
  const feedback = document.getElementById('authFeedback');
  try {
    let { data: stores, error } = await sb
      .from('stores')
      .select('*')
      .eq('owner_id', currentUser.id)
      .limit(1);

    if (error) {
      feedback.textContent = `Erro ao buscar loja: ${error.message}`;
      showScreen('authScreen');
      return;
    }

    if (!stores || stores.length === 0) {
      const fallbackName =
        document.getElementById('authStoreName').value.trim() ||
        currentUser.user_metadata?.full_name ||
        'Minha Loja';
      const created = await createInitialStore(fallbackName, 'Delivery');
      stores = created ? [created] : [];
    }

    currentStore = stores[0];
    pendingLogoFile = null;
    const fileInput = document.getElementById('storeLogoFile');
    if (fileInput) fileInput.value = '';

    showScreen('appContainer');
    feedback.textContent = '';
    syncAllStoreVisuals();

    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    const portalLink = `${baseUrl}?loja=${currentStore.id}&portal=cliente`;
    document.getElementById('clientPortalUrl').value = portalLink;
    document.getElementById('btnOpenPortalTab').href = portalLink;

    await refreshAllData();
  } catch (err) {
    feedback.textContent = `Erro: ${err.message || err}`;
    showScreen('authScreen');
  }
}

async function refreshAllData() {
  if (!currentStore) return;
  const [catRes, ordRes, txRes] = await Promise.all([
    sb.from('catalog_items').select('*').eq('store_id', currentStore.id).order('created_at', { ascending: false }),
    sb.from('orders').select('*').eq('store_id', currentStore.id).order('created_at', { ascending: false }),
    sb.from('transactions').select('*').eq('store_id', currentStore.id).order('tx_date', { ascending: false })
  ]);

  catalog = catRes.data || [];
  orders = ordRes.data || [];
  transactions = txRes.data || [];

  renderCatalogSelect();
  renderAll();
}

// UPLOAD E PRÉ-VISUALIZAÇÃO DA LOGO
document.getElementById('storeLogoFile').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) {
    pendingLogoFile = null;
    renderBrandLogo('settingsLogoPreview', currentStore?.logo_url, currentStore?.name);
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    showToast('Escolha uma imagem de até 2 MB.');
    e.target.value = '';
    pendingLogoFile = null;
    return;
  }
  pendingLogoFile = file;
  renderBrandLogo('settingsLogoPreview', URL.createObjectURL(file), currentStore?.name || 'Loja');
});

async function uploadStoreLogo(file, storeId) {
  const rawExt = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ext = rawExt || 'png';
  const filePath = `${storeId}/logo-${Date.now()}.${ext}`;

  const { error: uploadError } = await sb.storage
    .from(LOGO_BUCKET)
    .upload(filePath, file, { cacheControl: '3600', upsert: true });

  if (uploadError) throw new Error(`Falha ao enviar logo: ${uploadError.message}`);
  const { data } = sb.storage.from(LOGO_BUCKET).getPublicUrl(filePath);
  return data.publicUrl;
}

document.getElementById('btnSaveStoreSettings').addEventListener('click', async () => {
  if (!currentStore) return;
  const newName = document.getElementById('storeNameInput').value.trim() || 'Minha Loja';
  const newNicho = document.getElementById('nichoSelect').value;
  let newLogoUrl = currentStore.logo_url || null;

  try {
    if (pendingLogoFile) {
      newLogoUrl = await uploadStoreLogo(pendingLogoFile, currentStore.id);
    }

    const { error } = await sb
      .from('stores')
      .update({ name: newName, nicho: newNicho, logo_url: newLogoUrl })
      .eq('id', currentStore.id);

    if (error) {
      showToast(`Erro ao salvar: ${error.message}`);
      return;
    }

    currentStore.name = newName;
    currentStore.nicho = newNicho;
    currentStore.logo_url = newLogoUrl;
    pendingLogoFile = null;
    document.getElementById('storeLogoFile').value = '';
    syncAllStoreVisuals();
    showToast('Identidade visual e dados da loja atualizados!');
  } catch (err) {
    showToast(err.message || 'Erro ao salvar configurações.');
  }
});

// PORTAL PÚBLICO DO CLIENTE
async function initPublicPortal(storeId) {
  showScreen('publicPortalScreen');
  const { data: store, error: storeError } = await sb.from('stores').select('id,name,nicho,logo_url').eq('id', storeId).single();
  if (storeError || !store) {
    document.getElementById('publicStoreName').textContent = 'Loja não encontrada';
    return;
  }

  document.getElementById('publicStoreName').textContent = store.name;
  document.getElementById('publicStoreNicho').textContent = store.nicho;
  renderBrandLogo('publicStoreLogo', store.logo_url, store.name);

  const { data: items } = await sb.from('catalog_items').select('id,name,price').eq('store_id', storeId);
  const select = document.getElementById('pubServiceSelect');
  // O preço aparece só para exibição. Quem define nome e preço do pedido é o
  // servidor (função criar_pedido_publico), a partir do id do item — nada de
  // preço/status vindos do navegador.
  select.innerHTML = (items || []).length
    ? items.map((i) => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)} — ${formatBRL(i.price)}</option>`).join('')
    : '<option value="">Atendimento Geral (A combinar)</option>';

  const form = document.getElementById('publicOrderForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const feedback = document.getElementById('publicFeedback');
    const submitBtn = form.querySelector('button[type="submit"]');
    const itemId = select.value;
    const clientName = document.getElementById('pubClientName').value.trim();
    const clientPhone = document.getElementById('pubClientPhone').value.replace(/\D/g, '');
    const notes = document.getElementById('pubNotes').value.trim();
    const orderDate = document.getElementById('pubOrderDate').value;
    if (clientName.length < 2 || clientName.length > 120 ||
        clientPhone.length < 10 || clientPhone.length > 15 ||
        notes.length > 500 || !orderDate) {
      feedback.textContent =
        'Confira os dados: nome, WhatsApp com DDD, data/horário e observações até 500 caracteres.';
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    try {
      const { data, error } = await sb.rpc('criar_pedido_publico', {
        p_store_id: storeId,
        p_cliente_nome: clientName,
        p_cliente_telefone: clientPhone,
        p_observacao: notes || null,
        p_data_pedido: orderDate,
        p_itens: itemId ? [{ item_id: itemId, quantidade: 1 }] : []
      });

      if (error) {
        const msg = String(error.message || '');
        feedback.textContent = msg.includes('muitos pedidos')
          ? 'Você já enviou alguns pedidos há pouco. Aguarde alguns minutos e tente de novo.'
          : msg.includes('item')
            ? 'Esse item não está mais disponível. Atualize a página e escolha outro.'
            : msg.includes('loja')
              ? 'Loja não encontrada. Confira o link e tente de novo.'
              : 'Não foi possível enviar o pedido agora. Confira os dados e tente novamente.';
        return;
      }

      const total = Number(data && data.total);
      feedback.textContent = total > 0
        ? `Pedido enviado com sucesso! Valor: ${formatBRL(total)}. Em breve a loja confirmará no seu WhatsApp.`
        : 'Pedido enviado com sucesso! Em breve a loja confirmará no seu WhatsApp.';
      form.reset();
    } catch {
      feedback.textContent = 'Não foi possível enviar o pedido agora. Verifique sua conexão e tente novamente.';
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

// AÇÕES RÁPIDAS & CÓPIA DE LINK
document.getElementById('btnRefreshData').addEventListener('click', async () => {
  await refreshAllData();
  showToast('Dados sincronizados com a nuvem!');
});

async function copyPortalLink() {
  const url = document.getElementById('clientPortalUrl').value;
  if (!url) return;
  await navigator.clipboard.writeText(url);
  showToast('Link público da loja copiado!');
}

document.getElementById('btnCopyPortalBox').addEventListener('click', copyPortalLink);
document.getElementById('btnSidebarCopyLink').addEventListener('click', copyPortalLink);
document.getElementById('btnTileCopyPortal').addEventListener('click', copyPortalLink);

// PERÍODO DO GRÁFICO
document.querySelectorAll('.period-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.period-btn').forEach((b) => b.classList.toggle('active', b === btn));
    selectedChartDays = Number(btn.dataset.days) || 7;
    renderFinanceChart();
  });
});

// CATÁLOGO
function renderCatalogSelect() {
  const sel = document.getElementById('quickCatalogSelect');
  sel.innerHTML =
    '<option value="">-- Digitar manualmente / Escolher do catálogo --</option>' +
    catalog.map((i) => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)} (${formatBRL(i.price)})</option>`).join('');
}

document.getElementById('quickCatalogSelect').addEventListener('change', (e) => {
  const item = catalog.find((c) => c.id === e.target.value);
  document.getElementById('serviceDesc').value = item ? item.name : '';
  document.getElementById('orderPrice').value = item ? item.price : '';
});

document.getElementById('catalogForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentStore) return;
  await sb.from('catalog_items').insert({
    store_id: currentStore.id,
    name: document.getElementById('catItemName').value.trim(),
    duration: document.getElementById('catItemDuration').value.trim() || '-',
    price: parseFloat(document.getElementById('catItemPrice').value) || 0
  });
  e.target.reset();
  await refreshAllData();
  showToast('Item adicionado ao catálogo!');
});

window.deleteCatalogItem = async function (id) {
  await sb.from('catalog_items').delete().eq('id', id);
  await refreshAllData();
};

// PEDIDOS
document.getElementById('orderForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentStore) return;
  await sb.from('orders').insert({
    store_id: currentStore.id,
    client: document.getElementById('clientName').value.trim(),
    phone: document.getElementById('clientPhone').value.replace(/\D/g, ''),
    service: document.getElementById('serviceDesc').value.trim(),
    order_date: document.getElementById('orderDate').value,
    price: parseFloat(document.getElementById('orderPrice').value) || 0,
    status: 'Pendente',
    origin: 'Painel'
  });
  e.target.reset();
  await refreshAllData();
  showToast('Pedido registrado na fila!');
});

window.updateOrderStatus = async function (id, newStatus) {
  const order = orders.find((o) => o.id === id);
  if (!order || !currentStore) return;
  const shouldLaunchFinance = newStatus === 'Concluído' && !order.paid_to_finance;

  await sb.from('orders').update({
    status: newStatus,
    paid_to_finance: order.paid_to_finance || shouldLaunchFinance
  }).eq('id', id);

  if (shouldLaunchFinance) {
    await sb.from('transactions').insert({
      store_id: currentStore.id,
      description: `Pedido: ${order.service} (${order.client})`,
      origin: 'Pedido',
      type: 'entrada',
      amount: order.price
    });
    showToast(`Concluído e ${formatBRL(order.price)} lançado no Caixa!`);
  }
  await refreshAllData();
};

window.deleteOrder = async function (id) {
  await sb.from('orders').delete().eq('id', id);
  await refreshAllData();
};

window.sendWhatsAppReceipt = async function (id) {
  const order = orders.find((o) => o.id === id);
  if (!order || !currentStore) return;
  const message =
    `*${currentStore.name}*\n` +
    `Olá, ${order.client}! Resumo do seu pedido:\n\n` +
    `• *Item:* ${order.service}\n` +
    `• *Data/Hora:* ${formatDateTime(order.order_date)}\n` +
    `• *Status:* ${order.status}\n` +
    `• *Valor:* ${formatBRL(order.price)}`;

  try { await navigator.clipboard.writeText(message); } catch {}
  let phoneDigits = (order.phone || '').replace(/\D/g, '');
  if (phoneDigits && phoneDigits.length <= 11 && !phoneDigits.startsWith('55')) {
    phoneDigits = `55${phoneDigits}`;
  }
  const waUrl = phoneDigits
    ? `https://wa.me/${phoneDigits}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;
  window.open(waUrl, '_blank', 'noopener,noreferrer');
};

// FINANCEIRO
document.getElementById('financeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentStore) return;
  await sb.from('transactions').insert({
    store_id: currentStore.id,
    description: document.getElementById('finDesc').value.trim(),
    origin: 'Manual',
    type: document.getElementById('finType').value,
    amount: parseFloat(document.getElementById('finAmount').value)
  });
  e.target.reset();
  await refreshAllData();
  showToast('Movimentação registrada!');
});

window.deleteTransaction = async function (id) {
  await sb.from('transactions').delete().eq('id', id);
  await refreshAllData();
};

document.getElementById('filterStatus').addEventListener('change', renderOrders);

// Ações das tabelas via delegação (sem onclick/onchange inline: CSP sem 'unsafe-inline').
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  if (action === 'order-whatsapp') window.sendWhatsAppReceipt(id);
  else if (action === 'order-done') window.updateOrderStatus(id, 'Concluído');
  else if (action === 'order-delete') window.deleteOrder(id);
  else if (action === 'catalog-delete') window.deleteCatalogItem(id);
  else if (action === 'tx-delete') window.deleteTransaction(id);
});

document.addEventListener('change', (e) => {
  const sel = e.target.closest('select[data-action="order-status"]');
  if (sel) window.updateOrderStatus(sel.dataset.id, sel.value);
});

// RENDERIZAÇÃO GERAL E GRÁFICOS SVG
function renderAll() {
  renderDashboardKPIs();
  renderFinanceChart();
  renderStatusDonut();
  renderRecentActivities();
  renderOrders();
  renderCatalog();
  renderFinance();
}

function renderDashboardKPIs() {
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayOrders = orders.filter((o) => String(o.order_date || o.created_at || '').startsWith(todayStr));
  const todayTotal = todayOrders.reduce((acc, o) => acc + Number(o.price || 0), 0);

  const income = transactions.filter((t) => t.type === 'entrada').reduce((a, t) => a + Number(t.amount), 0);
  const expense = transactions.filter((t) => t.type === 'saida').reduce((a, t) => a + Number(t.amount), 0);
  const uniqueClients = new Set(orders.map((o) => (o.phone || o.client || '').trim().toLowerCase()).filter(Boolean)).size;
  const activeOrders = orders.filter((o) => o.status !== 'Concluído').length;

  document.getElementById('kpiTodaySales').textContent = formatBRL(todayTotal);
  document.getElementById('kpiTodayCount').textContent = `↑ ${todayOrders.length} pedido(s) hoje`;
  document.getElementById('kpiTotalIncome').textContent = formatBRL(income);
  document.getElementById('kpiNetBalance').textContent = `Saldo: ${formatBRL(income - expense)}`;
  document.getElementById('kpiClientsCount').textContent = uniqueClients;
  document.getElementById('kpiActiveOrders').textContent = `${activeOrders} em aberto`;
  document.getElementById('kpiCatalogCount').textContent = catalog.length;
}

function renderFinanceChart() {
  const container = document.getElementById('financeChartContainer');
  if (!container) return;

  const buckets = 7;
  const stepDays = Math.max(1, Math.floor(selectedChartDays / buckets));
  const now = new Date();
  const points = [];

  for (let i = buckets - 1; i >= 0; i--) {
    const end = new Date(now);
    end.setDate(now.getDate() - i * stepDays);
    end.setHours(23, 59, 59, 999);

    const start = new Date(end);
    start.setDate(end.getDate() - (stepDays - 1));
    start.setHours(0, 0, 0, 0);

    const txSum = transactions
      .filter((t) => t.type === 'entrada')
      .filter((t) => {
        const d = new Date(t.tx_date || t.created_at);
        return !Number.isNaN(d.getTime()) && d >= start && d <= end;
      })
      .reduce((acc, t) => acc + Number(t.amount || 0), 0);

    const ordSum = orders
      .filter((o) => {
        const d = new Date(o.order_date || o.created_at);
        return !Number.isNaN(d.getTime()) && d >= start && d <= end;
      })
      .reduce((acc, o) => acc + Number(o.price || 0), 0);

    const dd = String(end.getDate()).padStart(2, '0');
    const mm = String(end.getMonth() + 1).padStart(2, '0');
    points.push({ label: `${dd}/${mm}`, value: Math.max(txSum, ordSum) });
  }

  const maxVal = Math.max(...points.map((p) => p.value), 100);
  const w = 620;
  const h = 210;
  const padL = 56;
  const padR = 24;
  const padT = 26;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const coords = points.map((p, idx) => {
    const x = padL + (idx / (points.length - 1)) * plotW;
    const y = padT + plotH - (p.value / maxVal) * plotH;
    return { ...p, x, y };
  });

  const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
  const last = coords[coords.length - 1];

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const y = padT + plotH - ratio * plotH;
    const val = formatBRL(maxVal * ratio).replace(',00', '');
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(148,163,184,0.16)" stroke-dasharray="4 4"/>
      <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="#94a3b8" font-size="10">${val}</text>
    `;
  }).join('');

  const dotsAndLabels = coords.map((c) => `
    <circle cx="${c.x}" cy="${c.y}" r="4.5" fill="#38bdf8" stroke="#081329" stroke-width="2"/>
    <text x="${c.x}" y="${h - 10}" text-anchor="middle" fill="#94a3b8" font-size="10">${c.label}</text>
  `).join('');

  container.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" width="100%" height="215">
      <defs>
        <linearGradient id="areaBlue" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1d7dfa" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="#1d7dfa" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      ${gridLines}
      <path d="${areaPath}" fill="url(#areaBlue)"/>
      <path d="${linePath}" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      ${dotsAndLabels}
      <rect x="${Math.min(last.x - 45, w - 105)}" y="${Math.max(last.y - 26, 4)}" width="94" height="20" rx="10" fill="#09152b" stroke="#38bdf8"/>
      <text x="${Math.min(last.x + 2, w - 58)}" y="${Math.max(last.y - 13, 17)}" text-anchor="middle" fill="#fff" font-size="10" font-weight="700">${formatBRL(last.value)}</text>
    </svg>
  `;
}

function renderStatusDonut() {
  const box = document.getElementById('statusDonutBox');
  if (!box) return;

  const pendente = orders.filter((o) => o.status === 'Pendente').length;
  const andamento = orders.filter((o) => o.status === 'Em andamento').length;
  const concluido = orders.filter((o) => o.status === 'Concluído').length;
  const total = pendente + andamento + concluido;

  const segments = [
    { label: 'Concluídos', count: concluido, color: '#22c55e', dotClass: 'legend-dot-green' },
    { label: 'Em andamento', count: andamento, color: '#38bdf8', dotClass: 'legend-dot-blue' },
    { label: 'Pendentes', count: pendente, color: '#f97316', dotClass: 'legend-dot-orange' }
  ];

  const r = 46;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const arcs = total > 0
    ? segments.map((s) => {
        const dash = (s.count / total) * circ;
        const arc = `<circle cx="60" cy="60" r="${r}" fill="none" stroke="${s.color}" stroke-width="14" stroke-dasharray="${dash} ${circ}" stroke-dashoffset="${-offset}"/>`;
        offset += dash;
        return arc;
      }).join('')
    : `<circle cx="60" cy="60" r="${r}" fill="none" stroke="#1e3a6e" stroke-width="14"/>`;

  box.innerHTML = `
    <svg width="124" height="124" viewBox="0 0 120 120">
      <g transform="rotate(-90 60 60)">${arcs}</g>
      <text x="60" y="56" text-anchor="middle" fill="#94a3b8" font-size="10">Pedidos</text>
      <text x="60" y="73" text-anchor="middle" fill="#fff" font-size="16" font-weight="800">${total}</text>
    </svg>
    <div class="donut-legend">
      ${segments.map((s) => {
        const pct = total > 0 ? Math.round((s.count / total) * 100) : 0;
        return `
          <div class="legend-row">
            <span class="legend-left"><i class="legend-dot ${s.dotClass}"></i>${escapeHtml(s.label)}</span>
            <strong>${pct}%</strong>
          </div>`;
      }).join('')}
    </div>
  `;
}

function renderRecentActivities() {
  const list = document.getElementById('recentActivityList');
  if (!list) return;

  const recentTx = transactions.slice(0, 3);
  if (recentTx.length) {
    list.innerHTML = recentTx.map((t) => `
      <div class="activity-item">
        <div class="activity-left">
          <span class="activity-badge ${t.type === 'entrada' ? 'in' : 'out'}">${t.type === 'entrada' ? '🛒' : '💸'}</span>
          <span class="activity-title">${escapeHtml(t.description)} — ${formatBRL(t.amount)}</span>
        </div>
        <span class="activity-time">${escapeHtml(formatDateTime(t.tx_date))}</span>
      </div>
    `).join('');
    return;
  }

  const recentOrders = orders.slice(0, 3);
  list.innerHTML = recentOrders.length
    ? recentOrders.map((o) => `
        <div class="activity-item">
          <div class="activity-left">
            <span class="activity-badge in">📦</span>
            <span class="activity-title">${escapeHtml(o.client)}: ${escapeHtml(o.service)} — ${formatBRL(o.price)}</span>
          </div>
          <span class="activity-time">${escapeHtml(formatDateTime(o.order_date))}</span>
        </div>
      `).join('')
    : '<p class="panel-subtitle">Nenhuma movimentação recente ainda.</p>';
}

function renderOrders() {
  const filter = document.getElementById('filterStatus').value;
  const tbody = document.getElementById('ordersTableBody');
  const filtered = filter === 'all' ? orders : orders.filter((o) => o.status === filter);

  tbody.innerHTML = filtered.length
    ? filtered.map((o) => `
      <tr>
        <td>${escapeHtml(o.client)}${o.origin === 'Link do Cliente' ? ' <small>(Portal)</small>' : ''}</td>
        <td>${escapeHtml(o.service)}</td>
        <td>${escapeHtml(formatDateTime(o.order_date))}</td>
        <td>${formatBRL(o.price)}</td>
        <td>
          <select data-action="order-status" data-id="${escapeHtml(o.id)}">
            <option value="Pendente" ${o.status === 'Pendente' ? 'selected' : ''}>Pendente</option>
            <option value="Em andamento" ${o.status === 'Em andamento' ? 'selected' : ''}>Em andamento</option>
            <option value="Concluído" ${o.status === 'Concluído' ? 'selected' : ''}>Concluído</option>
          </select>
        </td>
        <td>
          <button class="btn-sm btn-wpp" data-action="order-whatsapp" data-id="${escapeHtml(o.id)}">WhatsApp</button>
          ${o.status !== 'Concluído' ? `<button class="btn-sm btn-done" data-action="order-done" data-id="${escapeHtml(o.id)}">Concluir</button>` : ''}
          <button class="btn-sm btn-del" data-action="order-delete" data-id="${escapeHtml(o.id)}">Excluir</button>
        </td>
      </tr>`).join('')
    : '<tr><td colspan="6">Nenhum pedido encontrado.</td></tr>';
}

function renderCatalog() {
  const tbody = document.getElementById('catalogTableBody');
  tbody.innerHTML = catalog.length
    ? catalog.map((i) => `
      <tr>
        <td>${escapeHtml(i.name)}</td>
        <td>${escapeHtml(i.duration || '-')}</td>
        <td>${formatBRL(i.price)}</td>
        <td><button class="btn-sm btn-del" data-action="catalog-delete" data-id="${escapeHtml(i.id)}">Excluir</button></td>
      </tr>`).join('')
    : '<tr><td colspan="4">Nenhum item cadastrado no catálogo.</td></tr>';
}

function renderFinance() {
  const tbody = document.getElementById('financeTableBody');
  tbody.innerHTML = transactions.length
    ? transactions.map((t) => `
      <tr>
        <td>${escapeHtml(formatDateTime(t.tx_date))}</td>
        <td>${escapeHtml(t.description)}</td>
        <td>${escapeHtml(t.origin)}</td>
        <td class="${t.type === 'entrada' ? 'text-green' : 'text-red'}">${t.type === 'entrada' ? 'Entrada' : 'Saída'}</td>
        <td class="${t.type === 'entrada' ? 'text-green' : 'text-red'}">${t.type === 'entrada' ? '+' : '-'} ${formatBRL(t.amount)}</td>
        <td><button class="btn-sm btn-del" data-action="tx-delete" data-id="${escapeHtml(t.id)}">Excluir</button></td>
      </tr>`).join('')
    : '<tr><td colspan="6">Nenhuma movimentação financeira registrada.</td></tr>';
}

// INICIALIZAÇÃO
(async function initApp() {
  startLiveClock();
  try {
    if (isPublicPortal) {
      await initPublicPortal(urlParams.get('loja'));
      return;
    }

    sb.auth.onAuthStateChange(async (event, authSession) => {
      if (isPublicPortal) return;
      if (event === 'PASSWORD_RECOVERY') {
        passwordRecoveryActive = true;
        showScreen('recoveryScreen');
        return;
      }
      if (passwordRecoveryActive) return;
      if (event === 'SIGNED_IN' && authSession?.user && !currentStore) {
        currentUser = authSession.user;
        await loadMerchantWorkspace();
      }
    });

    const { data: { session } } = await sb.auth.getSession();
    if (passwordRecoveryActive) {
      // Chegou pelo link do e-mail: definir nova senha antes de abrir o painel.
      if (session?.user) currentUser = session.user;
      showScreen('recoveryScreen');
    } else if (session?.user) {
      currentUser = session.user;
      await loadMerchantWorkspace();
    } else {
      showScreen('authScreen');
    }
  } catch (err) {
    console.error('Erro na inicialização:', err);
    showScreen('authScreen');
  }
})();