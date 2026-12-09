const SUPABASE_URL = 'https://bfvtaagpftjmaxjnawmn.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJmdnRhYWdwZnRqbWF4am5hd21uIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2ODUxNDUsImV4cCI6MjExMjI2MTE0NX0.ZW3VNHwRIkeIhAAmnQGyM5_ECpy8dPeHitUntl_7jA4';

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let currentStore = null;
let catalog = [];
let orders = [];
let transactions = [];

const urlParams = new URLSearchParams(window.location.search);
const isPublicPortal = urlParams.get('portal') === 'cliente' && urlParams.get('loja');

// Inicialização
initApp();

async function initApp() {
  try {
    if (isPublicPortal) {
      await initPublicPortal(urlParams.get('loja'));
      return;
    }

    const { data: { session }, error } = await sb.auth.getSession();
    if (error) {
      console.error('Erro ao obter sessão:', error);
      showScreen('authScreen');
      return;
    }

    if (session?.user) {
      currentUser = session.user;
      await loadMerchantWorkspace();
    } else {
      showScreen('authScreen');
    }
  } catch (err) {
    console.error('Erro na inicialização:', err);
    showScreen('authScreen');
  }
}

function showScreen(screenId) {
  ['authScreen', 'publicPortalScreen', 'appContainer'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.classList.toggle('hidden', id !== screenId);
    }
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

// ==================== AUTENTICAÇÃO SAAS ====================
document.getElementById('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  const feedback = document.getElementById('authFeedback');

  feedback.textContent = 'Entrando...';

  try {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });

    if (error) {
      feedback.textContent = `Erro ao entrar: ${error.message}`;
      return;
    }

    currentUser = data.user;
    await loadMerchantWorkspace();
  } catch (err) {
    feedback.textContent = `Falha inesperada ao entrar: ${err.message || err}`;
  }
});

document.getElementById('btnRegister').addEventListener('click', async () => {
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  const storeName = document.getElementById('authStoreName').value.trim() || 'Minha Loja Virtual';
  const feedback = document.getElementById('authFeedback');

  if (!email || password.length < 6) {
    feedback.textContent = 'Preencha um e-mail válido e senha com pelo menos 6 caracteres.';
    return;
  }

  feedback.textContent = 'Criando conta e loja...';

  try {
    const { data, error } = await sb.auth.signUp({ email, password });

    if (error) {
      feedback.textContent = `Erro no cadastro: ${error.message}`;
      return;
    }

    if (data.user) {
      currentUser = data.user;
      await createInitialStore(storeName, 'Delivery');
      await loadMerchantWorkspace();
    } else {
      feedback.textContent = 'Conta criada. Verifique a confirmação de e-mail para entrar.';
    }
  } catch (err) {
    feedback.textContent = `Falha inesperada no cadastro: ${err.message || err}`;
  }
});

document.getElementById('btnLogout').addEventListener('click', async () => {
  try {
    await sb.auth.signOut();
  } catch (err) {
    console.error('Erro ao sair:', err);
  }
  currentUser = null;
  currentStore = null;
  showScreen('authScreen');
});

function getStarterCatalogByNicho(nicho) {
  const presets = {
    'Delivery': [
      { name: 'Combo Especial da Casa', duration: '35 min', price: 38 },
      { name: 'Bebida / Acompanhamento', duration: '15 min', price: 12 },
      { name: 'Taxa de Entrega Padrão', duration: '30 min', price: 8 }
    ],
    'Gráfica Rápida': [
      { name: '500 Cartões de Visita', duration: '24h', price: 65 },
      { name: 'Banner 100x70cm', duration: '4h', price: 85 }
    ],
    'Barbearia': [
      { name: 'Corte Masculino', duration: '40 min', price: 45 },
      { name: 'Barba Completa', duration: '30 min', price: 35 }
    ],
    'Estética / Clínica': [
      { name: 'Avaliação Inicial', duration: '30 min', price: 50 },
      { name: 'Sessão de Procedimento', duration: '60 min', price: 120 }
    ]
  };

  return presets[nicho] || [
    { name: 'Serviço / Produto Principal', duration: '30 min', price: 50 },
    { name: 'Atendimento Avulso', duration: '20 min', price: 30 }
  ];
}

async function createInitialStore(storeName, nicho = 'Delivery') {
  const { data: newStore, error } = await sb
    .from('stores')
    .insert({ owner_id: currentUser.id, name: storeName, nicho })
    .select()
    .single();

  if (error) {
    throw new Error(`Erro ao criar loja inicial: ${error.message}`);
  }

  if (newStore) {
    const starterItems = getStarterCatalogByNicho(nicho).map(item => ({
      store_id: newStore.id,
      ...item
    }));

    const { error: catError } = await sb.from('catalog_items').insert(starterItems);
    if (catError) {
      console.error('Erro ao inserir itens iniciais do catálogo:', catError);
    }
  }
}

