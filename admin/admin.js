import { productOrderUrl } from '../product-order.js';

const byId = (id) => document.getElementById(id);
const categories = {
  cosmeticos: 'Cosméticos',
  higiene: 'Higiene pessoal',
  perfumaria: 'Perfumaria',
};
const statuses = {
  draft: 'Rascunho',
  preview: 'Teste no site',
  published: 'Publicado',
  archived: 'Arquivado',
};
const productFields = {
  name: byId('product-name'),
  brand: byId('product-brand'),
  size: byId('product-size'),
  category: byId('product-category'),
  description: byId('product-description'),
  verification: byId('product-verification'),
};
const settingsFields = {
  heroDescription: byId('hero-description'),
  whatsapp: byId('whatsapp'),
  address: byId('address'),
  hours: byId('hours'),
  notice: byId('notice'),
};
const tabs = [byId('products-tab'), byId('settings-tab')];
const unconfigured = 'O acesso administrativo está pendente de configuração no servidor.';
const imageInput = byId('product-image');
const productForm = byId('product-form');
const settingsForm = byId('settings-form');

let content = null;
let editing = null;
let editorDirty = false;
let settingsDirty = false;
let preview = null;
let busy = false;
let conflicted = false;

class RequestError extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

async function api(path, { method = 'GET', data, image } = {}) {
  const response = await fetch(`/api/admin/${path}`, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: data ? { 'Content-Type': 'application/json' } : image ? { 'Content-Type': image.type } : undefined,
    body: data ? JSON.stringify(data) : image,
  });
  if (!response.ok) throw new RequestError(response.status);
  return response.status === 204 ? null : response.json();
}

function report(id, message = '', error = false) {
  const target = byId(id);
  target.textContent = message;
  target.dataset.tone = error ? 'error' : 'info';
}

function failureMessage(error) {
  return {
    400: 'Confira os campos e tente novamente.',
    403: 'Abra o painel pelo endereço oficial e tente novamente.',
    413: 'O arquivo ultrapassa o limite de 2 MB.',
    415: 'Escolha uma imagem em JPG, PNG ou WebP.',
    429: 'Muitas tentativas. Aguarde um pouco antes de tentar novamente.',
    503: unconfigured,
  }[error.status] || 'O serviço está indisponível. Tente novamente em instantes.';
}

function setBusy(value) {
  busy = value;
  byId('dashboard').setAttribute('aria-busy', String(value));
  byId('reload-content').disabled = value;
  byId('logout').disabled = value;
  byId('new-product').disabled = value || conflicted;
  byId('product-fields').disabled = value || conflicted;
  byId('settings-fields').disabled = value || conflicted;
  byId('close-editor').disabled = value;
  for (const button of byId('products').querySelectorAll('button')) {
    button.disabled = value || conflicted;
  }
  byId('publish-product').disabled = value || conflicted || !canPublish();
  byId('publish-preview').disabled = value || conflicted || !canPublishPreview();
}

function closePreview() {
  preview = null;
  byId('product-preview').hidden = true;
  byId('publish-product').disabled = true;
  byId('publish-preview').disabled = true;
}

function closeEditor() {
  editing = null;
  editorDirty = false;
  closePreview();
  productForm.reset();
  byId('current-image').removeAttribute('src');
  byId('editor').hidden = true;
  report('editor-feedback');
}

function showLogin({ configured = true, message = '', retry = false, focus = false } = {}) {
  content = null;
  settingsDirty = false;
  conflicted = false;
  closeEditor();
  settingsForm.reset();
  byId('products').replaceChildren();
  byId('loading').hidden = true;
  byId('dashboard').hidden = true;
  byId('dashboard-content').hidden = true;
  byId('logout').hidden = true;
  byId('login-view').hidden = false;
  byId('login-form').reset();
  byId('password').disabled = !configured;
  byId('login-button').disabled = !configured;
  byId('retry-login').hidden = !retry;
  report('login-feedback', message, Boolean(message));
  if (focus) byId(configured ? 'password' : 'login-title').focus();
}

