(function () {
  'use strict';

  const els = {
    sidebar: document.getElementById('sidebar'),
    backdrop: document.getElementById('sidebar-backdrop'),
    menuToggle: document.getElementById('menu-toggle'),
    menuClose: document.getElementById('menu-close'),
    mobileCrewBtn: document.getElementById('mobile-crew-btn'),
    mobileSearchBtn: document.getElementById('mobile-search-btn'),
    mobileStageLabel: document.getElementById('mobile-stage-label'),
    mobileTopicLabel: document.getElementById('mobile-topic-label'),
    searchInput: document.getElementById('search-input'),
    searchResults: document.getElementById('search-results'),
    navContainer: document.getElementById('nav-container'),
    crewNavBtn: document.getElementById('crew-nav-btn'),
    crewNavTitle: document.getElementById('crew-nav-title'),
    crewNavSub: document.getElementById('crew-nav-sub'),
    sectionList: document.getElementById('section-list'),
    activeSectionHeading: document.getElementById('active-section-heading'),
    topicList: document.getElementById('topic-list'),
    article: document.getElementById('topic-article'),
    toast: document.getElementById('toast')
  };

  function getSections() {
    return window.CREW_SECTIONS || [];
  }

  let state = {
    view: 'home', // 'home' | 'topic' | 'crew'
    secId: getSections()[0] ? getSections()[0].id : 'diet',
    topicId: getSections()[0] && getSections()[0].topics[0] ? getSections()[0].topics[0].id : ''
  };

  let toastTimer = null;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function findSection(secId) {
    const list = getSections();
    return list.find((s) => s.id === secId) || list[0];
  }

  function findTopic(sec, topicId) {
    if (!sec) return null;
    return sec.topics.find((t) => t.id === topicId) || sec.topics[0];
  }

  function getFlatTopicOrder() {
    const out = [];
    for (const s of getSections()) {
      for (const t of s.topics) {
        out.push({ secId: s.id, secShort: s.shortLabel, topicId: t.id, title: t.title });
      }
    }
    return out;
  }

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2200);
  }

  async function copyText(text, successMsg) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(successMsg);
    } catch {
      showToast('복사에 실패했습니다. 직접 선택해 복사해 주세요.');
    }
  }

  function buildShareSummary(sec, topic) {
    const lines = [`[30대 건강 핸드북 · ${sec.shortLabel}] ${topic.title}`, '', `핵심: ${topic.tldr}`];
    if (topic.myths && topic.myths.length > 0) {
      lines.push('', '■ 오해 vs 팩트');
      for (const m of topic.myths) {
        lines.push(`- 오해: ${m.myth}`);
        lines.push(`  → 팩트: ${m.fact}`);
        if (m.source) lines.push(`  (근거: ${m.source})`);
      }
    }
    if (topic.metrics && topic.metrics.length > 0) {
      lines.push('', '■ 핵심 기준');
      for (const item of topic.metrics) lines.push(`- ${item.label}: ${item.value}`);
    }
    return lines.join('\n');
  }

  function navigateHome(opts = {}) {
    state.view = 'home';
    if (!opts.skipHash && window.location.hash !== '' && window.location.hash !== '#home') {
      window.location.hash = '#home';
    }
    renderSidebar();
    renderHome();
    if (!opts.keepDrawerOpen) closeDrawer();
    if (!opts.keepScroll) window.scrollTo(0, 0);
  }

  function navigateCrew(opts = {}) {
    state.view = 'crew';
    if (window.location.hash !== '#crew' && !opts.skipHash) {
      window.location.hash = '#crew';
    }
    renderSidebar();
    const badge = window.CrewUI ? window.CrewUI.getSidebarBadge() : { title: '우리 크루 기록' };
    els.mobileStageLabel.textContent = '크루 트래커';
    els.mobileTopicLabel.textContent = badge.title;
    document.title = `${badge.title} · 30대 건강 핸드북`;
    if (window.CrewUI) window.CrewUI.renderView(els.article);
    if (!opts.keepDrawerOpen) closeDrawer();
    if (!opts.keepScroll) window.scrollTo(0, 0);
  }

  function navigate(secId, topicId, opts = {}) {
    if (secId === 'home') {
      navigateHome(opts);
      return;
    }
    if (secId === 'crew') {
      navigateCrew(opts);
      return;
    }
    const sec = findSection(secId);
    const topic = findTopic(sec, topicId);
    if (!sec || !topic) return;

    state.view = 'topic';
    state.secId = sec.id;
    state.topicId = topic.id;

    const targetHash = `#${sec.id}/${topic.id}`;
    if (window.location.hash !== targetHash && !opts.skipHash) {
      window.location.hash = targetHash;
    }

    renderSidebar();
    renderArticle(sec, topic);
    if (!opts.keepDrawerOpen) closeDrawer();
    if (!opts.keepScroll) window.scrollTo(0, 0);
  }

  function parseHash() {
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash || hash === 'home') return { secId: 'home', topicId: '' };
    if (hash === 'crew') return { secId: 'crew', topicId: '' };
    const [secId, topicId] = hash.split('/');
    const sec = findSection(secId);
    const topic = findTopic(sec, topicId);
    return { secId: sec.id, topicId: topic.id };
  }

  function renderSidebar() {
    const sections = getSections();
    const activeSec = findSection(state.secId);

    if (els.crewNavBtn && window.CrewUI) {
      const badge = window.CrewUI.getSidebarBadge();
      els.crewNavTitle.textContent = badge.title;
      els.crewNavSub.textContent = badge.sub;
      els.crewNavBtn.classList.toggle('active', state.view === 'crew');
    }

    els.sectionList.innerHTML = sections.map((sec) => {
      const isActive = state.view === 'topic' && sec.id === activeSec.id;
      return `
        <button
          type="button"
          class="stage-btn ${isActive ? 'active' : ''}"
          data-sec="${escapeHtml(sec.id)}"
          role="tab"
          aria-selected="${isActive}"
        >
          ${escapeHtml(sec.shortLabel)}
        </button>
      `;
    }).join('');

    els.activeSectionHeading.textContent = activeSec.title;

    els.topicList.innerHTML = activeSec.topics.map((topic) => {
      const isActive = state.view === 'topic' && topic.id === state.topicId;
      return `
        <li>
          <button
            type="button"
            class="topic-btn ${isActive ? 'active' : ''}"
            data-sec="${escapeHtml(activeSec.id)}"
            data-topic="${escapeHtml(topic.id)}"
          >
            <span class="topic-dot" aria-hidden="true"></span>
            <span>${escapeHtml(topic.title)}</span>
          </button>
        </li>
      `;
    }).join('');
  }

  function renderHome() {
    els.mobileStageLabel.textContent = '30대 건강 핸드북';
    els.mobileTopicLabel.textContent = '목차';
    document.title = '30대 건강 핸드북 · 크루 트래커';

    const summary = window.CrewUI ? window.CrewUI.getHomeSummary() : { unlocked: false };
    const crewBar = summary.unlocked
      ? `
        <button type="button" class="home-crew-bar" data-open-crew="1">
          <div class="home-crew-main">
            <div class="home-crew-title">${escapeHtml(summary.title)}</div>
            ${summary.subtitle ? `<div class="home-crew-next">${escapeHtml(summary.subtitle)}</div>` : ''}
          </div>
          <span class="home-crew-cta">크루 기록 열기 →</span>
        </button>
      `
      : `
        <button type="button" class="home-crew-bar is-locked" data-open-crew="1">
          <div class="home-crew-main">
            <div class="home-crew-title" style="font-weight:600">우리 크루 비공개 기록 · AI 코치 연결하기 →</div>
            <div class="home-crew-next">체중 · 운동 · 음주 · 혈당 · 연 1회 검진을 함께 트래킹</div>
          </div>
        </button>
      `;

    els.article.innerHTML = `
      <div class="home-header">
        <h1 class="article-title" style="margin:0">30대 건강 핸드북</h1>
        <p class="home-sub">감량·운동·혈당 핵심 원칙과 또래 크루 트래커.</p>
      </div>

      ${crewBar}

      <div class="toc-grid">
        ${getSections().map((sec) => `
          <section class="toc-card">
            <div class="toc-card-head">
              <span class="toc-card-title">${escapeHtml(sec.title)}</span>
            </div>
            <ul class="toc-list">
              ${sec.topics.map((topic) => `
                <li>
                  <button
                    type="button"
                    class="toc-link"
                    data-jump-sec="${escapeHtml(sec.id)}"
                    data-jump-topic="${escapeHtml(topic.id)}"
                  >
                    <span class="topic-dot" aria-hidden="true"></span>
                    <span>${escapeHtml(topic.title)}</span>
                  </button>
                </li>
              `).join('')}
            </ul>
          </section>
        `).join('')}
      </div>

      <footer class="disclaimer">
        대한비만학회 · 대한당뇨병학회 · WHO · ACSM · ISSN 기준을 바탕으로 정리한 참고용 요약입니다.
        개별 질환·증상·검사 이상은 반드시 전문의 진료를 우선합니다.
      </footer>
    `;
  }

  function renderArticle(sec, topic) {
    els.mobileStageLabel.textContent = sec.shortLabel;
    els.mobileTopicLabel.textContent = topic.title;
    document.title = `${topic.title} · 30대 건강 핸드북`;

    const flatOrder = getFlatTopicOrder();
    const idx = flatOrder.findIndex((x) => x.secId === sec.id && x.topicId === topic.id);
    const prevItem = idx > 0 ? flatOrder[idx - 1] : null;
    const nextItem = idx >= 0 && idx < flatOrder.length - 1 ? flatOrder[idx + 1] : null;

    let bodyHtml = '';

    if (topic.myths && topic.myths.length > 0) {
      bodyHtml += `
        <section class="block">
          <h2 class="block-heading">흔한 오해 vs 팩트</h2>
          <div class="myth-list">
            ${topic.myths.map((m) => `
              <div class="myth-card">
                <div class="myth-row">
                  <span class="badge badge-myth">오해</span>
                  <span class="myth-text">${escapeHtml(m.myth)}</span>
                </div>
                <div class="myth-row">
                  <span class="badge badge-fact">팩트</span>
                  <span class="fact-text">${escapeHtml(m.fact)}</span>
                </div>
                ${m.source ? `<div class="myth-source">근거: ${escapeHtml(m.source)}</div>` : ''}
              </div>
            `).join('')}
          </div>
        </section>
      `;
    }

    if (topic.metrics && topic.metrics.length > 0) {
      bodyHtml += `
        <section class="block">
          <h2 class="block-heading">핵심 수치 · 기준</h2>
          <div class="metrics-grid">
            ${topic.metrics.map((m) => `
              <div class="metric-item">
                <div class="metric-label">${escapeHtml(m.label)}</div>
                <div class="metric-value">${escapeHtml(m.value)}</div>
              </div>
            `).join('')}
          </div>
        </section>
      `;
    }

    if (topic.sections && topic.sections.length > 0) {
      bodyHtml += `
        <section class="block">
          <h2 class="block-heading">실전 가이드</h2>
          ${topic.sections.map((grp) => `
            <div class="guide-group">
              <h3 class="guide-subheading">${escapeHtml(grp.heading)}</h3>
              <ul class="guide-list">
                ${grp.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
              </ul>
            </div>
          `).join('')}
        </section>
      `;
    }

    if (topic.preview) {
      bodyHtml += `
        <section class="block">
          <div class="preview-box">
            <div class="preview-label">현실 팁</div>
            <div>${escapeHtml(topic.preview)}</div>
          </div>
        </section>
      `;
    }

    if (topic.redFlags && topic.redFlags.length > 0) {
      bodyHtml += `
        <section class="block">
          <div class="danger-box">
            <h2 class="danger-heading">병원 확인 신호</h2>
            <ul class="danger-list">
              ${topic.redFlags.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}
            </ul>
          </div>
        </section>
      `;
    }

    const topicNote = window.CrewUI ? window.CrewUI.getTopicNote(sec.id, topic.id) : null;

    els.article.innerHTML = `
      <div class="article-meta-bar">
        <div class="breadcrumb">
          <button type="button" class="breadcrumb-link" data-go-home="1">← 목차</button>
          <span>${escapeHtml(sec.title)}</span>
        </div>
        <div class="article-actions">
          <button type="button" id="btn-copy-summary" class="action-btn">요약 복사</button>
          <button type="button" id="btn-copy-link" class="action-btn">링크 복사</button>
        </div>
      </div>

      <h1 class="article-title">${escapeHtml(topic.title)}</h1>

      <div class="tldr-box">
        <span class="tldr-label">핵심</span>${escapeHtml(topic.tldr)}
      </div>

      ${topicNote ? `
        <div class="crew-topic-note">
          <div class="crew-topic-note-head">
            <span class="crew-topic-note-label">${escapeHtml(topicNote.memberName)} AI 맞춤 메모</span>
            <button type="button" class="myth-source-link" style="margin:0" data-open-crew="1">크루 기록 →</button>
          </div>
          <div>${escapeHtml(topicNote.text)}</div>
        </div>
      ` : ''}

      ${bodyHtml}

      <nav class="article-pager" aria-label="이전 및 다음 주제">
        ${prevItem ? `
          <button type="button" class="pager-btn prev" data-jump-sec="${escapeHtml(prevItem.secId)}" data-jump-topic="${escapeHtml(prevItem.topicId)}">
            <span class="pager-dir">← 이전 (${escapeHtml(prevItem.secShort)})</span>
            <span class="pager-title">${escapeHtml(prevItem.title)}</span>
          </button>
        ` : '<span></span>'}
        ${nextItem ? `
          <button type="button" class="pager-btn next" data-jump-sec="${escapeHtml(nextItem.secId)}" data-jump-topic="${escapeHtml(nextItem.topicId)}">
            <span class="pager-dir">다음 (${escapeHtml(nextItem.secShort)}) →</span>
            <span class="pager-title">${escapeHtml(nextItem.title)}</span>
          </button>
        ` : ''}
      </nav>

      <footer class="disclaimer">
        대한비만학회 · 대한당뇨병학회 · WHO · ACSM · ISSN 기준을 바탕으로 정리한 참고용 요약입니다.
        개별 질환·증상·검사 이상은 반드시 전문의 진료를 우선합니다.
      </footer>
    `;

    const btnCopyLink = document.getElementById('btn-copy-link');
    if (btnCopyLink) btnCopyLink.addEventListener('click', () => copyText(window.location.href, '현재 주제 링크를 복사했습니다'));

    const btnCopySummary = document.getElementById('btn-copy-summary');
    if (btnCopySummary) btnCopySummary.addEventListener('click', () => copyText(buildShareSummary(sec, topic), '공유용 요약을 복사했습니다'));
  }

  function rerenderCurrentView() {
    renderSidebar();
    if (state.view === 'home') {
      renderHome();
    } else if (state.view === 'crew') {
      if (window.CrewUI) window.CrewUI.renderView(els.article);
    } else {
      const sec = findSection(state.secId);
      const topic = findTopic(sec, state.topicId);
      if (sec && topic) renderArticle(sec, topic);
    }
  }

  // Search
  function getCorpus(topic) {
    const parts = [topic.title, topic.tldr];
    if (topic.myths) for (const m of topic.myths) parts.push(m.myth, m.fact);
    if (topic.metrics) for (const m of topic.metrics) parts.push(m.label, m.value);
    if (topic.sections) for (const s of topic.sections) parts.push(s.heading, ...s.items);
    if (topic.preview) parts.push(topic.preview);
    if (topic.redFlags) parts.push(...topic.redFlags);
    return parts;
  }

  function highlightMatch(text, query) {
    const idx = text.toLowerCase().indexOf(query.toLowerCase());
    if (idx === -1) return escapeHtml(text.slice(0, 90));
    const start = Math.max(0, idx - 22);
    const end = Math.min(text.length, idx + query.length + 52);
    const slice = text.slice(start, end);
    const relIdx = idx - start;
    return `${start > 0 ? '…' : ''}${escapeHtml(slice.slice(0, relIdx))}<mark>${escapeHtml(slice.slice(relIdx, relIdx + query.length))}</mark>${escapeHtml(slice.slice(relIdx + query.length))}${end < text.length ? '…' : ''}`;
  }

  function renderSearch(queryRaw) {
    const query = queryRaw.trim();
    if (!query) {
      els.searchResults.hidden = true;
      els.navContainer.hidden = false;
      return;
    }
    const qLower = query.toLowerCase();
    const matches = [];
    for (const sec of getSections()) {
      for (const topic of sec.topics) {
        const matched = getCorpus(topic).find((p) => p.toLowerCase().includes(qLower));
        if (matched) {
          matches.push({
            secId: sec.id,
            secShort: sec.shortLabel,
            topicId: topic.id,
            title: topic.title,
            snippet: matched === topic.title ? topic.tldr : matched,
            score: topic.title.toLowerCase().includes(qLower) ? 2 : 1
          });
        }
      }
    }
    matches.sort((a, b) => b.score - a.score);
    els.navContainer.hidden = true;
    els.searchResults.hidden = false;

    if (matches.length === 0) {
      els.searchResults.innerHTML = `<div class="search-meta">"${escapeHtml(query)}"에 대한 검색 결과가 없습니다.</div>`;
      return;
    }
    els.searchResults.innerHTML = `
      <div class="search-meta">검색 결과 ${matches.length}건</div>
      ${matches.map((m) => `
        <button type="button" class="search-item" data-jump-sec="${escapeHtml(m.secId)}" data-jump-topic="${escapeHtml(m.topicId)}">
          <div class="search-item-stage">${escapeHtml(m.secShort)}</div>
          <div class="search-item-title">${highlightMatch(m.title, query)}</div>
          <div class="search-item-snippet">${highlightMatch(m.snippet, query)}</div>
        </button>
      `).join('')}
    `;
  }

  function clearSearch() {
    els.searchInput.value = '';
    els.searchResults.hidden = true;
    els.navContainer.hidden = false;
  }

  function openDrawer(focusSearch = false) {
    els.sidebar.classList.add('open');
    els.backdrop.hidden = false;
    if (focusSearch) setTimeout(() => els.searchInput.focus(), 120);
  }

  function closeDrawer() {
    els.sidebar.classList.remove('open');
    els.backdrop.hidden = true;
  }

  // Events
  if (els.crewNavBtn) els.crewNavBtn.addEventListener('click', () => navigateCrew());
  if (els.mobileCrewBtn) els.mobileCrewBtn.addEventListener('click', () => navigateCrew());

  els.sectionList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sec]');
    if (!btn) return;
    const sec = findSection(btn.dataset.sec);
    if (sec && sec.topics[0]) {
      navigate(sec.id, sec.topics[0].id, { keepDrawerOpen: window.innerWidth <= 860 });
    }
  });

  els.topicList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-topic]');
    if (!btn) return;
    navigate(btn.dataset.sec, btn.dataset.topic);
  });

  els.searchResults.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-jump-sec]');
    if (!btn) return;
    clearSearch();
    navigate(btn.dataset.jumpSec, btn.dataset.jumpTopic);
  });

  els.article.addEventListener('click', (e) => {
    if (e.target.closest('[data-go-home]')) {
      navigateHome();
      return;
    }
    if (e.target.closest('[data-open-crew]')) {
      navigateCrew();
      return;
    }
    const jumpBtn = e.target.closest('[data-jump-sec]');
    if (jumpBtn) {
      navigate(jumpBtn.dataset.jumpSec, jumpBtn.dataset.jumpTopic);
    }
  });

  els.searchInput.addEventListener('input', (e) => renderSearch(e.target.value));
  els.menuToggle.addEventListener('click', () => openDrawer(false));
  els.menuClose.addEventListener('click', closeDrawer);
  els.backdrop.addEventListener('click', closeDrawer);
  els.mobileSearchBtn.addEventListener('click', () => openDrawer(true));

  window.addEventListener('hashchange', () => {
    const { secId, topicId } = parseHash();
    navigate(secId, topicId, { skipHash: true });
  });

  document.addEventListener('keydown', (e) => {
    const inInput = document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA');
    if (e.key === '/' && !inInput) {
      e.preventDefault();
      if (window.innerWidth <= 860) openDrawer(true);
      else els.searchInput.focus();
      return;
    }
    if (e.key === 'Escape') {
      if (els.searchInput.value) {
        clearSearch();
        els.searchInput.blur();
      } else {
        closeDrawer();
      }
      return;
    }
    if (!inInput && state.view === 'topic' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const flat = getFlatTopicOrder();
      const idx = flat.findIndex((x) => x.secId === state.secId && x.topicId === state.topicId);
      if (e.key === 'ArrowLeft' && idx > 0) navigate(flat[idx - 1].secId, flat[idx - 1].topicId);
      else if (e.key === 'ArrowRight' && idx >= 0 && idx < flat.length - 1) navigate(flat[idx + 1].secId, flat[idx + 1].topicId);
    }
  });

  // Init
  const initial = parseHash();
  navigate(initial.secId, initial.topicId, { skipHash: !window.location.hash });

  if (window.CrewUI) {
    window.CrewUI.init({
      onStateChange: rerenderCurrentView,
      onJumpTopic(secId, topicId) {
        navigate(secId, topicId);
      },
      showToast,
      copyText
    });
  }
})();