// ==================== WORKSPACE DO LOJISTA ====================
async function loadMerchantWorkspace() {
  const feedback = document.getElementById('authFeedback');

  try {
    let { data: stores, error: storeError } = await sb
      .from('stores')
      .select('*')
      .eq('owner_id', currentUser.id)
      .limit(1);

    if (storeError) {
      showScreen('authScreen');
      feedback.textContent = `Erro ao buscar loja: ${storeError.message}`;
      return;
    }

    if (!stores || stores.length === 0) {
      const storeNameInput = document.getElementById('authStoreName')?.value.trim() || 'Minha Loja';
      await createInitialStore(storeNameInput, 'Delivery');
      const res = await sb.from('stores').select('*').eq('owner_id', currentUser.id).limit(1);

      if (res.error) {
        showScreen('authScreen');
        feedback.textContent = `Erro ao carregar loja recém-criada: ${res.error.message}`;
        return;
      }

      stores = res.data;
    }

    if (!stores || stores.length === 0) {
      showScreen('authScreen');
      feedback.textContent = 'Não foi possível localizar ou criar a loja no banco de dados.';
      return;
    }

    currentStore = stores[0];
    showScreen('appContainer');
    feedback.textContent = '';

    document.getElementById('brandTitle').textContent = currentStore.name;
    document.getElementById('storeNameInput').value = currentStore.name;
    document.getElementById('nichoSelect').value = currentStore.nicho;
    document.getElementById('storeSubtitle').textContent = `Painel operacional — ${currentStore.nicho}`;

    const baseUrl = window.location.href.split('?')[0];
    const portalLink = `${baseUrl}?loja=${currentStore.id}&portal=cliente`;
    document.getElementById('clientPortalUrl').value = portalLink;
    document.getElementById('btnOpenPortalTab').href = portalLink;

    await refreshAllData();
  } catch (err) {
    showScreen('authScreen');
    feedback.textContent = `Erro ao abrir painel: ${err.message || err}`;
  }
}

async function refreshAllData() {
  if (!currentStore) return;

  const [catRes, ordRes, txRes] = await Promise.all([
    sb.from('catalog_items').select('*').eq('store_id', currentStore.id).order('created_at', { ascending: false }),
    sb.from('orders').select('*').eq('store_id', currentStore.id).order('created_at', { ascending: false }),
    sb.from('transactions').select('*').eq('store_id', currentStore.id).order('tx_date', { ascending: false })
  ]);

  if (catRes.error) console.error('Erro ao carregar catálogo:', catRes.error);
  if (ordRes.error) console.error('Erro ao carregar pedidos:', ordRes.error);
  if (txRes.error) console.error('Erro ao carregar transações:', txRes.error);

  catalog = catRes.data || [];
  orders = ordRes.data || [];
  transactions = txRes.data || [];

  renderCatalogSelect();
  renderAll();
}

document.getElementById('btnRefreshData').addEventListener('click', async () => {
  await refreshAllData();
  showToast('Dados sincronizados com a nuvem!');
});

document.getElementById('btnSaveStoreSettings').addEventListener('click', async () => {
  if (!currentStore) return;
  const newName = document.getElementById('storeNameInput').value.trim() || 'Minha Loja';
  const newNicho = document.getElementById('nichoSelect').value;

  const { error } = await sb
    .from('stores')
    .update({ name: newName, nicho: newNicho })
    .eq('id', currentStore.id);

  if (!error) {
    currentStore.name = newName;
    currentStore.nicho = newNicho;
    document.getElementById('brandTitle').textContent = newName;
    document.getElementById('storeSubtitle').textContent = `Painel operacional — ${newNicho}`;
    showToast('Configurações da loja salvas na nuvem!');
  } else {
    showToast(`Erro ao salvar: ${error.message}`);
  }
});

