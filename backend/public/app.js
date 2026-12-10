import {formatFeedStatus} from './feed-status.mjs';
(() => {
  const $ = (selector) => document.querySelector(selector);
  const state = { apiBase: location.origin, token: sessionStorage.getItem('nexus.accessToken') || '', context: null, intentions: [], feed: null, search: null, tab: 'opportunities' };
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
  const evidenceMarkup = (evidence = [], discoveryId = '') => {
    if (!evidence.length) return '<div class="evidence"><div class="evidence-title">ИСТОЧНИКИ</div><p class="hint">Подтверждающие ссылки пока не прикреплены.</p></div>';
    return '<div class="evidence"><div class="evidence-title">ИСТОЧНИКИ И ДОКАЗАТЕЛЬСТВА</div><ul class="evidence-list">' + evidence.slice(0,5).map(item => {
      const url = typeof item.url === 'string' && /^https?:\/\//i.test(item.url) ? item.url : '';
      const title = escapeHtml(item.title || item.source || 'Источник');
      return '<li>' + (url ? '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer"' + (discoveryId ? ' data-opened-id="' + escapeHtml(discoveryId) + '"' : '') + '>' + title + ' ↗</a>' : title) + ' <span>· ' + escapeHtml(item.source || 'источник') + ' · ' + escapeHtml(dateLabel(item.publishedAt)) + '</span></li>';
    }).join('') + '</ul></div>';
  };
  const opportunityCard = (item) => {
    const id = escapeHtml(item.id || item.recordId || '');
    const hypothesis = item.hypothesis || {};
    const feedbackType=item.feedback?.type;
    const feedbackButton=(type,label,selectedLabel,variant)=>{
      const selected=feedbackType===type;
      return '<button class="button '+variant+'" data-feedback="'+type+'" data-id="'+id+'"'+(selected?' disabled':'')+' aria-pressed="'+selected+'">'+(selected?selectedLabel:label)+'</button>';
    };
    const thesis = item.thesis || hypothesis.commercialThesis || {};
    const title = thesis.oneLine || item.title || hypothesis.statement || (item.domains || []).join(' × ') || 'Гипотеза возможности';
    const actions = (item.nextActions || []).slice(0,2);
    const score = Math.round(Number(item.rankScore ?? item.score ?? 0) * 100);
    const confidence = Math.round(Number(item.rankConfidence ?? item.confidence ?? 0) * 100);
    const evidence = item.evidence || hypothesis.sourceSignals || [];
    const tierLabels = {priority:'Приоритет',investigate:'Проверить',watch:'Наблюдать'};
    const buyer = thesis.buyer?.value || thesis.targetAudience || hypothesis.targetAudience || 'Покупатель пока не установлен';
    const problem = thesis.problem?.value || hypothesis.problem || 'Проблема требует подтверждения';
    return '<article class="opportunity-card"><div class="card-top"><span class="card-label">ВОЗМОЖНОСТЬ · ' + escapeHtml(item.kind || 'discovery') + '</span><span class="card-status">' + escapeHtml(tierLabels[item.rankTier] || item.status || 'Гипотеза') + '</span></div><h3>' + escapeHtml(title) + '</h3><p class="card-summary">' + escapeHtml(problem) + '</p><div class="thesis-preview"><span><small>ПОКУПАТЕЛЬ</small><strong>' + escapeHtml(buyer) + '</strong></span><span><small>РЕЙТИНГ NEXUS</small><strong>' + score + '/100</strong></span></div><div class="score-row"><span class="metric">Индекс доказательств <strong>' + confidence + '%</strong></span><span class="metric">Риск <strong>' + Math.round(Number(item.risk || 0) * 100) + '%</strong></span><span class="metric">Независимые источники <strong>' + Number(item.dimensions?.independentSourceCount || 0) + '</strong></span></div>' + (actions.length ? '<div class="next-action"><strong>Следующий шаг:</strong> ' + escapeHtml(actions[0]) + '</div>' : '') + evidenceMarkup(evidence) + '<div class="actions"><button class="button primary" data-opportunity-detail="' + id + '">Разобрать гипотезу</button>' + feedbackButton('useful','Полезно','Отмечено полезным ✓','secondary') + feedbackButton('not_relevant','Не подходит','Отмечено неподходящим ✓','ghost') + '</div></article>';
  };
  const opportunityDetailMarkup = (item) => {
    const thesis = item.thesis || item.hypothesis?.commercialThesis || {};
    const assessment = item.evidenceAssessment || thesis.evidenceAssessment || {};
    const breakdown = item.rankBreakdown || item.dimensions?.rankBreakdown || {};
    const components = breakdown.components || {};
    const explanations = item.explanations || item.hypothesis?.explanations || [];
    const experiments = thesis.validationExperiments || [];
    const unknown = 'Пока не установлено';
    const field = (label, value, basis) => '<div class="detail-field"><small>' + escapeHtml(label) + '</small><strong>' + escapeHtml(value || unknown) + '</strong>' + (basis ? '<span>' + escapeHtml(basis) + '</span>' : '') + '</div>';
    const componentLabels = {evidenceQuality:'Качество доказательств',supportingSourceDiversity:'Разнообразие источников',demandStrength:'Сила спроса',feasibility:'Реализуемость',novelty:'Новизна',timing:'Актуальность',commercialReadiness:'Коммерческая готовность',marketScale:'Масштаб рынка',contradiction:'Противоречия',barrierPenalty:'Барьеры',risk:'Риск'};
    const componentMarkup = Object.entries(components).filter(([key,value]) => componentLabels[key] && Number.isFinite(Number(value))).map(([key,value]) => '<div class="rank-component"><span>' + escapeHtml(componentLabels[key]) + '</span><strong>' + Math.round(Number(value)*100) + '%</strong></div>').join('');
    const supporting = thesis.evidence?.supporting || [];
    const contradicting = thesis.evidence?.contradicting || [];
    const rationale = (breakdown.rationale || []).map(x => '<li>' + escapeHtml(x) + '</li>').join('');
    const explanationMarkup = explanations.map(x => '<li><strong>' + escapeHtml(x.code || 'Объяснение') + ':</strong> ' + escapeHtml(x.text || '') + '</li>').join('');
    const experimentMarkup = experiments.map(x => '<article class="experiment-card"><h4>' + escapeHtml(x.id || 'Проверка') + '</h4><p>' + escapeHtml(x.question || '') + '</p><p><strong>Метод:</strong> ' + escapeHtml(x.method || '') + '</p><p><strong>Критерий успеха:</strong> ' + escapeHtml(x.successMetric || '') + '</p></article>').join('');
    return '<div class="detail-intro"><span class="card-status">' + escapeHtml(item.rankTier || item.status || 'Гипотеза') + '</span><h3>' + escapeHtml(thesis.oneLine || item.hypothesis?.statement || item.title || 'Возможность') + '</h3><p>' + escapeHtml(item.hypothesis?.statement || '') + '</p></div>' +
      '<div class="detail-metrics"><div><small>РЕЙТИНГ</small><strong>' + Math.round(Number(item.rankScore ?? item.score ?? 0)*100) + '/100</strong></div><div><small>ИНДЕКС ДОКАЗАТЕЛЬСТВ</small><strong>' + Math.round(Number(item.rankConfidence ?? item.confidence ?? 0)*100) + '%</strong></div><div><small>ПОДТВЕРЖДАЮЩИЕ ИСТОЧНИКИ</small><strong>' + Number(assessment.supportingSourceCount || 0) + '</strong></div><div><small>ПРОТИВОРЕЧИЯ</small><strong>' + Number(assessment.contradictingSourceCount || 0) + '</strong></div></div>' +
      '<section class="detail-section"><h3>Коммерческая гипотеза</h3><div class="detail-grid">' + field('Покупатель',thesis.buyer?.value,thesis.buyer?.basis) + field('Проблема',thesis.problem?.value,thesis.problem?.basis) + field('Решение',thesis.solution?.value,thesis.solution?.basis) + field('Пользователь',thesis.buyer?.endUser) + field('География',(thesis.buyer?.geography || []).join(', ')) + field('Механизм ценности',thesis.valueMechanism) + '</div><p class="detail-copy"><strong>Почему сейчас:</strong> ' + escapeHtml(thesis.whyNow?.claim || item.hypothesis?.whyNow || unknown) + '</p></section>' +
      '<section class="detail-section"><h3>Что подтверждено и чего не хватает</h3><div class="detail-grid">' + field('Модель дохода',(thesis.commercialModel?.revenueModel?.candidates || []).join(', '),thesis.commercialModel?.revenueModel?.basis) + field('Ценовые данные',(thesis.commercialModel?.pricingEvidence || []).join(', ')) + field('Конкуренты',(thesis.commercialModel?.competitors || []).join(', ')) + field('Качество доказательств',assessment.quality===undefined?unknown:Math.round(Number(assessment.quality)*100)+'%') + '</div>' + (thesis.missingEvidence?.length ? '<h4>Не хватает данных</h4><ul class="detail-list">' + thesis.missingEvidence.map(x => '<li>' + escapeHtml(x) + '</li>').join('') + '</ul>' : '') + '</section>' +
      '<section class="detail-section"><h3>Рейтинг и объяснение</h3><div class="rank-components">' + (componentMarkup || '<p class="hint">Разбивка рейтинга отсутствует.</p>') + '</div>' + (rationale ? '<ul class="detail-list">' + rationale + '</ul>' : '') + (explanationMarkup ? '<h4>Цепочка объяснений NEXUS</h4><ul class="detail-list">' + explanationMarkup + '</ul>' : '') + '</section>' +
      '<section class="detail-section"><h3>Противоречащие данные</h3>' + (contradicting.length ? evidenceMarkup(contradicting) : '<p class="hint">В прикреплённых источниках явных противоречий не найдено. Это не доказывает отсутствие риска.</p>') + '</section>' +
      '<section class="detail-section"><h3>План проверки</h3>' + (experimentMarkup || '<p class="hint">План экспериментов пока не сформирован.</p>') + '</section>' +
      '<section class="detail-section"><h3>Все источники</h3>' + evidenceMarkup(item.evidence || thesis.evidence?.supporting || []) + '</section>';
  };
  const discoveryCard = (item) => {
    const id = escapeHtml(item.id || item.matchRecordId || '');
    const explanations = (item.match?.explanations || []).map(x => x.text || x.code).filter(Boolean).slice(0,2).join(' · ');
    const evaluation=(item.match?.explanations||[]).find(x=>(x.code==='openai_search_evaluation'||(item.verifiedPair===true&&x.code==='openai_bridge_evaluation'))&&x.evaluator==='openai'&&x.quote);
    const verifiedQuote=evaluation?'<blockquote class="source-quote">“'+escapeHtml(evaluation.quote)+'”<span>OpenAI checked this quote against the retrieved source text.</span></blockquote>':'';
    const evidence = item.evidence || [{title:item.title,url:item.url,source:item.source || item.provider,publishedAt:item.publishedAt}]; const nextStep=evidence.some(item=>typeof item.url==='string'&&/^https?:\/\//i.test(item.url))?'Open the source and check applicability.':'Find supporting evidence before acting.';
    const feedbackType=item.feedback?.type;
    const feedbackActions=[['useful','Полезно','secondary'],['not_relevant','Не подходит','ghost'],['already_seen','Already known','ghost'],['outdated','Outdated','ghost'],['dismiss','Dismiss','ghost'],['save','Save','ghost']].map(([type,label,style])=>{const selected=feedbackType===type;return '<button class="button '+style+'" data-discovery-feedback="'+type+'" data-id="'+id+'"'+(selected?' disabled aria-pressed="true"':' aria-pressed="false"')+'>'+escapeHtml(selected&&type==='save'?'Сохранено ✓':selected?label+' ✓':label)+'</button>';}).join('');
    return '<article class="discovery-card"><div class="card-top"><span class="card-label">НАХОДКА · ' + escapeHtml(item.source || item.provider || 'источник') + '</span><span class="card-status">' + (item.verifiedPair===true&&evaluation?'Проверенная связь двух интересов':Math.round(Number(item.score || 0) * 100) + '% match · evidence index ' + Math.round(Number(item.dimensions?.confidence || 0) * 100) + '% · freshness ' + Math.round(Number(item.dimensions?.freshness || 0) * 100)+'%') + '</span></div><h3>' + escapeHtml(item.title || 'Без названия') + '</h3><p class="match-reason">Why this matches: ' + escapeHtml(explanations || 'No profile match explanation is available.') + '</p><p class="card-summary">' + escapeHtml(item.summary || item.body || '') + '</p>' + verifiedQuote + '<div class="next-action"><strong>Next step:</strong> ' + escapeHtml(nextStep) + '</div>' + evidenceMarkup(evidence,id) + '<div class="actions">'+feedbackActions+'</div></article>';
  };
  const searchCard = (row) => {
    const reason = row.aiReason || (row.personalMatch?.explanations || []).join(' · ') || 'Подтверждённое совпадение с запросом';
    const score = Number(row.aiRelevance ?? row.discoveryScore ?? row.match?.score ?? 0);
    const quotes = (row.evidenceQuotes || []).slice(0,3).map(item => '<blockquote class="source-quote">“' + escapeHtml(item.text) + '”' + (item.supports ? '<span>' + escapeHtml(item.supports) + '</span>' : '') + '</blockquote>').join('');
    const evidence = evidenceMarkup([{title:row.title,url:row.canonicalUrl || row.url,source:row.provider || row.source,publishedAt:row.publishedAt}]);
    return '<article class="discovery-card"><div class="card-top"><span class="card-label">НАХОДКА · ' + escapeHtml(row.provider || row.source || 'источник') + '</span><span class="card-status">' + Math.round(score * 100) + '% relevance</span></div><h3>' + escapeHtml(row.title || 'Без названия') + '</h3><p class="match-reason">Почему это подходит: ' + escapeHtml(reason) + '</p><p class="card-summary">' + escapeHtml(row.body || row.summary || '') + '</p>' + quotes + evidence + '<div class="next-action"><strong>Следующий шаг:</strong> ' + escapeHtml(row.nextAction || 'Откройте первоисточник и проверьте детали.') + '</div>' + (row.id ? '<div class="actions"><button class="button secondary" data-discovery-feedback="useful" data-id="' + escapeHtml(row.id) + '"' + (row.feedback ? ' disabled' : '') + '>' + (row.feedback ? 'Feedback saved' : 'Useful') + '</button><button class="button ghost" data-discovery-feedback="not_relevant" data-id="' + escapeHtml(row.id) + '"' + (row.feedback ? ' disabled' : '') + '>Not relevant</button></div>' : '') + '</article>';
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
      $('#search-results').innerHTML = rows.length ? rows.map(searchCard).join('') : empty('По этому запросу пока ничего не найдено.');
    }
  };
  const renderIntentions = () => { const labels={active:'Active',paused:'Paused',completed:'Completed',archived:'Archived'}; $('#intentions-list').innerHTML=state.intentions.length?state.intentions.map(item=>'<article class="intention-item"><div><strong>'+escapeHtml(item.title)+'</strong><span class="intention-status">'+escapeHtml(labels[item.status]||item.status)+'</span><p>'+escapeHtml(item.description||item.keywords?.join(', ')||'No description')+'</p></div><div class="actions"><button class="button ghost" data-edit-intention="'+escapeHtml(item.id)+'">Edit</button>'+(item.status==='active'||item.status==='paused'?'<button class="button ghost" data-set-intention-status="'+escapeHtml(item.id)+'" data-status="'+(item.status==='active'?'paused':'active')+'">'+(item.status==='active'?'Pause':'Resume')+'</button>':'')+'</div></article>').join(''):empty('Add an intention to personalize discovery.'); };
  const load = async () => {
    setMessage('Загружаю контекст и ленту…');
    $('#feed-status').textContent = 'Обновляю персональную ленту…';
    try {
      const [context, intentions, feed] = await Promise.all([api('/api/v1/me/context'), api('/api/v1/me/intentions'), api('/api/v1/discover?limit=30&opportunityLimit=20')]);
      state.context = context; state.intentions = intentions.items || []; state.feed = feed; renderIntentions();
      $('#interests').value = (context.interests || []).join('\n');
      $('#exclusions').value = (context.exclusions || []).join('\n');
      $('#language').value = context.language || 'ru';
      $('#city').value = context.savedLocation?.city || context.location?.city || '';
      $('#use-location').checked = context.privacy?.useLocation === true;
      $('#learn-profile').checked = context.privacy?.allowProfileLearning === true;
      setConnected(true); setMessage('Контекст загружен. Отчёт последнего Worker-запуска показан в ленте.'); render();
      $('#feed-status').textContent = formatFeedStatus(feed);
    } catch (error) {
      $('#feed-status').textContent = 'Не удалось обновить персональную ленту. Проверь подключение и нажми «Обновить».';
      throw error;
    }
  };
  $('#api-base').value = state.apiBase;
  $('#api-credential').value = '';
  $('#connection-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const base = $('#api-base').value.trim().replace(/\/$/, '');
      let parsedBase; try { parsedBase = new URL(base); } catch { throw new Error('Адрес API недействителен.'); }
      if (parsedBase.origin !== location.origin) throw new Error('API должен работать на том же домене, что и NEXUS.');
      state.apiBase = location.origin; const credential=$('#api-credential').value.trim();if(!credential)throw new Error('Enter login secret or JWT.');if(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(credential)){state.token=credential;}else{const response=await fetch(state.apiBase+'/api/v1/auth/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({secret:credential})});const payload=await response.json().catch(()=>({}));if(!response.ok)throw new Error(payload.error||('HTTP '+response.status));state.token=payload.accessToken||'';}if(!state.token)throw new Error('No session returned.');$('#api-credential').value='';
      sessionStorage.setItem('nexus.accessToken', state.token);
      await load();
    } catch (error) { setConnected(false); setMessage(error.message, true); }
  });
  $('#intention-form').addEventListener('submit',async(event)=>{event.preventDefault();try{const id=$('#intention-id').value,body={title:$('#intention-title').value.trim(),description:$('#intention-description').value.trim(),keywords:listValue($('#intention-keywords').value),category:$('#intention-category').value.trim(),priority:Number($('#intention-priority').value),expiresAt:$('#intention-expires').value||null};await api(id?'/api/v1/me/intentions/'+encodeURIComponent(id):'/api/v1/me/intentions',{method:id?'PATCH':'POST',body:JSON.stringify(body)});$('#intention-form').reset();$('#intention-id').value='';$('#intention-category').value='general';$('#intention-priority').value='3';$('#intention-cancel').hidden=true;$('#intention-save').textContent='Add intention';await load();}catch(error){setMessage(error.message,true);}});
  $('#intention-cancel').addEventListener('click',()=>{$('#intention-form').reset();$('#intention-id').value='';$('#intention-category').value='general';$('#intention-priority').value='3';$('#intention-cancel').hidden=true;$('#intention-save').textContent='Add intention';});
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
    const editIntention=event.target.closest('[data-edit-intention]');if(editIntention){const item=state.intentions.find(value=>String(value.id)===editIntention.dataset.editIntention);if(item){$('#intention-id').value=item.id;$('#intention-title').value=item.title;$('#intention-description').value=item.description||'';$('#intention-keywords').value=(item.keywords||[]).join('\n');$('#intention-category').value=item.category||'general';$('#intention-priority').value=item.priority||3;$('#intention-expires').value=item.expiresAt?new Date(item.expiresAt).toISOString().slice(0,10):'';$('#intention-cancel').hidden=false;$('#intention-save').textContent='Save changes';$('#intention-title').focus();}return;}
    const statusIntention=event.target.closest('[data-set-intention-status]');if(statusIntention){try{await api('/api/v1/me/intentions/'+encodeURIComponent(statusIntention.dataset.setIntentionStatus),{method:'PATCH',body:JSON.stringify({status:statusIntention.dataset.status})});await load();}catch(error){setMessage(error.message,true);}return;}
    const openedLink=event.target.closest('[data-opened-id]');if(openedLink){const candidateId=openedLink.dataset.openedId;if(candidateId)api('/api/v1/discover/'+encodeURIComponent(candidateId)+'/feedback',{method:'POST',body:JSON.stringify({type:'opened'})}).catch(()=>{});}
    const detailButton = event.target.closest('[data-opportunity-detail]');
    if (detailButton) {
      const id = detailButton.dataset.opportunityDetail;
      if (!id) return;
      detailButton.disabled = true;
      try {
        setMessage('Загружаю доказательства и разбор возможности…');
        const detail = await api('/api/v1/opportunities/' + encodeURIComponent(id));
        $('#opportunity-detail-content').innerHTML = opportunityDetailMarkup(detail);
        $('#opportunity-dialog').showModal();
        setMessage('Подробный разбор загружен из сохранённой записи.');
      } catch (error) { setMessage(error.message, true); }
      finally { detailButton.disabled = false; }
      return;
    }
    const button = event.target.closest('[data-feedback],[data-discovery-feedback]');
    if (!button) return;
    const id = button.dataset.id, type = button.dataset.feedback || button.dataset.discoveryFeedback;
    if (!id) { setMessage('Для этой записи не найден идентификатор обратной связи.', true); return; }
    try {
      const isOpportunity = Boolean(button.dataset.feedback);
      await api(isOpportunity ? '/api/v1/opportunities/' + encodeURIComponent(id) + '/feedback' : '/api/v1/discover/' + encodeURIComponent(id) + '/feedback', {method:'POST',body:JSON.stringify({type})});
      if(state.search?.results)state.search={...state.search,results:state.search.results.map(item=>String(item.id)===String(id)?{...item,feedback:type}:item)};
      if(state.feed){state.feed={...state.feed,items:(state.feed.items||[]).map(item=>String(item.id)===String(id)?{...item,feedback:type}:item),opportunities:(state.feed.opportunities||[]).map(item=>String(item.id)===String(id)?{...item,feedback:type}:item)};}
      button.disabled=true;button.textContent='Feedback saved';setMessage('Feedback saved. Refreshing your personalized feed...');
      try{await load();setMessage('Feedback saved and applied to your personalized feed.');}catch(refreshError){setMessage('Feedback was saved, but the feed could not be refreshed: '+refreshError.message,true);}
    } catch (error) { setMessage(error.message, true); }
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
  setConnected(false);
  if (state.token) {
    setMessage('Токен найден в текущей сессии. Восстанавливаю контекст…');
    load().catch(error => { setConnected(false); setMessage(error.message, true); });
  }
})();