async function checkSession() {
  byId('retry-login').disabled = true;
  try {
    const session = await api('session');
    if (session.authenticated) {
      await openDashboard();
      return;
    }
    showLogin({
      configured: session.configured,
      message: session.configured ? '' : unconfigured,
      retry: !session.configured,
    });
  } catch (error) {
    showLogin({ configured: false, message: failureMessage(error), retry: true });
  } finally {
    byId('retry-login').disabled = false;
  }
}

async function openDashboard() {
  byId('login-view').hidden = true;
  byId('loading').hidden = true;
  byId('dashboard').hidden = false;
  byId('logout').hidden = false;
  selectTab(tabs[0]);
  byId('dashboard-title').focus();
  await loadContent();
}

function apiFailure(error, feedbackId) {
  if (error.status === 401) {
    showLogin({ message: 'Sua sessão expirou. Entre novamente para acessar o painel.', focus: true });
    return;
  }
  if (error.status === 409) {
    conflicted = true;
    report('dashboard-feedback', 'Os dados foram alterados em outra sessão. Recarregue os dados e revise antes de salvar.', true);
    byId('reload-content').focus();
    return;
  }
  report(feedbackId, failureMessage(error), true);
}

async function loadContent({ reloaded = false } = {}) {
  setBusy(true);
  report('dashboard-feedback', 'Carregando dados do site…');
  try {
    content = await api('content');
    conflicted = false;
    closeEditor();
    fillSettings();
    renderProducts();
    byId('dashboard-content').hidden = false;
    report('dashboard-feedback', reloaded ? 'Dados atualizados.' : '');
  } catch (error) {
    apiFailure(error, 'dashboard-feedback');
  } finally {
    setBusy(false);
  }
}

async function saveContent(snapshot, feedbackId, successMessage) {
  if (busy || conflicted) return false;
  setBusy(true);
  report(feedbackId, 'Salvando…');
  try {
    const saved = await api('content', { method: 'PUT', data: snapshot });
    content = saved?.products && saved?.settings ? saved : await api('content');
    renderProducts();
    report(feedbackId, successMessage);
    return true;
  } catch (error) {
    report(feedbackId);
    apiFailure(error, feedbackId);
    return false;
  } finally {
    setBusy(false);
    if (conflicted) byId('reload-content').focus();
  }
}

function selectTab(active, focus = false) {
  for (const tab of tabs) {
    const selected = tab === active;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    byId(tab.getAttribute('aria-controls')).hidden = !selected;
  }
  if (focus) active.focus();
}

function formattedPhone(value) {
  if (!value) return '';
  return String(value).replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');
}

function fillSettings() {
  for (const [key, field] of Object.entries(settingsFields)) {
    field.value = key === 'whatsapp' ? formattedPhone(content.settings[key]) : content.settings[key] || '';
  }
  settingsDirty = false;
  report('settings-feedback');
}

function safeImage(value) {
  if (typeof value !== 'string' || !/^\/(?:media|assets)\/[a-zA-Z0-9_./-]+$/.test(value)) return '';
  if (value.split('/').some((segment) => segment === '.' || segment === '..')) return '';
  return value;
}

function textNode(tag, className, value) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = value;
  return node;
}

function searchable(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}

function productRow(product) {
  const name = product.name?.trim() || 'Produto sem nome';
  const row = document.createElement('li');
  row.className = 'product-row';
  row.classList.toggle('selected', product.id === editing?.id);

  const image = safeImage(product.image);
  const visual = image ? document.createElement('img') : textNode('span', 'row-swatch', name[0].toUpperCase());
  if (image) {
    visual.className = 'row-image';
    visual.src = image;
    visual.alt = '';
    visual.loading = 'lazy';
    visual.width = 44;
    visual.height = 44;
  }
  visual.setAttribute('aria-hidden', 'true');

  const copy = document.createElement('div');
  copy.className = 'row-copy';
  copy.append(textNode('p', 'row-title', name));
  copy.append(textNode('p', 'row-meta', [product.brand, categories[product.category]].filter(Boolean).join(' · ')));

  const actions = document.createElement('div');
  actions.className = 'row-actions';
  const status = Object.hasOwn(statuses, product.status) ? product.status : 'draft';
  const edit = textNode('button', 'button button-quiet', 'Editar');
  edit.type = 'button';
  edit.disabled = busy || conflicted;
  edit.setAttribute('aria-label', `Editar ${name}`);
  edit.addEventListener('click', () => openEditor(product));
  actions.append(textNode('span', `status ${status}`, statuses[status]), edit);
  row.append(visual, copy, actions);
  return row;
}