// ==================== PORTAL PÚBLICO DO CLIENTE ====================
async function initPublicPortal(storeId) {
  showScreen('publicPortalScreen');

  const { data: store, error } = await sb.from('stores').select('*').eq('id', storeId).single();
  if (error || !store) {
    document.getElementById('publicStoreName').textContent = 'Loja não encontrada';
    return;
  }

  document.getElementById('publicStoreName').textContent = store.name;
  document.getElementById('publicStoreNicho').textContent = store.nicho;

  const { data: items } = await sb.from('catalog_items').select('*').eq('store_id', storeId);
  const select = document.getElementById('pubServiceSelect');
  select.innerHTML = (items || []).length
    ? items.map(i => `<option value="${i.id}" data-name="${i.name}" data-price="${i.price}">${i.name} — ${formatBRL(i.price)}</option>`).join('')
    : '<option value="" data-name="Atendimento Geral" data-price="0">Atendimento Geral (A combinar)</option>';

  document.getElementById('publicOrderForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const opt = select.options[select.selectedIndex];
    const notes = document.getElementById('pubNotes').value.trim();
    const serviceLabel = notes ? `${opt.dataset.name} — Obs: ${notes}` : opt.dataset.name;

    const { error: insertError } = await sb.from('orders').insert({
      store_id: storeId,
      client: document.getElementById('pubClientName').value.trim(),
      phone: document.getElementById('pubClientPhone').value.replace(/\D/g, ''),
      service: serviceLabel,
      order_date: document.getElementById('pubOrderDate').value,
      price: parseFloat(opt.dataset.price) || 0,
      status: 'Pendente',
      origin: 'Link do Cliente'
    });

    const fb = document.getElementById('publicFeedback');
    if (insertError) {
      fb.textContent = 'Erro ao enviar solicitação. Tente novamente.';
      return;
    }

    e.target.reset();
    fb.textContent = 'Solicitação enviada com sucesso! O lojista já recebeu seu pedido.';
  });
}

// ==================== NAVEGAÇÃO E AÇÕES ====================
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const tabName = btn.dataset.tab;
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-section').forEach(s => s.classList.toggle('active', s.id === `tab-${tabName}`));
    const titles = {
      dashboard: 'Visão Geral',
      agendamentos: 'Agendamentos & Pedidos',
      catalogo: 'Catálogo & Serviços',
      financeiro: 'Controle Financeiro',
      portal: 'Link do Cliente'
    };
    document.getElementById('pageTitle').textContent = titles[tabName];
  });
});

document.getElementById('btnQuickNew').addEventListener('click', () => {
  document.querySelector('[data-tab="agendamentos"]').click();
  document.getElementById('clientName').focus();
});

async function copyPortalLink() {
  const input = document.getElementById('clientPortalUrl');
  await navigator.clipboard.writeText(input.value);
  showToast('Link exclusivo da sua loja copiado!');
}
document.getElementById('btnCopyClientLink').addEventListener('click', copyPortalLink);
document.getElementById('btnCopyPortalBox').addEventListener('click', copyPortalLink);

// Catálogo CRUD
function renderCatalogSelect() {
  const sel = document.getElementById('quickCatalogSelect');
  sel.innerHTML =
    '<option value="">-- Digitar manualmente / Escolher do catálogo --</option>' +
    catalog.map(i => `<option value="${i.id}">${i.name} (${formatBRL(i.price)})</option>`).join('');
}

document.getElementById('quickCatalogSelect').addEventListener('change', (e) => {
  const item = catalog.find(c => c.id === e.target.value);
  if (!item) {
    document.getElementById('serviceDesc').value = '';
    document.getElementById('orderPrice').value = '';
    document.getElementById('serviceDesc').focus();
    return;
  }
  document.getElementById('serviceDesc').value = item.name;
  document.getElementById('orderPrice').value = item.price;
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
  showToast('Item salvo no catálogo!');
});

window.deleteCatalogItem = async function(id) {
  await sb.from('catalog_items').delete().eq('id', id);
  await refreshAllData();
};

// Pedidos CRUD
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
  showToast('Agendamento salvo na nuvem!');
});

window.updateOrderStatus = async function(id, newStatus) {
  const order = orders.find(o => o.id === id);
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
      origin: 'Agendamento',
      type: 'entrada',
      amount: order.price
    });
    showToast(`Pedido concluído e ${formatBRL(order.price)} lançado no Financeiro!`);
  }

  await refreshAllData();
};

window.deleteOrder = async function(id) {
  await sb.from('orders').delete().eq('id', id);
  await refreshAllData();
};

window.sendWhatsAppReceipt = async function(id) {
  const order = orders.find(o => o.id === id);
  if (!order || !currentStore) return;

  const message =
    `*${currentStore.name}*\n` +
    `Olá, ${order.client}! Resumo do seu atendimento:\n\n` +
    `• *Serviço/Pedido:* ${order.service}\n` +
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
  showToast('Mensagem aberta no WhatsApp!');
};

// Financeiro CRUD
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
  showToast('Lançamento financeiro registrado!');
});

