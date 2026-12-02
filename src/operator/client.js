(() => {
  const byId = id => document.getElementById(id);
  const login = byId('login'), tokenInput = byId('token'), workspace = byId('workspace');
  const store = byId('store'), status = byId('status'), products = byId('products'), summary = byId('summary');
  let token = '', version = 0, pending;
  const phpHealth = byId('php-health');
  const playbook = byId('playbook'), fields = byId('playbook-fields'), rules = byId('sales-rules');
  const training = byId('training'), question = byId('preview-question'), offer = byId('preview-product');
  let playbookRevision = 0, ruleSequence = 0;
  const message = (text, error = false) => { status.textContent = text; status.dataset.error = String(error); };
  const clear = () => {
    products.replaceChildren(); summary.textContent = ''; byId('empty').hidden = true;
    phpHealth.replaceChildren(); phpHealth.hidden = true;
    playbook.hidden = true; training.value = ''; rules.replaceChildren(); offer.replaceChildren();
    question.value = ''; byId('training-file').value = ''; byId('preview-answer').textContent = '';
    byId('playbook-status').textContent = '';
  };
  const logout = () => {
    version++; pending?.abort(); token = ''; tokenInput.value = ''; clear(); store.replaceChildren();
    workspace.hidden = true; login.hidden = false; byId('connect').disabled = false; tokenInput.focus();
  };
  async function request(path, signal, method = 'GET', body) {
    const headers = { authorization: 'Bearer ' + token };
    if (body) headers['content-type'] = 'application/json';
    const response = await fetch(path, { headers, signal, method, body: body && JSON.stringify(body),
      cache: 'no-store', credentials: 'omit', redirect: 'error' });
    if (!response.ok) throw Object.assign(new Error('request_failed'), { status: response.status });
    return response.json();
  }
  const playbookPath = () => '/v1/operator/stores/' + encodeURIComponent(store.value) + '/playbook';
  function addRule(value = { keywords: [], answer: '' }) {
    if (rules.children.length >= 20) return;
    const row = document.createElement('fieldset');
    const id = ++ruleSequence;
    const keywordLabel = document.createElement('label');
    const keywords = document.createElement('input');
    keywords.type = 'text'; keywords.id = 'sales-keywords-' + id; keywords.maxLength = 810; keywords.required = true;
    keywords.value = value.keywords.join(', ');
    keywordLabel.htmlFor = keywords.id; keywordLabel.textContent = 'Termos separados por vírgula';
    const answerLabel = document.createElement('label');
    const answer = document.createElement('textarea');
    answer.id = 'sales-answer-' + id; answer.rows = 3; answer.maxLength = 600; answer.required = true; answer.value = value.answer;
    answerLabel.htmlFor = answer.id; answerLabel.textContent = 'Resposta ao comprador';
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'secondary'; remove.textContent = 'Remover resposta';
    remove.addEventListener('click', () => { row.remove(); byId('add-rule').disabled = false; byId('add-rule').focus(); });
    row.append(keywordLabel, keywords, answerLabel, answer, remove);
    rules.append(row);
    byId('add-rule').disabled = rules.children.length >= 20;
    return keywords;
  }
  function renderPlaybook(data) {
    playbookRevision = data.revision;
    training.value = data.draft.training;
    rules.replaceChildren();
    byId('add-rule').disabled = false;
    data.draft.rules.forEach(value => addRule(value));
    byId('playbook-publication').textContent = data.publishedVersion === null
      ? 'Nenhuma resposta publicada.' : 'Versão publicada ' + data.publishedVersion;
    byId('unpublish-playbook').disabled = data.publishedVersion === null;
    byId('restore-playbook').disabled = !data.canRestore;
    fields.disabled = false;
    playbook.hidden = false;
  }
  function readRules() {
    return [...rules.children].map(row => ({
      keywords: row.querySelector('input').value.split(',').map(text => text.trim()).filter(Boolean),
      answer: row.querySelector('textarea').value.trim()
    }));
  }
  async function editPlaybook(action) {
    const current = version, path = playbookPath(), signal = pending.signal;
    const feedback = byId('playbook-status');
    const entries = readRules();
    if ((action === 'save' || action === 'publish' || action === 'preview') &&
        (!byId('playbook-form').reportValidity() || entries.some(entry =>
          !entry.answer || !entry.keywords.length || entry.keywords.length > 10 ||
          entry.keywords.some(keyword => keyword.length < 2 || keyword.length > 80)))) {
      feedback.textContent = 'Preencha o texto de cada resposta e informe de um a dez termos de 2 a 80 caracteres.';
      return;
    }
    if (action === 'publish' && !entries.length) {
      feedback.textContent = 'Adicione uma resposta antes de publicar.'; return;
    }
    if (action === 'preview' && (!offer.value || !question.value.trim())) {
      feedback.textContent = 'Selecione um produto e informe a pergunta.'; return;
    }
    fields.disabled = true;
    feedback.textContent = 'Processando…';
    try {
      if (action === 'preview') {
        const result = await request(path + '/preview', signal, 'POST', {
          productId: offer.value, question: question.value, rules: entries
        });
        if (current !== version) return;
        byId('preview-answer').textContent = result.answer ?? 'Nenhuma resposta cadastrada corresponde a esta pergunta.';
      } else {
        if (action === 'save' || action === 'publish') {
          const saved = await request(path, signal, 'PUT', { revision: playbookRevision, training: training.value, rules: entries });
          if (current !== version) return;
          playbookRevision = saved.revision;
        }
        if (action !== 'save') {
          await request(path + '/publication', signal, 'POST', { revision: playbookRevision, action });
          const data = await request(path, signal);
          if (current !== version) return;
          renderPlaybook(data);
        }
      }
      feedback.textContent = {
        preview: 'Prévia concluída.', save: 'Rascunho salvo.', publish: 'Respostas publicadas.',
        unpublish: 'Respostas despublicadas.', restore: 'Versão anterior restaurada.'
      }[action];
    } catch (error) {
      if (current !== version) return;
      feedback.textContent = error.status === 409
        ? 'O estado do playbook mudou. Copie as edições locais antes de atualizar a loja.'
        : 'Não foi possível concluir. Confira o acesso à loja e tente novamente.';
    } finally {
      if (current === version) fields.disabled = false;
    }
  }
  async function load() {
    const current = ++version, id = store.value;
    pending?.abort(); pending = new AbortController(); clear();
    byId('refresh').disabled = true; message('Carregando a loja selecionada…');
    try {
      const [catalog, health] = await Promise.all([
        request('/v1/operator/stores/' + encodeURIComponent(id) + '/catalog', pending.signal),
        request('/v1/operator/stores/' + encodeURIComponent(id) + '/health', pending.signal)
      ]);
      if (current !== version) return;
      if (String(catalog.merchant_id) !== id || String(health.merchant_id) !== id) throw new Error('context_mismatch');
      summary.textContent = catalog.total + ' produto(s) sincronizado(s) · ' + health.event_count + ' evento(s) recebido(s)';
      for (const integration of health.integrations.filter(item => !item.revoked)) {
        const php = integration.php;
        let text;
        switch (php?.status) {
          case 'meets_baseline':
            text = 'PHP ' + php.version + ' atende à referência de patch.'; break;
          case 'review_patch':
            text = 'PHP ' + php.version + ' precisa de revisão. Confirme com a hospedagem o patch ' + php.minimum_patch + ' ou uma correção equivalente.'; break;
          case 'below_plugin_minimum':
            text = 'PHP ' + php.version + ' abaixo do mínimo do plugin. Solicite atualização à hospedagem.'; break;
          case 'unknown_series':
            text = 'PHP ' + php.version + ' sem referência de patch cadastrada.'; break;
          case 'stale':
            text = 'Diagnóstico de PHP vencido. Atualize o diagnóstico no WordPress.'; break;
          default:
            text = 'PHP ainda não informado pelo plugin.';
        }
        const row = document.createElement('li');
        row.textContent = integration.store_url + ' · ' + text;
        phpHealth.append(row);
      }
      phpHealth.hidden = !phpHealth.childElementCount;
      for (const product of catalog.items) {
        const row = document.createElement('tr');
        for (const text of [product.name, String(product.source_id), product.price, product.in_stock ? 'Disponível' : 'Indisponível']) {
          const cell = document.createElement('td'); cell.textContent = text; row.append(cell);
        }
        products.append(row);
        const option = document.createElement('option');
        option.value = product.offer_id; option.textContent = product.name; offer.append(option);
      }
      byId('empty').hidden = catalog.items.length !== 0;
      message('Dados atualizados: ' + store.selectedOptions[0].textContent + '.');
      if (store.selectedOptions[0].dataset.role === 'writer') {
        try {
          const data = await request(playbookPath(), pending.signal);
          if (current === version) renderPlaybook(data);
        } catch {
          if (current === version) message('O catálogo está disponível. Atualize a loja para tentar carregar o playbook.', true);
        }
      }
    } catch (error) {
      if (current !== version || error.name === 'AbortError') return;
      clear();
      if (error.status === 401) { logout(); message('Acesso expirado ou revogado. Informe uma nova credencial.', true); }
      else message('Não foi possível consultar esta loja. Confira seu acesso e tente atualizar.', true);
    } finally { if (current === version) byId('refresh').disabled = false; }
  }
  login.addEventListener('submit', async event => {
    event.preventDefault(); byId('connect').disabled = true; token = tokenInput.value.trim(); tokenInput.value = '';
    const current = ++version;
    pending?.abort(); pending = new AbortController(); message('Conferindo acesso…');
    try {
      const result = await request('/v1/operator/stores', pending.signal);
      if (current !== version) return;
      if (!result.stores.length) { logout(); message('Nenhuma loja autorizada. Solicite acesso ao administrador.'); return; }
      store.replaceChildren();
      for (const item of result.stores) { const option = document.createElement('option');
        option.value = String(item.merchant_id); option.textContent = item.name; option.dataset.role = item.role; store.append(option); }
      login.hidden = true; workspace.hidden = false; store.focus(); await load();
    } catch (error) {
      if (current !== version || error.name === 'AbortError') return;
      logout(); message('Credencial inválida ou serviço indisponível. Confira o acesso e tente novamente.', true);
    } finally { byId('connect').disabled = false; }
  });
  store.addEventListener('change', load); byId('refresh').addEventListener('click', load);
  byId('logout').addEventListener('click', () => { logout(); message('Sessão encerrada.'); });
  byId('add-rule').addEventListener('click', () => addRule()?.focus());
  byId('training-file').addEventListener('change', async event => {
    const current = version, file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 160000) throw new Error('file_too_large');
      const text = await file.text();
      if (current !== version) return;
      if (text.length > 40000 || text.includes('\0')) throw new Error('invalid_text');
      training.value = text;
      byId('playbook-status').textContent = 'Texto importado. Revise antes de salvar.';
    } catch {
      if (current === version) byId('playbook-status').textContent = 'Use um arquivo de texto de até 40 mil caracteres.';
    }
  });
  byId('playbook-form').addEventListener('submit', event => { event.preventDefault(); void editPlaybook('save'); });
  for (const action of ['publish', 'unpublish', 'restore', 'preview']) {
    byId(action + '-playbook').addEventListener('click', () => void editPlaybook(action));
  }
})();