function renderProducts() {
  if (!content) return;
  const term = searchable(byId('product-search').value).trim();
  const filter = byId('product-filter').value;
  const visible = content.products.filter((product) => {
    const matchesStatus = filter === 'all' || product.status === filter;
    return matchesStatus && searchable(`${product.name} ${product.brand}`).includes(term);
  });
  const count = content.products.length;
  byId('product-count').textContent = `${count} ${count === 1 ? 'produto cadastrado' : 'produtos cadastrados'}`;
  const empty = byId('empty-products');
  empty.hidden = visible.length > 0;
  empty.textContent = count ? 'Nenhum produto corresponde à busca.' : 'O catálogo ainda está vazio. Adicione o primeiro produto.';
  byId('products').replaceChildren(...visible.map(productRow));
}

function discardEditorChanges() {
  return !editorDirty || window.confirm('Descartar alterações ainda não salvas neste produto?');
}

function openEditor(product) {
  if (busy || conflicted || !discardEditorChanges()) return;
  const emptyProduct = { id: '', name: '', brand: '', size: '', category: 'cosmeticos', description: '', verification: '', image: '', status: 'draft' };
  editing = product ? { ...product } : emptyProduct;
  editorDirty = false;
  closePreview();
  updateEditor();
  renderProducts();
  byId('editor').hidden = false;
  byId('editor-title').focus();
}

function updateEditor(message = '') {
  for (const [key, field] of Object.entries(productFields)) {
    field.value = editing[key];
  }
  imageInput.value = '';
  byId('editor-title').textContent = editing.id ? 'Editar produto' : 'Novo produto';
  byId('editor-state').textContent = editing.id ? statuses[editing.status] : '';
  byId('save-draft').hidden = editing.status === 'published';
  byId('save-draft').textContent = { archived: 'Reabrir como rascunho', preview: 'Retirar do site e salvar rascunho' }[editing.status] ?? 'Salvar rascunho';
  byId('archive-product').hidden = !editing.id || editing.status === 'archived';
  byId('delete-product').hidden = !editing.id || isPublic(editing);
  updateImage();
  report('editor-feedback', message);
}

function updateImage() {
  const image = safeImage(editing.image);
  const current = byId('current-image');
  byId('image-summary').hidden = !image;
  if (image) current.src = image;
  else current.removeAttribute('src');
}

function readProduct() {
  const product = { ...editing };
  for (const [key, field] of Object.entries(productFields)) {
    product[key] = field.value.trim();
  }
  return product;
}

function productsWith(product) {
  const exists = content.products.some((item) => item.id === product.id);
  return exists ? content.products.map((item) => item.id === product.id ? product : item) : [product, ...content.products];
}

async function storeProduct(product, message) {
  const success = await saveContent({ ...content, products: productsWith(product) }, 'editor-feedback', message);
  if (!success) return;
  editing = { ...content.products.find((item) => item.id === product.id) };
  editorDirty = false;
  closePreview();
  updateEditor(message);
  renderProducts();
  byId('editor-title').focus();
}

function canPublish() {
  return Boolean(preview && preview.id && preview.name && preview.brand && preview.description && preview.verification);
}

function isPublic(product) {
  return product.status === 'published' || product.status === 'preview';
}

function canPublishPreview() {
  return Boolean(preview?.id && preview.name && safeImage(preview.image) && preview.status !== 'published');
}

