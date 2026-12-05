(() => {
  const $ = (selector) => document.querySelector(selector);
  const state = { apiBase: location.origin, token: sessionStorage.getItem('nexus.accessToken') || '', context: null, feed: null, search: null, tab: 'opportunities' };
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const dateLabel = (value) => { if (!value) return 'Дата не указана'; const date = new Date(value); return Number.isNaN(date.getTime()) ? 'Дата не указана' : date.toLocaleDateString('ru-RU'); };
  const listValue = (value) => String(value ?? '').split(/[\n,;]+/).map(x => x.trim()).filter(Boolean);
  const setMessage = (message, error = false) => { $('#connection-message').textContent = message; $('#connection-message').classList.toggle('error', error); };
  const setConnected = (connected) => { $('#connection-state').textContent = connected ? 'Подключено' : 'Не подключено'; $('.pulse').classList.toggle('online', connected); $('#auth-pill').textContent = connected ? 'Сессия активна' : 'Требуется вход'; $('#auth-pill').className = 'pill ' + (connected ? 'good' : 'muted'); $('#refresh-button').disabled = !connected; };
  const api = async (path, options = {}) => {
    if (!state.token) throw new Error('Добавь токен доступа пользователя.');
    const response = await fetch(state.apiBase + path, { ...options, headers: { ...(options.body ? {'content-type':'application/json'} : {}), authorization: 'Bearer ' + state.token, ...(options.headers || {}) } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || ('HTTP ' + response.status));
    return payload;
  };
  const setTab = (tab) => {
    state.tab = tab;
    document.querySelectorAll('[data-tab]').forEach(button => button.classList.toggle('active', button.dataset.tab === tab));
    ['opportunities','discoveries','search'].forEach(name => { const node = $('#' + name + '-view'); node.hidden = name !== tab; node.classList.toggle('active', name === tab); });
  };
  const empty = (message) => '<div class="empty">' + escapeHtml(message) + '</div>';
  const evidenceMarkup = (evidence = []) => {
    if (!evidence.length) return '<div class="evidence"><div class="evidence-title">ИСТОЧНИКИ</div><p class="hint">Подтверждающие ссылки пока не прикреплены.</p></div>';
    return '<div class="evidence"><div class="evidence-title">ИСТОЧНИКИ И ДОКАЗАТЕЛЬСТВА</div><ul class="evidence-list">' + evidence.slice(0,5).map(item => {
      const url = typeof item.url === 'string' && /^https?:\/\//i.test(item.url) ? item.url : '';
      const title = escapeHtml(item.title || item.source || 'Источник');
      return '<li>' + (url ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + title + ' ↗</a>' : title) + ' <span>· ' + escapeHtml(item.source || 'источник') + ' · ' + escapeHtml(dateLabel(item.publishedAt)) + '</span></li>';
    }).join('') + '</ul></div>';
  };
  const opportunityCard = (item) => {
    const id = escapeHtml(item.id || item.recordId || '');
    const hypothesis = item.hypothesis || {};
    const title = item.title || hypothesis.statement || (item.domains || []).join(' × ') || 'Гипотеза возможности';
    const actions = (item.nextActions || []).slice(0,2);
    const score = Math.round(Number(item.score || 0) * 100);
    const confidence = Math.round(Number(item.confidence || 0) * 100);
    const evidence = item.evidence || hypothesis.sourceSignals || [];
    return '<article class="opportunity-card"><div class="card-top"><span class="card-label">ВОЗМОЖНОСТЬ · ' + escapeHtml(item.kind || 'discovery') + '</span><span class="card-status">' + escapeHtml(item.status || 'detected') + '</span></div><h3>' + escapeHtml(title) + '</h3><p class="card-summary">' + escapeHtml(hypothesis.problem || hypothesis.potentialSolution || 'Пересечение подтверждающих сигналов. Проверь предположения перед действием.') + '</p><div class="score-row"><span class="metric">Потенциал <strong>' + score + '%</strong></span><span class="metric">Уверенность <strong>' + confidence + '%</strong></span><span class="metric">Риск <strong>' + Math.round(Number(item.risk || 0) * 100) + '%</strong></span><span class="metric">Источники <strong>' + Number(item.dimensions?.independentSourceCount || 0) + '</strong></span></div>' + (actions.length ? '<div class="next-action"><strong>Следующий шаг:</strong> ' + escapeHtml(actions[0]) + '</div>' : '') + evidenceMarkup(evidence) + '<div class="actions"><button class="button secondary" data-feedback="useful" data-id="' + id + '">Полезно</button><button class="button secondary" data-feedback="save" data-id="' + id + '">Сохранить</button><button class="button ghost" data-feedback="not_relevant" data-id="' + id + '">Не подходит</button></div></article>';
  };
  const discoveryCard = (item) => {
    const id = escapeHtml(item.id || item.matchRecordId || '');
    const explanations = (item.match?.explanations || []).map(x => x.text || x.code).filter(Boolean).slice(0,2).join(' · ');
    const evidence = item.evidence || [{title:item.title,url:item.url,source:item.source || item.provider,publishedAt:item.publishedAt}];
    return '<article class="discovery-card"><div class="card-top"><span class="card-label">НАХОДКА · ' + escapeHtml(item.source || item.provider || 'источник') + '</span><span class="card-status">' + Math.round(Number(item.score || 0) * 100) + '% совпадение</span></div><h3>' + escapeHtml(item.title || 'Без названия') + '</h3><p class="card-summary">' + escapeHtml(item.summary || explanations || item.body || 'Найдено соответствие интересам профиля.') + '</p>' + evidenceMarkup(evidence) + '<div class="actions"><button class="button secondary" data-discovery-feedback="useful" data-id="' + id + '">Полезно</button><button class="button ghost" data-discovery-feedback="not_relevant" data-id="' + id + '">Не подходит</button></div></article>';
  };
  const render = () => {
    const opportunities = state.feed?.opportunities || [];
    const discoveries = state.feed?.items || [];
    $('#opportunity-count').textContent = opportunities.length;
    $('#discovery-count').textContent = discoveries.length;
    $('#opportunities-list').innerHTML = opportunities.length ? opportunities.map(opportunityCard).join('') : empty('Пока нет подтверждённых возможностей. Это лучше, чем выдумывать их ради заполнения экрана.');
    $('#discoveries-list').innerHTML = discoveries.length ? discoveries.map(discoveryCard).join('') : empty('Подходящих находок пока нет. Попробуй уточнить интересы или запустить поиск.');
    $('#diagnostics-output').textContent = JSON.stringify(state.feed?.diagnostics || {}, null, 2);
    if (state.search) {
      const rows = state.search.results || state.search.items || [];
      $('#search-results').innerHTML = rows.length ? rows.map(row => '<article class="discovery-card"><div class="card-top"><span class="card-label">ПОИСК · ' + escapeHtml(row.provider || row.source || 'источник') + '</span><span class="card-status">' + Math.round(Number(row.relevance || row.score || 0) * 100) + '%</span></div><h3>' + escapeHtml(row.title || 'Без названия') + '</h3><p class="card-summary">' + escapeHtml(row.snippet || row.body || row.summary || '') + '</p>' + evidenceMarkup([{title:row.title,url:row.url,source:row.provider || row.source,publishedAt:row.publishedAt}]) + '</article>').join('') : empty('По этому запросу пока ничего не найдено.');
    }
  };
  const load = async () => {
    setMessage('Загружаю контекст и ленту…');
    const [context, feed] = await Promise.all([api('/api/v1/me/context'), api('/api/v1/discover?limit=30&opportunityLimit=20')]);
    state.context = context; state.feed = feed;
    $('#interests').value = (context.interests || []).join('\n');
    $('#exclusions').value = (context.exclusions || []).join('\n');
    $('#language').value = context.language || 'ru';
    $('#city').value = context.savedLocation?.city || context.location?.city || '';
    $('#use-location').checked = context.privacy?.useLocation === true;
    $('#learn-profile').checked = context.privacy?.allowProfileLearning === true;
    setConnected(true); setMessage('Контекст загружен. Возможности и находки обновлены.'); render();
  };
  $('#api-base').value = state.apiBase;
  $('#api-token').value = state.token;
  $('#connection-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const base = $('#api-base').value.trim().replace(/\/$/, '');
      let parsedBase; try { parsedBase = new URL(base); } catch { throw new Error('Адрес API недействителен.'); }
      if (parsedBase.origin !== location.origin) throw new Error('API должен работать на том же домене, что и NEXUS.');
      state.apiBase = location.origin; state.token = $('#api-token').value.trim();
      sessionStorage.setItem('nexus.accessToken', state.token);
      await load();
    } catch (error) { setConnected(false); setMessage(error.message, true); }
  });
  $('#refresh-button').addEventListener('click', async () => { try { await load(); } catch (error) { setMessage(error.message, true); } });
  $('#profile-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const city = $('#city').value.trim();
      await api('/api/v1/me/profile', {method:'PUT',body:JSON.stringify({language:$('#language').value,timezone:state.context?.timezone||'UTC',preferredSources:state.context?.preferredSources||[],interests:listValue($('#interests').value),exclusions:listValue($('#exclusions').value),location:city?{...(state.context?.savedLocation||state.context?.location||{}),city}:null,privacy:{useLocation:$('#use-location').checked,allowProfileLearning:$('#learn-profile').checked,allowNotifications:state.context?.privacy?.allowNotifications===true}})});
      await load(); setMessage('Профиль сохранён.');
    } catch (error) { setMessage(error.message, true); }
  });
  $('#search-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const query = $('#search-query').value.trim();
    if (query.length < 2) { setMessage('Добавь запрос длиной хотя бы два символа.', true); return; }
    try {
      setTab('search'); setMessage('Ищу и проверяю источники…');
      state.search = await api('/api/v1/search', {method:'POST',body:JSON.stringify({query,limit:15})});
      render(); setMessage('Поиск завершён. Проверь источники и контекст результатов.');
    } catch (error) { setMessage(error.message, true); }
  });
  document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => setTab(button.dataset.tab)));
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-feedback],[data-discovery-feedback]');
    if (!button) return;
    const id = button.dataset.id, type = button.dataset.feedback || button.dataset.discoveryFeedback;
    if (!id) { setMessage('Для этой записи не найден идентификатор обратной связи.', true); return; }
    try {
      const isOpportunity = Boolean(button.dataset.feedback);
      await api(isOpportunity ? '/api/v1/opportunities/' + encodeURIComponent(id) + '/feedback' : '/api/v1/discover/' + encodeURIComponent(id) + '/feedback', {method:'POST',body:JSON.stringify({type})});
      button.disabled = true; button.textContent = 'Учтено ✓'; setMessage('Оценка сохранена и будет учтена в персонализации.');
    } catch (error) { setMessage(error.message, true); }
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (state.token) setMessage('Токен найден в текущей сессии. Нажми «Подключиться».');
  setConnected(false);
})();