window.deleteTransaction = async function(id) {
  await sb.from('transactions').delete().eq('id', id);
  await refreshAllData();
};

document.getElementById('filterStatus').addEventListener('change', renderOrders);

// ==================== RENDERIZAÇÃO ====================
function formatBRL(v) {
  return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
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

function renderAll() {
  renderDashboard();
  renderOrders();
  renderCatalog();
  renderFinance();
}

function renderDashboard() {
  const activeCount = orders.filter(o => o.status !== 'Concluído').length;
  const income = transactions.filter(t => t.type === 'entrada').reduce((a, t) => a + Number(t.amount), 0);
  const expense = transactions.filter(t => t.type === 'saida').reduce((a, t) => a + Number(t.amount), 0);

  document.getElementById('dashActiveOrders').textContent = activeCount;
  document.getElementById('dashIncome').textContent = formatBRL(income);
  document.getElementById('dashExpense').textContent = formatBRL(expense);
  document.getElementById('dashBalance').textContent = formatBRL(income - expense);

  const tbody = document.getElementById('dashRecentTable');
  const recent = orders.slice(0, 5);
  tbody.innerHTML = recent.length
    ? recent.map(o => `
      <tr>
        <td>${o.client}</td>
        <td>${o.service}</td>
        <td>${formatDateTime(o.order_date)}</td>
        <td>${formatBRL(o.price)}</td>
        <td><span class="badge ${getBadgeClass(o.status)}">${o.status}</span></td>
      </tr>`).join('')
    : '<tr><td colspan="5">Nenhum agendamento cadastrado ainda.</td></tr>';
}

function renderOrders() {
  const filter = document.getElementById('filterStatus').value;
  const tbody = document.getElementById('ordersTableBody');
  const filtered = filter === 'all' ? orders : orders.filter(o => o.status === filter);

  tbody.innerHTML = filtered.length
    ? filtered.map(o => `
      <tr>
        <td>${o.client}${o.origin === 'Link do Cliente' ? ' <small>(Portal)</small>' : ''}</td>
        <td>${o.service}</td>
        <td>${formatDateTime(o.order_date)}</td>
        <td>${formatBRL(o.price)}</td>
        <td>
          <select onchange="updateOrderStatus('${o.id}', this.value)">
            <option value="Pendente" ${o.status === 'Pendente' ? 'selected' : ''}>Pendente</option>
            <option value="Em andamento" ${o.status === 'Em andamento' ? 'selected' : ''}>Em andamento</option>
            <option value="Concluído" ${o.status === 'Concluído' ? 'selected' : ''}>Concluído</option>
          </select>
        </td>
        <td>
          <button class="btn-sm btn-wpp" onclick="sendWhatsAppReceipt('${o.id}')">WhatsApp</button>
          ${o.status !== 'Concluído' ? `<button class="btn-sm btn-done" onclick="updateOrderStatus('${o.id}', 'Concluído')">Concluir</button>` : ''}
          <button class="btn-sm btn-del" onclick="deleteOrder('${o.id}')">Excluir</button>
        </td>
      </tr>`).join('')
    : '<tr><td colspan="6">Nenhum registro encontrado.</td></tr>';
}

function renderCatalog() {
  const tbody = document.getElementById('catalogTableBody');
  tbody.innerHTML = catalog.length
    ? catalog.map(i => `
      <tr>
        <td>${i.name}</td>
        <td>${i.duration || '-'}</td>
        <td>${formatBRL(i.price)}</td>
        <td><button class="btn-sm btn-del" onclick="deleteCatalogItem('${i.id}')">Excluir</button></td>
      </tr>`).join('')
    : '<tr><td colspan="4">Nenhum item cadastrado no catálogo.</td></tr>';
}

function renderFinance() {
  const tbody = document.getElementById('financeTableBody');
  tbody.innerHTML = transactions.length
    ? transactions.map(t => `
      <tr>
        <td>${formatDateTime(t.tx_date)}</td>
        <td>${t.description}</td>
        <td>${t.origin}</td>
        <td class="${t.type === 'entrada' ? 'text-green' : 'text-red'}">${t.type === 'entrada' ? 'Entrada' : 'Saída'}</td>
        <td class="${t.type === 'entrada' ? 'text-green' : 'text-red'}">${t.type === 'entrada' ? '+' : '-'} ${formatBRL(t.amount)}</td>
        <td><button class="btn-sm btn-del" onclick="deleteTransaction('${t.id}')">Excluir</button></td>
      </tr>`).join('')
    : '<tr><td colspan="6">Nenhuma movimentação financeira registrada.</td></tr>';
}