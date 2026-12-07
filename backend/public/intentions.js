(() => {
  const mount = () => {
    const sidebar = document.querySelector('.sidebar');
    if (!sidebar || document.querySelector('#intentions-panel')) return;
    const panel = document.createElement('section');
    panel.className = 'panel';
    panel.id = 'intentions-panel';
    panel.innerHTML = `
      <div class="panel-heading"><div><p class="eyebrow">НАПРАВЛЕНИЕ</p><h2>Мои намерения</h2></div><span class="tiny-icon">◎</span></div>
      <p class="hint">Конкретные цели и задачи помогают NEXUS отличать случайные новости от полезных возможностей.</p>
      <form id="intention-form" class="stack-form">
        <label>Что хочу найти или сделать<input id="intention-title" maxlength="180" required placeholder="Например: найти клиентов на морские экскурсии"></label>
        <label>Подробности<textarea id="intention-description" rows="3" maxlength="1200" placeholder="Какой результат нужен и какие условия важны"></textarea></label>
        <label>Ключевые слова<input id="intention-keywords" maxlength="500" placeholder="туризм, Нячанг, клиенты"></label>
        <label>Категория<select id="intention-category"><option value="general">Общее</option><option value="business">Бизнес и доход</option><option value="career">Работа и карьера</option><option value="learning">Обучение</option><option value="local">Локальные возможности</option><option value="purchase">Покупка</option><option value="project">Проект</option></select></label>
        <label>География<input id="intention-location" maxlength="120" placeholder="Например, Нячанг"></label>
        <label>Приоритет <select id="intention-priority"><option value="5">5 · Максимальный</option><option value="4">4 · Высокий</option><option value="3" selected>3 · Обычный</option><option value="2">2 · Низкий</option><option value="1">1 · Минимальный</option></select></label>
        <button class="button primary full" type="submit">Добавить намерение</button>
      </form>
      <div id="intentions-status" class="notice" role="status" aria-live="polite">Нажми «Загрузить», чтобы получить сохранённые намерения.</div>
      <button id="intentions-load" class="button secondary full" type="button">Загрузить намерения</button>
      <div id="intentions-list" class="card-list"></div>`;
    const profile = sidebar.querySelector('.profile-panel');
    if (profile?.nextSibling) sidebar.insertBefore(panel, profile.nextSibling);
    else sidebar.append(panel);
    const $ = selector => panel.querySelector(selector);
    const status = (message, error = false) => { $('#intentions-status').textContent = message; $('#intentions-status').classList.toggle('error', error); };
    const token = () => sessionStorage.getItem('nexus.accessToken') || '';
    const refreshDiscovery = () => window.dispatchEvent(new CustomEvent('nexus:refresh'));
    const request = async (path, options = {}) => {
      const accessToken = token();
      if (!accessToken) throw new Error('Сначала войди в NEXUS через секрет владельца.');
      const response = await fetch(location.origin + path, {
        ...options,
        headers: { ...(options.body ? {'content-type':'application/json'} : {}), authorization: 'Bearer ' + accessToken, ...(options.headers || {}) }
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || ('HTTP ' + response.status));
      return body;
    };
    const safe = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    const render = intentions => {
      const list = $('#intentions-list');
      if (!intentions.length) { list.innerHTML = '<div class="empty">Активных намерений пока нет. Добавь конкретную цель выше.</div>'; return; }
      list.innerHTML = intentions.map(item => `
        <article class="discovery-card">
          <div class="card-top"><span class="card-label">НАМЕРЕНИЕ</span><span class="card-status">Приоритет ${Number(item.priority) || 3}/5</span></div>
          <h3>${safe(item.title)}</h3>
          <p class="card-summary">${safe(item.description || 'Без дополнительных условий')}</p>
          ${item.keywords?.length ? '<p class="hint">' + safe(item.keywords.join(' · ')) + '</p>' : ''}
          ${item.location ? '<p class="hint">География: ' + safe(item.location) + '</p>' : ''}
          <div class="actions"><button class="button ghost" type="button" data-pause-intention="${safe(item.id)}">Приостановить</button></div>
        </article>`).join('');
    };
    const load = async () => {
      status('Загружаю намерения…');
      const context = await request('/api/v1/me/context');
      const intentions = Array.isArray(context.activeIntentions) ? context.activeIntentions : [];
      render(intentions);
      status('Активных намерений: ' + intentions.length + '. Они учитываются при поиске совпадений.');
    };
    $('#intentions-load').addEventListener('click', () => load().catch(error => status(error.message, true)));
    window.addEventListener('nexus:authenticated', () => load().catch(error => status(error.message, true)));
    $('#intention-form').addEventListener('submit', async event => {
      event.preventDefault();
      const title = $('#intention-title').value.trim();
      if (!title) { status('Укажи название намерения.', true); return; }
      const keywords = $('#intention-keywords').value.split(/[,;\n]+/).map(value => value.trim()).filter(Boolean);
      try {
        await request('/api/v1/me/intentions', {method:'POST',body:JSON.stringify({
          title,
          description:$('#intention-description').value.trim(),
          keywords,
          category:$('#intention-category').value,
          location:$('#intention-location').value.trim() || null,
          priority:Number($('#intention-priority').value)
        })});
        $('#intention-form').reset();
        $('#intention-priority').value = '3';
        await load();
        refreshDiscovery();
        status('Намерение сохранено. Обновляю персональную ленту.');
      } catch (error) { status(error.message, true); }
    });
    $('#intentions-list').addEventListener('click', async event => {
      const button = event.target.closest('[data-pause-intention]');
      if (!button) return;
      button.disabled = true;
      try {
        await request('/api/v1/me/intentions/' + encodeURIComponent(button.dataset.pauseIntention), {method:'PATCH',body:JSON.stringify({status:'paused'})});
        await load();
        refreshDiscovery();
        status('Намерение приостановлено. Обновляю персональную ленту.');
      } catch (error) { button.disabled = false; status(error.message, true); }
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, {once:true});
  else mount();
})();