function openPreview() {
  if (busy || conflicted || !editing) return;
  preview = readProduct();
  const image = safeImage(preview.image);
  const visual = byId('preview-image');
  if (image) visual.src = image;
  else visual.removeAttribute('src');
  visual.hidden = !image;
  byId('preview-image-empty').hidden = Boolean(image);
  byId('preview-category').textContent = categories[preview.category];
  byId('preview-name').textContent = preview.name || 'Nome do produto';
  byId('preview-details').textContent = [preview.brand, preview.size].filter(Boolean).join(' · ');
  byId('preview-description').textContent = preview.description || 'Descrição do produto';
  const order = byId('preview-order');
  const orderUrl = productOrderUrl(content.settings.whatsapp, preview);
  order.hidden = !orderUrl;
  if (orderUrl) order.href = orderUrl;
  else order.removeAttribute('href');
  const needsReview = {
    draft: 'Esta ação coloca o produto no catálogo público.',
    preview: 'A arte está no catálogo com a indicação de teste.',
    published: 'Esta ação atualiza o produto no catálogo público.',
    archived: 'Esta ação volta a exibir o produto no catálogo público.',
  };
  byId('preview-hint').textContent = !preview.id ? 'Salve o rascunho antes de publicar.' : canPublish() ?
    needsReview[preview.status] : 'Preencha o nome, a marca, a descrição e a comprovação para publicar.';
  const publish = byId('publish-product');
  publish.textContent = preview.status === 'published' ? 'Publicar alterações' : 'Publicar produto';
  publish.disabled = !canPublish();
  const publishPreview = byId('publish-preview');
  publishPreview.hidden = preview.status === 'published';
  publishPreview.disabled = !canPublishPreview();
  publishPreview.textContent = preview.status === 'preview' ? 'Atualizar teste no site' : 'Exibir como teste';
  byId('product-preview').hidden = false;
  byId('preview-title').focus();
}

byId('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = byId('login-button');
  if (button.disabled) return;
  button.disabled = true;
  report('login-feedback', 'Entrando…');
  try {
    await api('session', { method: 'POST', data: { password: byId('password').value } });
    byId('password').value = '';
    await openDashboard();
  } catch (error) {
    report('login-feedback', error.status === 401 ? 'Senha incorreta. Tente novamente.' : failureMessage(error), true);
    byId('password').focus();
  } finally {
    button.disabled = byId('password').disabled;
  }
});

byId('retry-login').addEventListener('click', checkSession);
byId('logout').addEventListener('click', async () => {
  if (busy) return;
  if ((editorDirty || settingsDirty) && !window.confirm('Sair e descartar alterações ainda não salvas?')) return;
  setBusy(true);
  try {
    await api('session', { method: 'DELETE' });
    showLogin({ focus: true });
  } catch (error) {
    apiFailure(error, 'dashboard-feedback');
  } finally {
    setBusy(false);
  }
});

byId('reload-content').addEventListener('click', () => {
  if ((editorDirty || settingsDirty) && !window.confirm('Recarregar os dados e descartar alterações ainda não salvas?')) return;
  loadContent({ reloaded: true });
});

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (event) => {
    const previous = (index + tabs.length - 1) % tabs.length;
    const next = (index + 1) % tabs.length;
    const target = { ArrowLeft: previous, ArrowRight: next, Home: 0, End: tabs.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    selectTab(tabs[target], true);
  });
}

byId('product-search').addEventListener('input', renderProducts);
byId('product-filter').addEventListener('change', renderProducts);
byId('new-product').addEventListener('click', () => openEditor());
byId('close-editor').addEventListener('click', () => {
  if (!discardEditorChanges()) return;
  closeEditor();
  renderProducts();
  byId('new-product').focus();
});

productForm.addEventListener('input', (event) => {
  if (event.target === imageInput) return;
  editorDirty = true;
  closePreview();
});

productForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy || conflicted || !editing || editing.status === 'published') return;
  const product = readProduct();
  if (!product.name) {
    report('editor-feedback', 'Informe o nome do produto.', true);
    productFields.name.focus();
    return;
  }
  product.id ||= crypto.randomUUID();
  product.status = 'draft';
  await storeProduct(product, 'Rascunho salvo.');
});

byId('show-preview').addEventListener('click', openPreview);
byId('close-preview').addEventListener('click', () => {
  closePreview();
  byId('show-preview').focus();
});
byId('publish-product').addEventListener('click', async () => {
  if (busy || conflicted || !canPublish()) return;
  const message = preview.status === 'published' ? 'Alterações publicadas.' : 'Produto publicado no catálogo.';
  await storeProduct({ ...preview, status: 'published' }, message);
});

byId('publish-preview').addEventListener('click', async () => {
  if (busy || conflicted || !canPublishPreview()) return;
  await storeProduct({ ...preview, status: 'preview' }, 'Arte exibida como teste no catálogo público.');
});

byId('archive-product').addEventListener('click', async () => {
  if (busy || conflicted || !editing?.id) return;
  const question = isPublic(editing) ? 'Arquivar este produto e removê-lo do catálogo público?' : 'Arquivar este produto?';
  if (!discardEditorChanges() || !window.confirm(question)) return;
  const saved = content.products.find((product) => product.id === editing.id);
  await storeProduct({ ...saved, status: 'archived' }, 'Produto arquivado.');
});

byId('delete-product').addEventListener('click', async () => {
  if (busy || conflicted || !editing?.id || isPublic(editing)) return;
  if (!window.confirm('Excluir este produto definitivamente do painel?')) return;
  const nextProducts = content.products.filter((product) => product.id !== editing.id);
  const success = await saveContent({ ...content, products: nextProducts }, 'editor-feedback', 'Produto excluído.');
  if (success) {
    closeEditor();
    report('dashboard-feedback', 'Produto excluído.');
    byId('new-product').focus();
  }
});

byId('remove-image').addEventListener('click', () => {
  editing.image = '';
  editorDirty = true;
  closePreview();
  updateImage();
  imageInput.focus();
});

imageInput.addEventListener('change', async () => {
  const [image] = imageInput.files;
  if (!image || busy || conflicted || !editing) return;
  imageInput.value = '';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type)) {
    report('editor-feedback', failureMessage({ status: 415 }), true);
    return;
  }
  if (image.size > 2 * 1024 * 1024) {
    report('editor-feedback', failureMessage({ status: 413 }), true);
    return;
  }
  closePreview();
  setBusy(true);
  report('editor-feedback', 'Carregando imagem…');
  try {
    const uploaded = await api('images', { method: 'POST', image });
    const url = safeImage(uploaded.url);
    if (!url) throw new Error('Invalid image result');
    editing.image = url;
    editorDirty = true;
    updateImage();
    report('editor-feedback', 'Foto carregada. Salve o produto para aplicar.');
  } catch (error) {
    apiFailure(error, 'editor-feedback');
  } finally {
    setBusy(false);
  }
});

settingsForm.addEventListener('input', () => {
  settingsDirty = true;
});
settingsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy || conflicted) return;
  const settings = Object.fromEntries(Object.entries(settingsFields).map(([key, field]) => [key, field.value.trim()]));
  const phoneDigits = settings.whatsapp.replace(/\D/g, '');
  const international = [10, 11].includes(phoneDigits.length) ? `55${phoneDigits}` : phoneDigits;
  if (settings.whatsapp && (/[\p{L}]/u.test(settings.whatsapp) || !/^55[1-9][0-9][2-9][0-9]{7,8}$/.test(international))) {
    report('settings-feedback', 'Informe um número de WhatsApp válido com DDD.', true);
    settingsFields.whatsapp.focus();
    return;
  }
  settings.whatsapp = international;
  const success = await saveContent({ ...content, settings }, 'settings-feedback', 'Informações publicadas no site.');
  if (success) {
    fillSettings();
    report('settings-feedback', 'Informações publicadas no site.');
  }
});

checkSession();
