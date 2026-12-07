(function () {
  'use strict';

  const WORKOUT_TYPES = ['웨이트', '러닝', '걷기', '자전거/수영', '홈트', '기타'];
  const DRINK_PRESETS = ['가볍게 1잔', '맥주 1–2잔', '소주 반병', '소주 1병+', '와인/하이볼', '기타'];
  const DAY_NAMES_KO = ['일', '월', '화', '수', '목', '금', '토'];

  let crewState = {
    unlocked: false,
    loading: false,
    saving: false,
    data: null,
    config: window.CrewSync.loadDeviceConfig(),
    lockedMode: 'unlock', // 'unlock' | 'setup' | 'pair'
    activeTab: 'board', // 'board' | 'trends' | 'checkups' | 'coach'
    viewMemberId: '',
    quickForm: null, // null | 'workout' | 'weight' | 'drink' | 'glucose'
    quickWorkoutType: '웨이트',
    quickDrinkLabel: '맥주 1–2잔',
    quickGlucoseTiming: 'fasting',
    showCheckupForm: false,
    showSettings: false,
    feedLimit: 12,
    notesQuery: '',
    notesLimit: 8,
    editingNoteId: null,
    qaQuery: '',
    qaLimit: 6,
    editingQaId: null,
    expandedQaIds: {},
    draftText: '',
    draftSource: 'text',
    recording: false,
    recordingTarget: 'note', // 'note' | 'ask'
    recordingSec: 0,
    recorderHandle: null,
    transcribing: false,
    synthesizing: false,
    askDraft: '',
    askUseSearch: true,
    asking: false,
    askResult: null,
    askError: '',
    statusError: '',
    lastAutoSyncAt: 0
  };

  let hooks = {
    onStateChange: () => {},
    onJumpTopic: () => {},
    showToast: () => {},
    copyText: () => {}
  };

  let activeContainer = null;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getLocalDateStr(d = new Date()) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function getDateDaysAgo(days) {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return getLocalDateStr(d);
  }

  function daysSinceDateStr(dateStr) {
    if (!dateStr) return null;
    const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((today.getTime() - target.getTime()) / 86400000);
  }

  function formatRelativeDay(dateStr) {
    const diff = daysSinceDateStr(dateStr);
    if (diff == null) return '';
    if (diff <= 0) return '오늘';
    if (diff === 1) return '어제';
    return `${diff}일 전`;
  }

  function formatDateShort(dateStr) {
    if (!dateStr) return '';
    const m = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return dateStr;
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const dow = isNaN(dt.getTime()) ? '' : `(${DAY_NAMES_KO[dt.getDay()]})`;
    return `${m[2]}/${m[3]}${dow}`;
  }

  function formatDateTime(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${mm}/${dd} ${hh}:${min}`;
  }

  function formatDuration(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function ensureDataShape(data) {
    if (!data) return window.CrewSync.createEmptyCrewData();
    if (!Array.isArray(data.members) || data.members.length === 0) {
      data.members = [{ id: 'm_1', name: '멤버 1', heightCm: null, startWeightKg: null, targetWeightKg: null, targetStartDate: '', goalNote: '' }];
    }
    for (const k of ['weightLogs', 'deletedWeightIds', 'workoutLogs', 'deletedWorkoutIds', 'drinkLogs', 'deletedDrinkIds', 'glucoseLogs', 'deletedGlucoseIds', 'checkupLogs', 'deletedCheckupIds', 'notes', 'deletedNoteIds', 'qaLogs', 'deletedQaIds']) {
      if (!Array.isArray(data[k])) data[k] = [];
    }
    if (!data.synthesisByMember || typeof data.synthesisByMember !== 'object') data.synthesisByMember = {};
    return data;
  }

  function getMyMemberId(data) {
    const d = ensureDataShape(data);
    if (crewState.config.myMemberId && d.members.some((m) => m.id === crewState.config.myMemberId)) {
      return crewState.config.myMemberId;
    }
    return d.members[0].id;
  }

  function getViewMemberId(data) {
    const d = ensureDataShape(data);
    if (crewState.viewMemberId === 'all') return 'all';
    if (crewState.viewMemberId && d.members.some((m) => m.id === crewState.viewMemberId)) {
      return crewState.viewMemberId;
    }
    return getMyMemberId(d);
  }

  function findMember(data, id) {
    return (ensureDataShape(data).members || []).find((m) => m.id === id) || null;
  }

  function classifyGlucose(timing, val) {
    const n = Number(val);
    if (timing === 'fasting') {
      if (n >= 126) return { level: 'danger', label: '진료 권장 (≥126)' };
      if (n >= 100) return { level: 'warn', label: '주의 (100–125)' };
      return { level: 'ok', label: '정상 (<100)' };
    }
    if (timing === 'post2h') {
      if (n >= 200) return { level: 'danger', label: '진료 권장 (≥200)' };
      if (n >= 140) return { level: 'warn', label: '주의 (140–199)' };
      return { level: 'ok', label: '정상 (<140)' };
    }
    return { level: 'ok', label: '' };
  }

  function computeMemberSummary(data, member) {
    const d = ensureDataShape(data);
    const mid = member.id;
    const cut7 = getDateDaysAgo(6);
    const cut30 = getDateDaysAgo(29);

    const wLogs = d.weightLogs.filter((x) => x.memberId === mid);
    const wkLogs = d.workoutLogs.filter((x) => x.memberId === mid);
    const drLogs = d.drinkLogs.filter((x) => x.memberId === mid);
    const glLogs = d.glucoseLogs.filter((x) => x.memberId === mid);

    const wk7 = wkLogs.filter((x) => (x.date || '') >= cut7);
    const wk30 = wkLogs.filter((x) => (x.date || '') >= cut30);
    const dr30 = drLogs.filter((x) => (x.date || '') >= cut30);

    const latestWeight = wLogs[0] || null;
    const firstWeight = wLogs[wLogs.length - 1] || null;
    const startKg = member.startWeightKg != null ? Number(member.startWeightKg) : (firstWeight ? Number(firstWeight.kg) : null);
    const targetKg = member.targetWeightKg != null ? Number(member.targetWeightKg) : null;
    const curKg = latestWeight ? Number(latestWeight.kg) : startKg;

    let goalPct = null;
    let remainingKg = null;
    if (curKg != null && targetKg != null) {
      remainingKg = Math.round((curKg - targetKg) * 10) / 10;
      if (startKg != null && startKg !== targetKg) {
        const total = startKg - targetKg;
        const done = startKg - curKg;
        goalPct = Math.max(0, Math.min(100, Math.round((done / total) * 100)));
      }
    }

    const latestDrink = drLogs[0] || null;
    const soberDays = latestDrink ? Math.max(0, daysSinceDateStr(latestDrink.date) || 0) : null;

    return {
      latestWeight,
      startKg,
      targetKg,
      curKg,
      goalPct,
      remainingKg,
      wk7Count: wk7.length,
      wk30Count: wk30.length,
      wk30Minutes: wk30.reduce((s, x) => s + (Number(x.minutes) || 0), 0),
      latestWorkout: wkLogs[0] || null,
      dr30Count: dr30.length,
      latestDrink,
      soberDays,
      latestGlucose: glLogs[0] || null
    };
  }

  function formatAnswerHtml(rawText) {
    const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let inList = false;
    const inlineFormat = (s) => escapeHtml(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        if (inList) { html.push('</ul>'); inList = false; }
        continue;
      }
      const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
      if (bulletMatch) {
        if (!inList) { html.push('<ul class="guide-list">'); inList = true; }
        html.push(`<li>${inlineFormat(bulletMatch[1])}</li>`);
      } else {
        if (inList) { html.push('</ul>'); inList = false; }
        html.push(`<p class="crew-ask-p">${inlineFormat(line)}</p>`);
      }
    }
    if (inList) html.push('</ul>');
    return html.join('');
  }

  function findTopicTitle(topicKey) {
    if (!topicKey || !topicKey.includes('/')) return null;
    const [secId, topicId] = topicKey.split('/');
    const sec = (window.CREW_SECTIONS || []).find((s) => s.id === secId);
    if (!sec) return null;
    const topic = sec.topics.find((t) => t.id === topicId);
    if (!topic) return null;
    return { secId, topicId, label: `${sec.shortLabel} · ${topic.title}` };
  }

  function getSidebarBadge() {
    if (!crewState.unlocked || !crewState.data) {
      return { title: '우리 크루 기록', sub: '잠김 🔒', unlocked: false };
    }
    const d = ensureDataShape(crewState.data);
    const cut7 = getDateDaysAgo(6);
    const wk7All = d.workoutLogs.filter((x) => (x.date || '') >= cut7).length;
    return { title: `우리 크루 (${d.members.length}명)`, sub: `7일 운동 ${wk7All}회`, unlocked: true };
  }

  function getHomeSummary() {
    if (!crewState.unlocked || !crewState.data) return { unlocked: false };
    const d = ensureDataShape(crewState.data);
    const myMember = findMember(d, getMyMemberId(d)) || d.members[0];
    const mySum = computeMemberSummary(d, myMember);
    const cut7 = getDateDaysAgo(6);
    const wk7All = d.workoutLogs.filter((x) => (x.date || '') >= cut7).length;
    const bits = [`크루 최근 7일 운동 ${wk7All}회`];
    if (mySum.curKg != null) {
      bits.push(`${myMember.name} ${mySum.curKg}kg${mySum.targetKg != null ? ` (목표 ${mySum.targetKg}kg)` : ''}`);
    }
    return {
      unlocked: true,
      title: `우리 크루 기록 (${d.members.length}명)`,
      subtitle: bits.join(' · ')
    };
  }

  function getTopicNote(secId, topicId) {
    if (!crewState.unlocked || !crewState.data) return null;
    const d = ensureDataShape(crewState.data);
    const myId = getMyMemberId(d);
    const syn = d.synthesisByMember && d.synthesisByMember[myId];
    if (!syn || !syn.topicNotes) return null;
    const text = syn.topicNotes[`${secId}/${topicId}`];
    if (!text) return null;
    const member = findMember(d, myId);
    return { memberName: member ? member.name : '내', text };
  }

  async function init(options) {
    hooks = { ...hooks, ...(options || {}) };
    crewState.config = window.CrewSync.loadDeviceConfig();

    try {
      const remote = await window.CrewSync.fetchRemoteEncrypted(crewState.config);
      if (!remote.exists) crewState.lockedMode = 'setup';
      if (remote.exists && crewState.config.passphrase) {
        const decrypted = await window.CrewCrypto.decryptJson(remote.payload, crewState.config.passphrase);
        crewState.data = ensureDataShape(decrypted);
        crewState.unlocked = true;
        crewState.lastAutoSyncAt = Date.now();
        if (remote.remoteWarning) crewState.statusError = remote.remoteWarning;
        hooks.onStateChange();
      }
    } catch {
      // Wait for manual unlock
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (!crewState.unlocked || !crewState.config.githubToken || !crewState.config.githubRepo) return;
      if (crewState.saving || crewState.synthesizing || crewState.asking || crewState.recording || crewState.quickForm || crewState.showCheckupForm || crewState.showSettings || crewState.editingNoteId || crewState.editingQaId || crewState.draftText.trim() || crewState.askDraft.trim()) return;
      if (Date.now() - crewState.lastAutoSyncAt < 30000) return;
      silentRefreshFromRemote();
    });
  }

  async function silentRefreshFromRemote() {
    crewState.lastAutoSyncAt = Date.now();
    try {
      const remote = await window.CrewSync.fetchRemoteEncrypted(crewState.config);
      if (remote.exists && remote.payload && remote.source === 'github-api') {
        const decrypted = await window.CrewCrypto.decryptJson(remote.payload, crewState.config.passphrase);
        const curTs = new Date((crewState.data && crewState.data.updatedAt) || 0).getTime();
        const remTs = new Date(decrypted.updatedAt || 0).getTime();
        if (remTs > curTs) {
          crewState.data = ensureDataShape(window.CrewSync.mergeCrewData(crewState.data, decrypted));
          hooks.onStateChange();
        }
      }
    } catch {
      // ignore
    }
  }

  async function unlockWithPassphrase(passphrase, optionalToken, optionalRepo) {
    crewState.statusError = '';
    crewState.loading = true;
    rerenderIfActive();
    try {
      let changed = false;
      if (optionalToken && optionalToken.trim()) { crewState.config.githubToken = optionalToken.trim(); changed = true; }
      if (optionalRepo && optionalRepo.trim()) { crewState.config.githubRepo = optionalRepo.trim(); changed = true; }
      if (changed) window.CrewSync.saveDeviceConfig(crewState.config);

      const remote = await window.CrewSync.fetchRemoteEncrypted(crewState.config);
      if (!remote.exists || !remote.payload) {
        throw new Error('저장된 기록을 찾지 못했습니다. 비공개 저장소와 토큰을 확인하거나 처음이라면 "처음 시작하기"를 선택해 주세요.');
      }
      const decrypted = await window.CrewCrypto.decryptJson(remote.payload, passphrase);
      crewState.config.passphrase = passphrase;
      window.CrewSync.saveDeviceConfig(crewState.config);
      crewState.data = ensureDataShape(decrypted);
      crewState.unlocked = true;
      crewState.loading = false;
      crewState.lastAutoSyncAt = Date.now();
      if (remote.remoteWarning) crewState.statusError = remote.remoteWarning;
      hooks.onStateChange();
      rerenderIfActive();
      hooks.showToast('크루 건강 기록을 열었습니다');
    } catch (err) {
      crewState.loading = false;
      crewState.statusError = err.message || '잠금 해제에 실패했습니다.';
      rerenderIfActive();
    }
  }

  async function refreshFromRemote() {
    if (!crewState.unlocked || !crewState.config.passphrase) return;
    crewState.statusError = '';
    crewState.loading = true;
    rerenderIfActive();
    try {
      const remote = await window.CrewSync.fetchRemoteEncrypted(crewState.config);
      if (remote.exists && remote.payload) {
        const decrypted = await window.CrewCrypto.decryptJson(remote.payload, crewState.config.passphrase);
        crewState.data = ensureDataShape(window.CrewSync.mergeCrewData(crewState.data, decrypted));
        hooks.showToast('최신 크루 기록을 불러왔습니다');
      } else {
        hooks.showToast('원격 저장소에 아직 파일이 없습니다');
      }
    } catch (err) {
      crewState.statusError = err.message || '새로고침 실패';
    } finally {
      crewState.loading = false;
      hooks.onStateChange();
      rerenderIfActive();
    }
  }

  async function persistData(toastMsg) {
    crewState.saving = true;
    crewState.statusError = '';
    rerenderIfActive();
    try {
      const result = await window.CrewSync.pushEncryptedToGithub(
        crewState.data,
        crewState.config.passphrase,
        crewState.config
      );
      crewState.data = ensureDataShape(result.data);
      hooks.onStateChange();
      if (toastMsg) {
        hooks.showToast(result.synced ? `${toastMsg} (동기화 완료)` : `${toastMsg} (로컬 저장됨)`);
      }
    } catch (err) {
      crewState.statusError = err.message || '저장 중 오류가 발생했습니다.';
    } finally {
      crewState.saving = false;
      rerenderIfActive();
    }
  }

  async function runSynthesis(memberId) {
    if (!crewState.unlocked || !crewState.data) return;
    if (!crewState.config.apiKey) {
      crewState.showSettings = true;
      crewState.statusError = 'AI 맞춤 정리를 실행하려면 설정에서 API 키를 입력해 주세요.';
      rerenderIfActive();
      return;
    }
    const targetId = memberId === 'all' ? getMyMemberId(crewState.data) : memberId;
    crewState.synthesizing = true;
    crewState.statusError = '';
    rerenderIfActive();
    try {
      const { synthesis } = await window.CrewAI.synthesizeMemberGuide(
        crewState.data,
        targetId,
        window.CREW_SECTIONS || [],
        crewState.config
      );
      crewState.data.synthesisByMember[targetId] = synthesis;
      await persistData();
      hooks.showToast('AI 맞춤 코칭 요약을 업데이트했습니다');
    } catch (err) {
      crewState.statusError = err.message || '맞춤 정리 생성 실패';
    } finally {
      crewState.synthesizing = false;
      hooks.onStateChange();
      rerenderIfActive();
    }
  }

  async function runAskQuestion() {
    if (!crewState.unlocked || !crewState.data) return;
    const q = crewState.askDraft.trim();
    if (!q) {
      hooks.showToast('질문을 먼저 입력해 주세요');
      return;
    }
    if (!crewState.config.apiKey) {
      crewState.showSettings = true;
      crewState.statusError = 'AI 질문을 사용하려면 설정에서 API 키를 입력해 주세요.';
      rerenderIfActive();
      return;
    }
    const targetId = getViewMemberId(crewState.data);
    crewState.asking = true;
    crewState.askError = '';
    rerenderIfActive();
    try {
      const res = await window.CrewAI.askCrewQuestion(q, crewState.data, targetId, crewState.config, {
        useSearch: crewState.askUseSearch
      });
      const d = ensureDataShape(crewState.data);
      const asker = findMember(d, getMyMemberId(d));
      const targetMem = targetId === 'all' ? null : findMember(d, targetId);
      const now = new Date().toISOString();
      const qaEntry = {
        id: `qa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: now,
        updatedAt: now,
        askerId: asker ? asker.id : '',
        askerName: asker ? asker.name : '멤버',
        targetId,
        targetLabel: targetId === 'all' ? '크루 전체' : (targetMem ? targetMem.name : '멤버'),
        question: q,
        answer: res.text,
        sources: res.sources || [],
        modelUsed: res.modelUsed || '',
        usedSearch: Boolean(res.usedSearch)
      };
      d.qaLogs = [qaEntry, ...d.qaLogs];
      crewState.expandedQaIds[qaEntry.id] = true;
      crewState.askDraft = '';
      crewState.askResult = null;
      await persistData('AI 답변을 크루 Q&A에 공유·저장했습니다');
    } catch (err) {
      crewState.askError = err.message || '답변을 가져오지 못했습니다.';
    } finally {
      crewState.asking = false;
      rerenderIfActive();
    }
  }

  async function toggleVoiceRecording(target = 'note') {
    if (!crewState.config.apiKey) {
      crewState.showSettings = true;
      crewState.statusError = '음성 받아쓰기를 사용하려면 설정에서 AI API 키를 입력해 주세요.';
      rerenderIfActive();
      return;
    }

    if (crewState.recording && crewState.recorderHandle) {
      const activeTarget = crewState.recordingTarget || 'note';
      const handle = crewState.recorderHandle;
      crewState.recording = false;
      crewState.recorderHandle = null;
      crewState.transcribing = true;
      crewState.statusError = '';
      crewState.askError = '';
      rerenderIfActive();
      try {
        const { blob, mimeType } = await handle.stop();
        if (!blob || blob.size < 200) throw new Error('녹음된 음성이 너무 짧습니다.');
        const { text } = await window.CrewAI.transcribeAudio(blob, mimeType, crewState.config);
        if (activeTarget === 'ask') {
          crewState.askDraft = crewState.askDraft ? `${crewState.askDraft}\n${text}` : text;
          hooks.showToast('질문을 텍스트로 변환했습니다');
        } else {
          crewState.draftText = crewState.draftText ? `${crewState.draftText}\n${text}` : text;
          crewState.draftSource = 'voice';
          hooks.showToast('음성을 텍스트로 변환했습니다');
        }
      } catch (err) {
        if (activeTarget === 'ask') crewState.askError = err.message || '음성 변환 실패';
        else crewState.statusError = err.message || '음성 변환 실패';
      } finally {
        crewState.transcribing = false;
        rerenderIfActive();
      }
      return;
    }

    crewState.statusError = '';
    crewState.askError = '';
    crewState.recordingTarget = target;
    try {
      crewState.recordingSec = 0;
      crewState.recorderHandle = await window.CrewAI.startRecording(
        (sec) => {
          crewState.recordingSec = sec;
          const timerEl = document.getElementById(target === 'ask' ? 'crew-ask-rec-timer' : 'crew-rec-timer');
          if (timerEl) timerEl.textContent = formatDuration(sec);
        },
        () => { if (crewState.recording) toggleVoiceRecording(crewState.recordingTarget); }
      );
      crewState.recording = true;
      rerenderIfActive();
    } catch (err) {
      if (target === 'ask') crewState.askError = err.message || '마이크 권한을 확인해 주세요.';
      else crewState.statusError = err.message || '마이크 권한을 확인해 주세요.';
      rerenderIfActive();
    }
  }

  function cancelVoiceRecording() {
    if (crewState.recorderHandle) {
      crewState.recorderHandle.cancel();
      crewState.recorderHandle = null;
    }
    crewState.recording = false;
    crewState.recordingSec = 0;
    rerenderIfActive();
  }

  function renderLockedHtml() {
    const mode = crewState.lockedMode;
    const cfg = crewState.config;

    return `
      <div class="article-meta-bar">
        <div class="breadcrumb">
          <button type="button" class="breadcrumb-link" data-go-home="1">← 목차</button>
          <span>우리 크루 기록 · 비공개 암호화</span>
        </div>
      </div>

      <h1 class="article-title">우리 크루 건강 기록</h1>
      <div class="tldr-box">
        <span class="tldr-label">보호</span>멤버별 체중·운동·음주·혈당·건강검진 데이터는 크루 비밀번호로 암호화되어 별도 비공개 저장소에만 보관됩니다.
      </div>

      <div class="filter-row" role="tablist">
        <button type="button" class="filter-pill ${mode === 'unlock' ? 'active' : ''}" data-crew-mode="unlock">비밀번호로 열기</button>
        <button type="button" class="filter-pill ${mode === 'setup' ? 'active' : ''}" data-crew-mode="setup">처음 시작하기</button>
        <button type="button" class="filter-pill ${mode === 'pair' ? 'active' : ''}" data-crew-mode="pair">크루 기기 연결</button>
      </div>

      ${crewState.statusError ? `<div class="crew-error">${escapeHtml(crewState.statusError)}</div>` : ''}

      ${mode === 'unlock' ? `
        <form id="crew-unlock-form" class="crew-card">
          <div class="crew-field">
            <label for="crew-unlock-pw">크루 비밀번호</label>
            <input id="crew-unlock-pw" type="password" autocomplete="current-password" placeholder="크루 공용 비밀번호 입력" required />
          </div>
          <div class="crew-grid-2">
            <div class="crew-field">
              <label for="crew-unlock-repo">비공개 저장소 (선택 · 새 기기일 때)</label>
              <input id="crew-unlock-repo" type="text" autocomplete="off" spellcheck="false" value="${escapeHtml(cfg.githubRepo)}" placeholder="owner/private-repo" />
            </div>
            <div class="crew-field">
              <label for="crew-unlock-token">GitHub 토큰 (선택 · 교체 시 입력)</label>
              <input id="crew-unlock-token" type="text" class="secret-input" autocomplete="off" spellcheck="false" value="" placeholder="github_pat_... (저장돼 있으면 비워두세요)" />
            </div>
          </div>
          <div class="crew-form-actions">
            <button type="submit" class="crew-primary-btn" ${crewState.loading ? 'disabled' : ''}>
              ${crewState.loading ? '여는 중…' : '열기'}
            </button>
          </div>
          <p class="crew-hint">다른 멤버 기기를 처음 연결할 때는 상단의 <strong>크루 기기 연결</strong>에 코드만 붙여넣으면 한 번에 끝납니다.</p>
        </form>
      ` : ''}

      ${mode === 'setup' ? `
        <form id="crew-setup-form" class="crew-card">
          <h2 class="guide-subheading">1. 크루 멤버 이름 (나중에 추가·수정 가능)</h2>
          <div class="crew-grid-3">
            <div class="crew-field">
              <label for="setup-m1">멤버 1 (나)</label>
              <input id="setup-m1" type="text" value="멤버 1" required />
            </div>
            <div class="crew-field">
              <label for="setup-m2">멤버 2</label>
              <input id="setup-m2" type="text" value="멤버 2" />
            </div>
            <div class="crew-field">
              <label for="setup-m3">멤버 3</label>
              <input id="setup-m3" type="text" value="멤버 3" />
            </div>
          </div>
          <p class="crew-hint" style="margin-top:0;margin-bottom:10px">키·목표 체중 등은 시작 후 상단 <strong>설정 → 멤버·목표 관리</strong>에서 각자 편하게 입력할 수 있습니다.</p>

          <div class="nav-divider"></div>
          <h2 class="guide-subheading">2. 크루 비밀번호 (암호화 키)</h2>
          <div class="crew-field">
            <label for="setup-pw">크루 공용 비밀번호 (10자 이상 권장)</label>
            <input id="setup-pw" type="password" autocomplete="new-password" minlength="4" placeholder="데이터 암호화 비밀번호" required />
          </div>

          <div class="nav-divider"></div>
          <h2 class="guide-subheading">3. AI 코치 · 음성 받아쓰기 (선택 · 기존 Gemini 키 재사용 가능)</h2>
          <div class="crew-grid-2">
            <div class="crew-field">
              <label for="setup-provider">AI 제공자</label>
              <select id="setup-provider">
                <option value="gemini" ${cfg.provider === 'gemini' ? 'selected' : ''}>Google Gemini (추천)</option>
                <option value="openai" ${cfg.provider === 'openai' ? 'selected' : ''}>OpenAI</option>
              </select>
            </div>
            <div class="crew-field">
              <label for="setup-apikey">API 키 (이 기기에만 저장)</label>
              <input id="setup-apikey" type="text" class="secret-input" autocomplete="off" spellcheck="false" value="${escapeHtml(cfg.apiKey)}" placeholder="AIza... 또는 sk-..." />
            </div>
          </div>

          <div class="nav-divider"></div>
          <h2 class="guide-subheading">4. 크루 자동 동기화 (별도 비공개 GitHub 저장소)</h2>
          <div class="crew-grid-2">
            <div class="crew-field">
              <label for="setup-gh-repo">비공개 저장소 (owner/repo)</label>
              <input id="setup-gh-repo" type="text" autocomplete="off" spellcheck="false" value="${escapeHtml(cfg.githubRepo)}" placeholder="owner/private-repo" />
            </div>
            <div class="crew-field">
              <label for="setup-gh-token">GitHub Fine-grained PAT (Contents 쓰기)</label>
              <input id="setup-gh-token" type="text" class="secret-input" autocomplete="off" spellcheck="false" value="${escapeHtml(cfg.githubToken)}" placeholder="github_pat_..." />
            </div>
          </div>

          <div class="crew-form-actions">
            <button type="submit" class="crew-primary-btn" ${crewState.saving ? 'disabled' : ''}>
              ${crewState.saving ? '생성 중…' : '크루 건강 공간 시작하기'}
            </button>
          </div>
        </form>
      ` : ''}

      ${mode === 'pair' ? `
        <form id="crew-pair-form" class="crew-card">
          <p class="crew-hint" style="margin-top:0">먼저 설정한 멤버의 <strong>설정 → 크루 기기 연결 코드 복사</strong>에서 받은 코드를 붙여넣으면 바로 연결됩니다.</p>
          <div class="crew-field">
            <label for="pair-code">크루 기기 연결 코드</label>
            <textarea id="pair-code" rows="3" placeholder="CREWCFG:..." required></textarea>
          </div>
          <div class="crew-field">
            <label for="pair-pw">크루 비밀번호</label>
            <input id="pair-pw" type="password" placeholder="크루 공용 비밀번호 입력" required />
          </div>
          <div class="crew-form-actions">
            <button type="submit" class="crew-primary-btn" ${crewState.loading ? 'disabled' : ''}>
              ${crewState.loading ? '연결 중…' : '연결하고 열기'}
            </button>
          </div>
        </form>
      ` : ''}
    `;
  }

  function renderSettingsPanel(data) {
    const cfg = crewState.config;
    const d = ensureDataShape(data);
    const myId = getMyMemberId(d);

    return `
      <section class="crew-settings-panel">
        <div class="crew-panel-head">
          <h2 class="block-heading" style="margin:0;border:none;padding:0">설정 · 멤버 & 목표 · 기기 연결</h2>
          <button type="button" id="crew-close-settings" class="action-btn">닫기</button>
        </div>

        <form id="crew-settings-form">
          <div class="crew-field">
            <label for="cfg-my-member">이 기기 기본 작성자 (나)</label>
            <select id="cfg-my-member">
              ${d.members.map((m) => `<option value="${escapeHtml(m.id)}" ${m.id === myId ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}
            </select>
          </div>

          <div class="nav-divider"></div>
          <div class="sec-head-row" style="margin-bottom:8px">
            <strong style="font-size:0.88rem">크루 멤버 & 목표 관리 (${d.members.length}명)</strong>
            <button type="button" id="crew-add-member" class="action-btn">+ 멤버 추가</button>
          </div>

          <div id="crew-member-rows">
            ${d.members.map((m) => `
              <div class="member-edit-row" data-member-edit-id="${escapeHtml(m.id)}">
                <div class="crew-grid-3">
                  <div class="crew-field" style="margin-bottom:6px">
                    <label>이름</label>
                    <input type="text" data-mf="name" value="${escapeHtml(m.name)}" required />
                  </div>
                  <div class="crew-field" style="margin-bottom:6px">
                    <label>키 cm (선택)</label>
                    <input type="number" step="0.1" inputmode="decimal" data-mf="heightCm" value="${m.heightCm != null ? escapeHtml(m.heightCm) : ''}" placeholder="예: 175" />
                  </div>
                  <div class="crew-field" style="margin-bottom:6px">
                    <label>목표 시작일 (선택)</label>
                    <input type="date" data-mf="targetStartDate" value="${escapeHtml(m.targetStartDate || '')}" />
                  </div>
                </div>
                <div class="crew-grid-3">
                  <div class="crew-field" style="margin-bottom:0">
                    <label>시작 체중 kg (선택)</label>
                    <input type="number" step="0.1" inputmode="decimal" data-mf="startWeightKg" value="${m.startWeightKg != null ? escapeHtml(m.startWeightKg) : ''}" placeholder="예: 72.0" />
                  </div>
                  <div class="crew-field" style="margin-bottom:0">
                    <label>목표 체중 kg (선택)</label>
                    <input type="number" step="0.1" inputmode="decimal" data-mf="targetWeightKg" value="${m.targetWeightKg != null ? escapeHtml(m.targetWeightKg) : ''}" placeholder="예: 68.0" />
                  </div>
                  <div class="crew-field" style="margin-bottom:0">
                    <label>목표 한 줄 (선택)</label>
                    <input type="text" data-mf="goalNote" value="${escapeHtml(m.goalNote || '')}" placeholder="예: 감량 + 주 3회 운동" />
                  </div>
                </div>
                ${d.members.length > 1 ? `
                  <div style="margin-top:6px;text-align:right">
                    <button type="button" class="crew-text-btn crew-text-danger" data-remove-member="${escapeHtml(m.id)}">멤버 삭제</button>
                  </div>
                ` : ''}
              </div>
            `).join('')}
          </div>

          <div class="nav-divider"></div>
          <div class="crew-grid-2">
            <div class="crew-field">
              <label for="cfg-provider">AI 제공자</label>
              <select id="cfg-provider">
                <option value="gemini" ${cfg.provider === 'gemini' ? 'selected' : ''}>Google Gemini (추천)</option>
                <option value="openai" ${cfg.provider === 'openai' ? 'selected' : ''}>OpenAI</option>
              </select>
            </div>
            <div class="crew-field">
              <label for="cfg-apikey">AI API 키 (이 기기 전용)</label>
              <input id="cfg-apikey" type="text" class="secret-input" autocomplete="off" spellcheck="false" value="${escapeHtml(cfg.apiKey)}" placeholder="AIza... 또는 sk-..." />
            </div>
          </div>

          <div class="crew-grid-2">
            <div class="crew-field">
              <label for="cfg-gh-repo">비공개 저장소 (owner/repo)</label>
              <input id="cfg-gh-repo" type="text" autocomplete="off" spellcheck="false" value="${escapeHtml(cfg.githubRepo)}" placeholder="owner/private-repo" />
            </div>
            <div class="crew-field">
              <label for="cfg-gh-token">GitHub 동기화 토큰 (Fine-grained PAT)</label>
              <input id="cfg-gh-token" type="text" class="secret-input" autocomplete="off" spellcheck="false" value="${escapeHtml(cfg.githubToken)}" placeholder="github_pat_..." />
            </div>
          </div>

          <div class="crew-form-actions">
            <button type="submit" class="crew-primary-btn" ${crewState.saving ? 'disabled' : ''}>설정 저장</button>
            <button type="button" id="crew-copy-pairing" class="action-btn">크루 기기 연결 코드 복사</button>
            <button type="button" id="crew-export-backup" class="action-btn">JSON 백업</button>
          </div>
        </form>
      </section>
    `;
  }

  function renderQuickLogForm(data) {
    const type = crewState.quickForm;
    if (!type) return '';
    const todayStr = getLocalDateStr();
    const myMember = findMember(data, getMyMemberId(data));
    const whoName = myMember ? myMember.name : '나';

    if (type === 'workout') {
      return `
        <form id="quick-workout-form" class="crew-card quick-form-card">
          <div class="sec-head-row" style="margin-bottom:8px">
            <strong style="font-size:0.9rem">${escapeHtml(whoName)} · 운동 기록</strong>
            <button type="button" class="crew-text-btn" data-close-qform="1">닫기</button>
          </div>
          <div class="chip-row">
            ${WORKOUT_TYPES.map((t) => `<button type="button" class="chip-btn ${crewState.quickWorkoutType === t ? 'active' : ''}" data-wk-type="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('')}
          </div>
          <div class="crew-grid-3">
            <div class="crew-field" style="margin-bottom:0">
              <label for="qwk-date">날짜</label>
              <input id="qwk-date" type="date" value="${escapeHtml(todayStr)}" required />
            </div>
            <div class="crew-field" style="margin-bottom:0">
              <label for="qwk-min">시간 (분 · 선택)</label>
              <input id="qwk-min" type="number" min="1" max="600" inputmode="numeric" placeholder="예: 45" />
            </div>
            <div class="crew-field" style="margin-bottom:0">
              <label for="qwk-note">${crewState.quickWorkoutType === '기타' ? '운동 내용' : '메모 (선택)'}</label>
              <input id="qwk-note" type="text" placeholder="${crewState.quickWorkoutType === '기타' ? '예: 테니스, 클라이밍' : '예: 등+이두, 5km'}" />
            </div>
          </div>
          <div class="crew-form-actions">
            <button type="submit" class="crew-primary-btn" ${crewState.saving ? 'disabled' : ''}>운동 저장</button>
          </div>
        </form>
      `;
    }

    if (type === 'weight') {
      const latestW = (data.weightLogs || []).find((x) => x.memberId === getMyMemberId(data));
      return `
        <form id="quick-weight-form" class="crew-card quick-form-card">
          <div class="sec-head-row" style="margin-bottom:8px">
            <strong style="font-size:0.9rem">${escapeHtml(whoName)} · 체중 기록</strong>
            <button type="button" class="crew-text-btn" data-close-qform="1">닫기</button>
          </div>
          <div class="crew-grid-3">
            <div class="crew-field" style="margin-bottom:0">
              <label for="qwt-kg">체중 (kg)</label>
              <input id="qwt-kg" type="number" step="0.1" min="25" max="250" inputmode="decimal" placeholder="${latestW ? `직전 ${latestW.kg}` : '예: 72.5'}" required />
            </div>
            <div class="crew-field" style="margin-bottom:0">
              <label for="qwt-date">날짜</label>
              <input id="qwt-date" type="date" value="${escapeHtml(todayStr)}" required />
            </div>
            <div class="crew-field" style="margin-bottom:0">
              <label for="qwt-note">메모 (선택)</label>
              <input id="qwt-note" type="text" placeholder="예: 아침 공복" />
            </div>
          </div>
          <div class="crew-form-actions">
            <button type="submit" class="crew-primary-btn" ${crewState.saving ? 'disabled' : ''}>체중 저장</button>
          </div>
        </form>
      `;
    }

    if (type === 'drink') {
      return `
        <form id="quick-drink-form" class="crew-card quick-form-card">
          <div class="sec-head-row" style="margin-bottom:8px">
            <strong style="font-size:0.9rem">${escapeHtml(whoName)} · 음주 기록</strong>
            <button type="button" class="crew-text-btn" data-close-qform="1">닫기</button>
          </div>
          <div class="chip-row">
            ${DRINK_PRESETS.map((p) => `<button type="button" class="chip-btn ${crewState.quickDrinkLabel === p ? 'active' : ''}" data-dr-preset="${escapeHtml(p)}">${escapeHtml(p)}</button>`).join('')}
          </div>
          <div class="crew-grid-2">
            <div class="crew-field" style="margin-bottom:0">
              <label for="qdr-date">날짜</label>
              <input id="qdr-date" type="date" value="${escapeHtml(todayStr)}" required />
            </div>
            <div class="crew-field" style="margin-bottom:0">
              <label for="qdr-note">${crewState.quickDrinkLabel === '기타' ? '음주량 입력' : '메모 (선택)'}</label>
              <input id="qdr-note" type="text" placeholder="예: 회식, 맥주 3잔" />
            </div>
          </div>
          <div class="crew-form-actions">
            <button type="submit" class="crew-primary-btn" ${crewState.saving ? 'disabled' : ''}>음주 저장</button>
          </div>
        </form>
      `;
    }

    if (type === 'glucose') {
      return `
        <form id="quick-glucose-form" class="crew-card quick-form-card">
          <div class="sec-head-row" style="margin-bottom:8px">
            <strong style="font-size:0.9rem">${escapeHtml(whoName)} · 혈당 기록</strong>
            <button type="button" class="crew-text-btn" data-close-qform="1">닫기</button>
          </div>
          <div class="chip-row">
            <button type="button" class="chip-btn ${crewState.quickGlucoseTiming === 'fasting' ? 'active' : ''}" data-gl-timing="fasting">공복</button>
            <button type="button" class="chip-btn ${crewState.quickGlucoseTiming === 'post2h' ? 'active' : ''}" data-gl-timing="post2h">식후 2시간</button>
            <button type="button" class="chip-btn ${crewState.quickGlucoseTiming === 'other' ? 'active' : ''}" data-gl-timing="other">기타</button>
          </div>
          <div class="crew-grid-3">
            <div class="crew-field" style="margin-bottom:0">
              <label for="qgl-val">혈당 (mg/dL)</label>
              <input id="qgl-val" type="number" min="30" max="600" inputmode="numeric" placeholder="예: 94" required />
            </div>
            <div class="crew-field" style="margin-bottom:0">
              <label for="qgl-date">날짜</label>
              <input id="qgl-date" type="date" value="${escapeHtml(todayStr)}" required />
            </div>
            <div class="crew-field" style="margin-bottom:0">
              <label for="qgl-note">메모 (선택)</label>
              <input id="qgl-note" type="text" placeholder="예: 아침 기상 직후" />
            </div>
          </div>
          <div class="crew-form-actions">
            <button type="submit" class="crew-primary-btn" ${crewState.saving ? 'disabled' : ''}>혈당 저장</button>
          </div>
        </form>
      `;
    }
    return '';
  }

  function renderBoardTab(data) {
    const d = ensureDataShape(data);
    const myId = getMyMemberId(d);

    // Combined crew feed across all members
    const feed = [];
    for (const x of d.workoutLogs) {
      feed.push({ kind: 'workout', tag: '운동', date: x.date, createdAt: x.createdAt, memberId: x.memberId, text: `${x.type || '운동'}${x.minutes ? ` ${x.minutes}분` : ''}`, note: x.note });
    }
    for (const x of d.weightLogs) {
      feed.push({ kind: 'weight', tag: '체중', date: x.date, createdAt: x.createdAt, memberId: x.memberId, text: `${x.kg} kg`, note: x.note });
    }
    for (const x of d.drinkLogs) {
      feed.push({ kind: 'drink', tag: '음주', date: x.date, createdAt: x.createdAt, memberId: x.memberId, text: x.label || '음주', note: x.note });
    }
    for (const x of d.glucoseLogs) {
      const t = x.timing === 'fasting' ? '공복' : x.timing === 'post2h' ? '식후2h' : '혈당';
      feed.push({ kind: 'glucose', tag: '혈당', date: x.date, createdAt: x.createdAt, memberId: x.memberId, text: `${t} ${x.mgdl} mg/dL`, note: x.note });
    }
    feed.sort((a, b) => {
      if ((b.date || '') !== (a.date || '')) return (b.date || '').localeCompare(a.date || '');
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });
    const visibleFeed = feed.slice(0, crewState.feedLimit);

    return `
      <!-- Quick 1-Tap Log Bar -->
      <div class="quick-log-bar">
        <div class="quick-log-who">
          <span>작성자</span>
          <select id="quick-who-select" aria-label="기록할 멤버 선택">
            ${d.members.map((m) => `<option value="${escapeHtml(m.id)}" ${m.id === myId ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}
          </select>
        </div>
        <div class="quick-log-btns">
          <button type="button" class="qlog-btn ${crewState.quickForm === 'workout' ? 'active' : ''}" data-open-qform="workout">+ 운동</button>
          <button type="button" class="qlog-btn ${crewState.quickForm === 'weight' ? 'active' : ''}" data-open-qform="weight">+ 체중</button>
          <button type="button" class="qlog-btn ${crewState.quickForm === 'drink' ? 'active' : ''}" data-open-qform="drink">+ 음주</button>
          <button type="button" class="qlog-btn ${crewState.quickForm === 'glucose' ? 'active' : ''}" data-open-qform="glucose">+ 혈당</button>
        </div>
      </div>

      ${renderQuickLogForm(d)}

      <!-- Peer Accountability Board -->
      <section class="block">
        <h2 class="block-heading">멤버별 최근 현황 (클릭하면 상세 추이)</h2>
        <div class="crew-board-grid">
          ${d.members.map((m) => {
            const s = computeMemberSummary(d, m);
            const glCls = s.latestGlucose ? classifyGlucose(s.latestGlucose.timing, s.latestGlucose.mgdl) : null;
            return `
              <div class="member-card ${m.id === myId ? 'is-me' : ''}" data-inspect-member="${escapeHtml(m.id)}" role="button" tabindex="0">
                <div class="member-card-head">
                  <span class="member-name">${escapeHtml(m.name)}</span>
                  ${m.id === myId ? `<span class="member-me-tag">나</span>` : ''}
                </div>

                <div class="member-stat-row">
                  <span class="member-stat-label">7일 운동</span>
                  <span class="member-stat-val ${s.wk7Count >= 2 ? 'is-ok' : ''}">${s.wk7Count}회 <span style="font-weight:500;color:var(--ink-muted);font-size:0.78rem">(30일 ${s.wk30Count}회)</span></span>
                </div>
                ${s.latestWorkout ? `
                  <div class="member-last-sub">최근: ${escapeHtml(formatRelativeDay(s.latestWorkout.date))} · ${escapeHtml(s.latestWorkout.type || '운동')}${s.latestWorkout.minutes ? ` ${s.latestWorkout.minutes}분` : ''}</div>
                ` : `<div class="member-last-sub">운동 기록 없음</div>`}

                <div class="member-stat-row" style="margin-top:6px">
                  <span class="member-stat-label">체중</span>
                  <span class="member-stat-val">${s.curKg != null ? `${s.curKg} kg` : '—'}</span>
                </div>

                <div class="member-stat-row">
                  <span class="member-stat-label">30일 음주</span>
                  <span class="member-stat-val ${s.dr30Count >= 8 ? 'is-warn' : ''}">${s.dr30Count}회${s.soberDays != null ? ` <span style="font-weight:500;color:var(--ink-muted);font-size:0.76rem">(금주 ${s.soberDays}일)</span>` : ''}</span>
                </div>

                ${s.latestGlucose ? `
                  <div class="member-stat-row">
                    <span class="member-stat-label">최근 혈당</span>
                    <span class="member-stat-val is-${glCls.level}">${s.latestGlucose.timing === 'fasting' ? '공복 ' : s.latestGlucose.timing === 'post2h' ? '식후 ' : ''}${s.latestGlucose.mgdl}</span>
                  </div>
                ` : ''}

                ${s.targetKg != null && s.curKg != null ? `
                  <div class="goal-bar-wrap">
                    <div class="goal-bar-head">
                      <span>목표 ${s.targetKg}kg</span>
                      <span>${s.remainingKg <= 0 ? '달성 ✓' : `${s.remainingKg > 0 ? '-' : '+'}${Math.abs(s.remainingKg)}kg 남음`}</span>
                    </div>
                    ${s.goalPct != null ? `
                      <div class="goal-track"><div class="goal-fill" style="width:${s.goalPct}%"></div></div>
                    ` : ''}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <!-- Shared Crew Feed -->
      <section class="block">
        <h2 class="block-heading">최근 크루 피드</h2>
        <div class="crew-card">
          ${visibleFeed.length === 0 ? `
            <p class="crew-hint" style="margin:0">아직 기록이 없습니다. 위에서 <strong>+ 운동 · + 체중 · + 음주 · + 혈당</strong>으로 첫 기록을 남겨보세요.</p>
          ` : `
            <div class="log-list">
              ${visibleFeed.map((item) => {
                const mem = findMember(d, item.memberId);
                return `
                  <div class="log-item">
                    <div class="log-main">
                      <span class="log-date">${escapeHtml(formatDateShort(item.date))}</span>
                      <strong>${escapeHtml(mem ? mem.name : '멤버')}</strong>
                      <span class="crew-tag is-${item.kind}">${item.tag}</span>
                      <span>${escapeHtml(item.text)}</span>
                      ${item.note ? `<span class="log-note">· ${escapeHtml(item.note)}</span>` : ''}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
            ${feed.length > visibleFeed.length ? `
              <div style="margin-top:10px;text-align:center">
                <button type="button" id="crew-feed-more" class="action-btn">이전 활동 더 보기 (${feed.length - visibleFeed.length}건)</button>
              </div>
            ` : ''}
          `}
        </div>
      </section>
    `;
  }

  function renderMemberPills(data, includeAll) {
    const d = ensureDataShape(data);
    const activeId = getViewMemberId(d);
    return `
      <div class="filter-row" role="group" aria-label="멤버 선택">
        ${d.members.map((m) => `
          <button type="button" class="filter-pill ${activeId === m.id ? 'active' : ''}" data-view-member="${escapeHtml(m.id)}">${escapeHtml(m.name)}</button>
        `).join('')}
        ${includeAll ? `<button type="button" class="filter-pill ${activeId === 'all' ? 'active' : ''}" data-view-member="all">크루 전체</button>` : ''}
      </div>
    `;
  }

  function renderTrendsTab(data) {
    const d = ensureDataShape(data);
    const rawViewId = getViewMemberId(d);
    const viewId = rawViewId === 'all' ? getMyMemberId(d) : rawViewId;
    const member = findMember(d, viewId) || d.members[0];
    const s = computeMemberSummary(d, member);

    const wLogs = d.weightLogs.filter((x) => x.memberId === member.id);
    const wkLogs = d.workoutLogs.filter((x) => x.memberId === member.id);
    const drLogs = d.drinkLogs.filter((x) => x.memberId === member.id);
    const glLogs = d.glucoseLogs.filter((x) => x.memberId === member.id);

    // Visual strip for last 10 weigh-ins (oldest -> newest)
    const stripLogs = wLogs.slice(0, 10).slice().reverse();
    let stripHtml = '';
    if (stripLogs.length >= 2) {
      const vals = stripLogs.map((x) => Number(x.kg));
      const minV = Math.min(...vals, s.targetKg != null ? s.targetKg : Infinity) - 0.5;
      const maxV = Math.max(...vals) + 0.5;
      const span = Math.max(1, maxV - minV);
      stripHtml = `
        <div class="weight-strip" aria-label="최근 체중 추이">
          ${stripLogs.map((x) => {
            const h = Math.max(12, Math.round(((Number(x.kg) - minV) / span) * 100));
            return `
              <div class="weight-col">
                <span class="weight-col-val">${x.kg}</span>
                <div class="weight-col-bar-wrap"><div class="weight-col-bar" style="height:${h}%"></div></div>
                <span class="weight-col-date">${escapeHtml((x.date || '').slice(5))}</span>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    return `
      ${renderMemberPills(d, false)}

      <!-- Weight Goal & Trend -->
      <section class="block">
        <div class="sec-head-row">
          <h2 class="block-heading" style="margin:0;border:none;padding:0">${escapeHtml(member.name)} · 체중 추이</h2>
          ${s.targetKg != null ? `<span class="crew-hint" style="margin:0">목표 ${s.targetKg}kg${member.targetStartDate ? ` (${member.targetStartDate}~)` : ''}</span>` : ''}
        </div>
        <div class="nav-divider" style="margin:8px 0 12px"></div>
        <div class="crew-card">
          ${s.curKg != null ? `
            <div class="sec-head-row">
              <div>
                <strong style="font-size:1.3rem;font-variant-numeric:tabular-nums">${s.curKg} kg</strong>
                ${s.startKg != null && s.curKg !== s.startKg ? `
                  <span class="delta-pill ${s.curKg < s.startKg ? 'is-good' : 'is-bad'}">
                    시작 대비 ${s.curKg - s.startKg > 0 ? '+' : ''}${Math.round((s.curKg - s.startKg) * 10) / 10}kg
                  </span>
                ` : ''}
              </div>
              ${s.targetKg != null ? `<span style="font-size:0.86rem;font-weight:600;color:var(--accent)">${s.remainingKg <= 0 ? '목표 달성 ✓' : `목표까지 -${s.remainingKg}kg`}</span>` : ''}
            </div>
            ${s.goalPct != null ? `<div class="goal-track" style="margin-top:8px"><div class="goal-fill" style="width:${s.goalPct}%"></div></div>` : ''}
          ` : `<p class="crew-hint" style="margin:0">아직 체중 기록이 없습니다. 크루 현황 탭의 <strong>+ 체중</strong>으로 기록해 보세요.</p>`}

          ${stripHtml}

          ${wLogs.length > 0 ? `
            <div class="log-list" style="margin-top:8px">
              ${wLogs.slice(0, 12).map((x) => `
                <div class="log-item">
                  <div class="log-main">
                    <span class="log-date">${escapeHtml(formatDateShort(x.date))}</span>
                    <strong>${x.kg} kg</strong>
                    ${x.note ? `<span class="log-note">· ${escapeHtml(x.note)}</span>` : ''}
                  </div>
                  <button type="button" class="crew-text-btn crew-text-danger" data-del-log="weight:${escapeHtml(x.id)}">삭제</button>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
      </section>

      <!-- Glucose -->
      <section class="block">
        <h2 class="block-heading">혈당 기록 (${glLogs.length}건)</h2>
        <div class="crew-card">
          ${glLogs.length === 0 ? `
            <p class="crew-hint" style="margin:0">아직 혈당 기록이 없습니다. 크루 현황 탭의 <strong>+ 혈당</strong>으로 공복·식후 혈당을 기록해 보세요.</p>
          ` : `
            <div class="log-list">
              ${glLogs.slice(0, 12).map((x) => {
                const cls = classifyGlucose(x.timing, x.mgdl);
                const tLabel = x.timing === 'fasting' ? '공복' : x.timing === 'post2h' ? '식후 2시간' : '기타';
                return `
                  <div class="log-item">
                    <div class="log-main">
                      <span class="log-date">${escapeHtml(formatDateShort(x.date))}</span>
                      <span class="crew-tag is-glucose">${tLabel}</span>
                      <strong class="member-stat-val is-${cls.level}">${x.mgdl} mg/dL</strong>
                      ${cls.label ? `<span class="log-note">(${cls.label})</span>` : ''}
                      ${x.note ? `<span class="log-note">· ${escapeHtml(x.note)}</span>` : ''}
                    </div>
                    <button type="button" class="crew-text-btn crew-text-danger" data-del-log="glucose:${escapeHtml(x.id)}">삭제</button>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      </section>

      <!-- Workouts & Drinking (30d summary + lists) -->
      <section class="block">
        <div class="sec-head-row">
          <h2 class="block-heading" style="margin:0;border:none;padding:0">운동 & 음주 기록</h2>
          <span class="crew-hint" style="margin:0">최근 30일: 운동 ${s.wk30Count}회${s.wk30Minutes > 0 ? `(${s.wk30Minutes}분)` : ''} · 음주 ${s.dr30Count}회</span>
        </div>
        <div class="nav-divider" style="margin:8px 0 12px"></div>
        <div class="crew-grid-2">
          <div class="crew-card">
            <div style="font-size:0.84rem;font-weight:700;margin-bottom:8px">운동 (${wkLogs.length}건)</div>
            ${wkLogs.length === 0 ? `<p class="crew-hint" style="margin:0">기록 없음</p>` : `
              <div class="log-list">
                ${wkLogs.slice(0, 10).map((x) => `
                  <div class="log-item">
                    <div class="log-main">
                      <span class="log-date">${escapeHtml(formatDateShort(x.date))}</span>
                      <strong>${escapeHtml(x.type || '운동')}</strong>
                      ${x.minutes ? `<span>${x.minutes}분</span>` : ''}
                      ${x.note ? `<span class="log-note">· ${escapeHtml(x.note)}</span>` : ''}
                    </div>
                    <button type="button" class="crew-text-btn crew-text-danger" data-del-log="workout:${escapeHtml(x.id)}">삭제</button>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
          <div class="crew-card">
            <div style="font-size:0.84rem;font-weight:700;margin-bottom:8px">음주 (${drLogs.length}건${s.soberDays != null ? ` · 금주 ${s.soberDays}일째` : ''})</div>
            ${drLogs.length === 0 ? `<p class="crew-hint" style="margin:0">기록 없음</p>` : `
              <div class="log-list">
                ${drLogs.slice(0, 10).map((x) => `
                  <div class="log-item">
                    <div class="log-main">
                      <span class="log-date">${escapeHtml(formatDateShort(x.date))}</span>
                      <strong>${escapeHtml(x.label || '음주')}</strong>
                      ${x.note ? `<span class="log-note">· ${escapeHtml(x.note)}</span>` : ''}
                    </div>
                    <button type="button" class="crew-text-btn crew-text-danger" data-del-log="drink:${escapeHtml(x.id)}">삭제</button>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      </section>
    `;
  }

  function renderCheckupsTab(data) {
    const d = ensureDataShape(data);
    const rawViewId = getViewMemberId(d);
    const viewId = rawViewId === 'all' ? getMyMemberId(d) : rawViewId;
    const member = findMember(d, viewId) || d.members[0];
    const logs = d.checkupLogs.filter((x) => x.memberId === member.id);
    const todayStr = getLocalDateStr();

    return `
      ${renderMemberPills(d, false)}

      <section class="block">
        <div class="sec-head-row">
          <h2 class="block-heading" style="margin:0;border:none;padding:0">${escapeHtml(member.name)} · 연 1회 건강검진 기록</h2>
          <button type="button" id="crew-toggle-checkup-form" class="action-btn ${crewState.showCheckupForm ? 'is-active' : ''}">
            ${crewState.showCheckupForm ? '닫기' : '+ 검진 결과 입력'}
          </button>
        </div>
        <div class="nav-divider" style="margin:8px 0 12px"></div>

        ${crewState.showCheckupForm ? `
          <form id="crew-checkup-form" class="crew-card" style="margin-bottom:14px">
            <div class="crew-grid-3">
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-date">검진일</label>
                <input id="ck-date" type="date" value="${escapeHtml(todayStr)}" required />
              </div>
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-weight">체중 kg (선택)</label>
                <input id="ck-weight" type="number" step="0.1" inputmode="decimal" placeholder="예: 72.0" />
              </div>
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-glucose">공복혈당</label>
                <input id="ck-glucose" type="number" step="0.1" inputmode="decimal" placeholder="예: 94" />
              </div>
            </div>
            <div class="crew-grid-3" style="margin-top:8px">
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-hba1c">당화혈색소 % (선택)</label>
                <input id="ck-hba1c" type="number" step="0.1" inputmode="decimal" placeholder="예: 5.5" />
              </div>
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-apob">ApoB (핵심 지질)</label>
                <input id="ck-apob" type="number" step="0.1" inputmode="decimal" placeholder="예: 85" />
              </div>
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-apoa1">ApoA1 (선택)</label>
                <input id="ck-apoa1" type="number" step="0.1" inputmode="decimal" placeholder="예: 140" />
              </div>
            </div>
            <div class="crew-grid-3" style="margin-top:8px">
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-ldl">LDL 콜레스테롤</label>
                <input id="ck-ldl" type="number" step="0.1" inputmode="decimal" placeholder="예: 118" />
              </div>
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-hdl">HDL (선택)</label>
                <input id="ck-hdl" type="number" step="0.1" inputmode="decimal" placeholder="예: 58" />
              </div>
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-tg">중성지방 (TG)</label>
                <input id="ck-tg" type="number" step="0.1" inputmode="decimal" placeholder="예: 110" />
              </div>
            </div>
            <div class="crew-grid-2" style="margin-top:8px">
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-alt">ALT 간수치 (선택)</label>
                <input id="ck-alt" type="number" step="0.1" inputmode="decimal" placeholder="예: 24" />
              </div>
              <div class="crew-field" style="margin-bottom:0">
                <label for="ck-ggt">γ-GTP (선택)</label>
                <input id="ck-ggt" type="number" step="0.1" inputmode="decimal" placeholder="예: 32" />
              </div>
            </div>
            <div class="crew-field" style="margin:8px 0 0">
              <label for="ck-note">소견 · 메모 (선택)</label>
              <input id="ck-note" type="text" placeholder="예: 직장 정기검진, 지방간 경계 소견 등" />
            </div>
            <div class="crew-form-actions">
              <button type="submit" class="crew-primary-btn" ${crewState.saving ? 'disabled' : ''}>검진 저장</button>
              <button type="button" id="crew-checkup-cancel" class="action-btn">취소</button>
            </div>
          </form>
        ` : ''}

        ${logs.length === 0 ? `
          <div class="crew-card">
            <p class="crew-hint" style="margin:0">아직 등록된 검진 결과가 없습니다. 1년에 한 번 건강검진을 받으면 주요 수치만 입력해 두세요. 작년 대비 변화와 AI 피드백에 바로 반영됩니다.</p>
          </div>
        ` : `
          <div class="myth-list">
            ${logs.map((c, idx) => {
              const prev = logs[idx + 1] || null;
              const fmtDelta = (cur, old, lowerIsBetter) => {
                if (cur == null || old == null) return '';
                const diff = Math.round((Number(cur) - Number(old)) * 10) / 10;
                if (diff === 0) return '';
                const good = lowerIsBetter ? diff < 0 : diff > 0;
                return ` <span class="delta-pill ${good ? 'is-good' : 'is-bad'}">${diff > 0 ? '+' : ''}${diff}</span>`;
              };
              const chips = [];
              if (c.weight != null) chips.push(`체중 <strong>${c.weight}kg</strong>${fmtDelta(c.weight, prev && prev.weight, true)}`);
              if (c.glucose != null) chips.push(`공복혈당 <strong>${c.glucose}</strong>${fmtDelta(c.glucose, prev && prev.glucose, true)}`);
              if (c.hba1c != null) chips.push(`HbA1c <strong>${c.hba1c}%</strong>${fmtDelta(c.hba1c, prev && prev.hba1c, true)}`);
              if (c.apob != null) chips.push(`ApoB <strong>${c.apob}</strong>${fmtDelta(c.apob, prev && prev.apob, true)}`);
              if (c.apoa1 != null) chips.push(`ApoA1 <strong>${c.apoa1}</strong>${fmtDelta(c.apoa1, prev && prev.apoa1, false)}`);
              if (c.apob != null && c.apoa1 != null && Number(c.apoa1) > 0) {
                const ratio = (Number(c.apob) / Number(c.apoa1)).toFixed(2);
                chips.push(`ApoB/ApoA1 <strong>${ratio}</strong>`);
              }
              if (c.ldl != null) chips.push(`LDL <strong>${c.ldl}</strong>${fmtDelta(c.ldl, prev && prev.ldl, true)}`);
              if (c.tg != null) chips.push(`중성지방 <strong>${c.tg}</strong>${fmtDelta(c.tg, prev && prev.tg, true)}`);
              if (c.hdl != null) chips.push(`HDL <strong>${c.hdl}</strong>${fmtDelta(c.hdl, prev && prev.hdl, false)}`);
              if (c.alt != null) chips.push(`ALT <strong>${c.alt}</strong>${fmtDelta(c.alt, prev && prev.alt, true)}`);
              if (c.ggt != null) chips.push(`γ-GTP <strong>${c.ggt}</strong>${fmtDelta(c.ggt, prev && prev.ggt, true)}`);
              return `
                <div class="myth-card">
                  <div class="crew-note-head">
                    <strong>${escapeHtml(c.date)} 건강검진</strong>
                    <button type="button" class="crew-text-btn crew-text-danger" data-del-log="checkup:${escapeHtml(c.id)}">삭제</button>
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:10px;font-size:0.9rem;margin-top:4px">
                    ${chips.map((ch) => `<span>${ch}</span>`).join('')}
                  </div>
                  ${c.note ? `<div class="crew-hint" style="margin-top:6px">${escapeHtml(c.note)}</div>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `}
      </section>
    `;
  }

  function renderCoachTab(data) {
    const d = ensureDataShape(data);
    const viewId = getViewMemberId(d);
    const targetMember = viewId === 'all' ? findMember(d, getMyMemberId(d)) : findMember(d, viewId);
    const targetName = viewId === 'all' ? '크루 전체' : (targetMember ? targetMember.name : '멤버');
    const syn = targetMember && d.synthesisByMember ? d.synthesisByMember[targetMember.id] : null;

    const memberNotes = viewId === 'all' ? d.notes : d.notes.filter((n) => n.memberId === viewId);
    const q = crewState.notesQuery.trim().toLowerCase();
    const filtered = q ? memberNotes.filter((n) => (n.text || '').toLowerCase().includes(q)) : memberNotes;
    const visibleNotes = filtered.slice(0, crewState.notesLimit);
    const remainingNotes = Math.max(0, filtered.length - visibleNotes.length);

    // Shared Crew Q&A (ALWAYS shows everyone's questions & answers so the whole crew benefits!)
    const allQa = d.qaLogs || [];
    const qaQ = crewState.qaQuery.trim().toLowerCase();
    const filteredQa = qaQ
      ? allQa.filter((item) =>
          (item.question || '').toLowerCase().includes(qaQ) ||
          (item.answer || '').toLowerCase().includes(qaQ) ||
          (item.askerName || '').toLowerCase().includes(qaQ)
        )
      : allQa;
    const visibleQa = filteredQa.slice(0, crewState.qaLimit);
    const remainingQa = Math.max(0, filteredQa.length - visibleQa.length);

    return `
      ${renderMemberPills(d, true)}

      <!-- Quick Ask AI -->
      <section class="block">
        <div class="sec-head-row">
          <h2 class="block-heading" style="margin:0;border:none;padding:0">AI 코치에게 물어보기 (${escapeHtml(targetName)} 데이터 반영)</h2>
          <button type="button" id="crew-run-synthesis" class="action-btn" ${crewState.synthesizing ? 'disabled' : ''}>
            ${crewState.synthesizing ? '정리 중…' : `${escapeHtml(targetMember ? targetMember.name : '내')} 맞춤 요약`}
          </button>
        </div>
        <div class="nav-divider" style="margin:8px 0 12px"></div>
        <div class="crew-card">
          ${crewState.askError ? `<div class="crew-error" style="margin-bottom:10px">${escapeHtml(crewState.askError)}</div>` : ''}
          <textarea
            id="crew-ask-input"
            class="crew-textarea"
            rows="2"
            placeholder="체중 감량, 혈당, ApoB, 운동 루틴, 음주 영향 등 궁금한 점을 물어보세요. 답변은 아래 크루 공유 Q&A에 자동 저장됩니다."
          >${escapeHtml(crewState.askDraft)}</textarea>
          <div class="crew-ask-bar">
            <div class="crew-ask-left">
              <button
                type="button"
                id="crew-ask-voice-btn"
                class="action-btn ${crewState.recording && crewState.recordingTarget === 'ask' ? 'is-recording-sm' : ''}"
                ${crewState.transcribing || crewState.asking || (crewState.recording && crewState.recordingTarget !== 'ask') ? 'disabled' : ''}
              >
                ${crewState.recording && crewState.recordingTarget === 'ask'
                  ? `■ 종료 (<span id="crew-ask-rec-timer">${formatDuration(crewState.recordingSec)}</span>)`
                  : crewState.transcribing && crewState.recordingTarget === 'ask' ? '변환 중…' : '● 말하기'}
              </button>
              ${crewState.recording && crewState.recordingTarget === 'ask' ? `<button type="button" id="crew-ask-voice-cancel" class="action-btn">취소</button>` : ''}
              ${crewState.config.provider !== 'openai' ? `
                <label class="crew-check-label">
                  <input type="checkbox" id="crew-ask-search" ${crewState.askUseSearch ? 'checked' : ''} />
                  <span>웹 검색</span>
                </label>
              ` : ''}
            </div>
            <button type="button" id="crew-ask-submit" class="crew-primary-btn" ${crewState.asking || crewState.transcribing || crewState.recording ? 'disabled' : ''}>
              ${crewState.asking ? '답변 찾는 중…' : '물어보고 공유'}
            </button>
          </div>
        </div>
      </section>

      <!-- Shared Crew Q&A Archive (Visible to all members, editable & deletable) -->
      <section class="block">
        <div class="sec-head-row" style="flex-wrap:wrap">
          <h2 class="block-heading" style="margin:0;border:none;padding:0">크루 공유 Q&amp;A (${allQa.length}건 · 전원 공유)</h2>
          ${allQa.length > 0 ? `<input id="crew-qa-search" class="crew-mini-search" style="width:190px" type="search" value="${escapeHtml(crewState.qaQuery)}" placeholder="Q&A 검색…" />` : ''}
        </div>
        <div class="nav-divider" style="margin:8px 0 12px"></div>
        ${visibleQa.length === 0 ? `
          <div class="crew-card">
            <p class="crew-hint" style="margin:0">${qaQ ? '검색과 일치하는 Q&A가 없습니다.' : '아직 질문 기록이 없습니다. 위에서 AI 코치에게 질문하면 크루 전체에 공유됩니다.'}</p>
          </div>
        ` : `
          <div class="myth-list">
            ${visibleQa.map((item, idx) => {
              if (crewState.editingQaId === item.id) {
                return `
                  <div class="myth-card">
                    <div class="crew-field" style="margin-bottom:8px">
                      <label for="qa-edit-q">질문</label>
                      <textarea id="qa-edit-q" class="crew-textarea" rows="2">${escapeHtml(item.question)}</textarea>
                    </div>
                    <div class="crew-field" style="margin-bottom:8px">
                      <label for="qa-edit-a">답변 / 메모 수정</label>
                      <textarea id="qa-edit-a" class="crew-textarea" rows="5">${escapeHtml(item.answer)}</textarea>
                    </div>
                    <div class="crew-form-actions">
                      <button type="button" class="crew-primary-btn" data-save-qa="${escapeHtml(item.id)}">수정 저장</button>
                      <button type="button" class="action-btn" data-cancel-qa="1">취소</button>
                    </div>
                  </div>
                `;
              }
              const isOpen = crewState.expandedQaIds[item.id] !== undefined ? crewState.expandedQaIds[item.id] : idx === 0;
              return `
                <div class="myth-card">
                  <div class="crew-note-head">
                    <div class="crew-note-meta">
                      <span>${escapeHtml(formatDateTime(item.createdAt))}</span>
                      <span class="crew-tag is-weight">${escapeHtml(item.askerName || '멤버')}</span>
                      ${item.targetLabel && item.targetLabel !== item.askerName ? `<span class="crew-tag">${escapeHtml(item.targetLabel)} 기준</span>` : ''}
                      ${item.usedSearch ? `<span class="crew-tag is-workout">웹검색</span>` : ''}
                      ${item.updatedAt && item.updatedAt !== item.createdAt ? `<span>수정됨</span>` : ''}
                    </div>
                    <div class="crew-note-actions">
                      <button type="button" class="crew-text-btn" data-toggle-qa="${escapeHtml(item.id)}">${isOpen ? '접기' : '답변 보기'}</button>
                      <button type="button" class="crew-text-btn" data-edit-qa="${escapeHtml(item.id)}">수정</button>
                      <button type="button" class="crew-text-btn crew-text-danger" data-del-log="qa:${escapeHtml(item.id)}">삭제</button>
                    </div>
                  </div>
                  <div class="qa-question" data-toggle-qa="${escapeHtml(item.id)}">Q. ${escapeHtml(item.question)}</div>
                  ${isOpen ? `
                    <div class="qa-answer-box">
                      <div class="crew-ask-answer-body">${formatAnswerHtml(item.answer)}</div>
                      ${item.sources && item.sources.length > 0 ? `
                        <div class="crew-ask-sources">
                          <span style="font-size:0.74rem;color:var(--ink-muted)">참고:</span>
                          ${item.sources.map((s) => `<a href="${escapeHtml(s.uri)}" target="_blank" rel="noopener noreferrer" class="crew-source-pill">${escapeHtml(s.title)}</a>`).join('')}
                        </div>
                      ` : ''}
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
          ${remainingQa > 0 ? `
            <div style="margin-top:10px;text-align:center">
              <button type="button" id="crew-qa-more" class="action-btn">이전 Q&amp;A 더 보기 (${remainingQa}건)</button>
            </div>
          ` : ''}
        `}
      </section>

      <!-- AI Synthesis -->
      ${syn && ((syn.upcoming && syn.upcoming.length > 0) || (syn.actionPoints && syn.actionPoints.length > 0)) ? `
        <section class="block">
          <h2 class="block-heading">${escapeHtml(targetMember.name)} · AI 맞춤 포인트</h2>
          <div class="myth-list">
            ${(syn.upcoming || []).map((item) => {
              const ref = findTopicTitle(item.relatedTopic);
              return `
                <div class="preview-box">
                  <div class="preview-label">${escapeHtml(item.timing || '체크')} · ${escapeHtml(item.title)}</div>
                  <div>${escapeHtml(item.detail)}</div>
                  ${ref ? `<button type="button" class="myth-source-link" data-crew-jump="${escapeHtml(ref.secId)}/${escapeHtml(ref.topicId)}">관련 가이드: ${escapeHtml(ref.label)} →</button>` : ''}
                </div>
              `;
            }).join('')}
            ${(syn.actionPoints || []).map((item) => {
              const ref = findTopicTitle(item.relatedTopic);
              return `
                <div class="myth-card">
                  <div style="font-weight:700;font-size:0.93rem;margin-bottom:4px">${escapeHtml(item.title)}</div>
                  <div class="fact-text">${escapeHtml(item.detail)}</div>
                  ${ref ? `<button type="button" class="myth-source-link" data-crew-jump="${escapeHtml(ref.secId)}/${escapeHtml(ref.topicId)}">관련 가이드: ${escapeHtml(ref.label)} →</button>` : ''}
                </div>
              `;
            }).join('')}
          </div>
          <div class="crew-meta-foot" style="margin-top:8px">마지막 업데이트: ${escapeHtml(formatDateTime(syn.generatedAt))}</div>
        </section>
      ` : ''}

      <!-- Free Notes Composer & Archive -->
      <section class="block">
        <h2 class="block-heading">자유 메모 · 검진 복붙 (${memberNotes.length}건)</h2>
        <div class="crew-card" style="margin-bottom:12px">
          <div class="crew-composer-top">
            <button
              type="button"
              id="crew-voice-btn"
              class="crew-voice-btn ${crewState.recording && crewState.recordingTarget === 'note' ? 'is-recording' : ''}"
              ${crewState.transcribing || (crewState.recording && crewState.recordingTarget !== 'note') ? 'disabled' : ''}
            >
              ${crewState.recording && crewState.recordingTarget === 'note'
                ? `■ 녹음 종료 (<span id="crew-rec-timer">${formatDuration(crewState.recordingSec)}</span>)`
                : crewState.transcribing && crewState.recordingTarget === 'note' ? '받아쓰는 중…' : '● 말해서 받아쓰기'}
            </button>
            ${crewState.recording && crewState.recordingTarget === 'note' ? `<button type="button" id="crew-voice-cancel" class="action-btn">취소</button>` : ''}
            <span class="crew-hint" style="margin:0">저장 대상: <strong>${escapeHtml(targetMember ? targetMember.name : '나')}</strong></span>
          </div>
          <textarea id="crew-draft-input" class="crew-textarea" rows="3" placeholder="식단·컨디션·검진 상세 메모·운동 계획 등을 편하게 적어두세요.">${escapeHtml(crewState.draftText)}</textarea>
          <div class="crew-composer-bottom">
            <span class="crew-hint" style="margin:0">영구 보관 · AI 코치에 자동 반영</span>
            <button type="button" id="crew-save-note" class="crew-primary-btn" ${crewState.saving || crewState.transcribing ? 'disabled' : ''}>메모 저장</button>
          </div>
        </div>

        ${memberNotes.length > 0 ? `
          <div style="margin-bottom:10px">
            <input id="crew-notes-search" class="crew-mini-search" type="search" value="${escapeHtml(crewState.notesQuery)}" placeholder="메모 검색…" />
          </div>
          <div class="myth-list">
            ${visibleNotes.map((note) => {
              if (crewState.editingNoteId === note.id) {
                return `
                  <div class="myth-card">
                    <textarea id="crew-edit-textarea" class="crew-textarea" rows="3">${escapeHtml(note.text)}</textarea>
                    <div class="crew-form-actions">
                      <button type="button" class="crew-primary-btn" data-save-edit="${escapeHtml(note.id)}">수정 저장</button>
                      <button type="button" class="action-btn" data-cancel-edit="1">취소</button>
                    </div>
                  </div>
                `;
              }
              const mem = findMember(d, note.memberId);
              return `
                <div class="myth-card">
                  <div class="crew-note-head">
                    <div class="crew-note-meta">
                      <span>${escapeHtml(formatDateTime(note.createdAt))}</span>
                      <span class="crew-tag">${escapeHtml(mem ? mem.name : (note.author || '멤버'))}</span>
                      ${note.source === 'voice' ? `<span class="crew-tag is-weight">음성</span>` : ''}
                    </div>
                    <div class="crew-note-actions">
                      <button type="button" class="crew-text-btn" data-edit-note="${escapeHtml(note.id)}">수정</button>
                      <button type="button" class="crew-text-btn crew-text-danger" data-del-log="note:${escapeHtml(note.id)}">삭제</button>
                    </div>
                  </div>
                  <div class="crew-note-body">${escapeHtml(note.text).replace(/\n/g, '<br>')}</div>
                </div>
              `;
            }).join('')}
          </div>
          ${remainingNotes > 0 ? `
            <div style="margin-top:10px;text-align:center">
              <button type="button" id="crew-notes-more" class="action-btn">이전 메모 더 보기 (${remainingNotes}건)</button>
            </div>
          ` : ''}
        ` : ''}
      </section>
    `;
  }

  function renderUnlockedHtml() {
    const d = ensureDataShape(crewState.data);
    return `
      <div class="article-meta-bar">
        <div class="breadcrumb">
          <button type="button" class="breadcrumb-link" data-go-home="1">← 목차</button>
          <span>우리 크루 (${d.members.length}명)${crewState.config.githubToken && crewState.config.githubRepo ? '' : ' · (로컬 모드)'}</span>
        </div>
        <div class="article-actions">
          <button type="button" id="crew-refresh" class="action-btn" ${crewState.loading ? 'disabled' : ''}>새로고침</button>
          <button type="button" id="crew-toggle-settings" class="action-btn ${crewState.showSettings ? 'is-active' : ''}">설정</button>
          <button type="button" id="crew-lock" class="action-btn">잠금</button>
        </div>
      </div>

      ${crewState.statusError ? `<div class="crew-error">${escapeHtml(crewState.statusError)}</div>` : ''}
      ${crewState.showSettings ? renderSettingsPanel(d) : ''}

      <div class="crew-subtabs" role="tablist" aria-label="크루 화면 선택">
        <button type="button" class="crew-subtab ${crewState.activeTab === 'board' ? 'active' : ''}" data-crew-tab="board" role="tab">크루 현황</button>
        <button type="button" class="crew-subtab ${crewState.activeTab === 'trends' ? 'active' : ''}" data-crew-tab="trends" role="tab">기록 · 추이</button>
        <button type="button" class="crew-subtab ${crewState.activeTab === 'checkups' ? 'active' : ''}" data-crew-tab="checkups" role="tab">연 1회 검진</button>
        <button type="button" class="crew-subtab ${crewState.activeTab === 'coach' ? 'active' : ''}" data-crew-tab="coach" role="tab">AI 코치 · 메모</button>
      </div>

      ${crewState.activeTab === 'board' ? renderBoardTab(d) : ''}
      ${crewState.activeTab === 'trends' ? renderTrendsTab(d) : ''}
      ${crewState.activeTab === 'checkups' ? renderCheckupsTab(d) : ''}
      ${crewState.activeTab === 'coach' ? renderCoachTab(d) : ''}
    `;
  }

  function rerenderIfActive() {
    if (activeContainer && window.location.hash === '#crew') {
      renderView(activeContainer);
    }
  }

  function renderView(container) {
    activeContainer = container;
    container.innerHTML = crewState.unlocked ? renderUnlockedHtml() : renderLockedHtml();
    bindViewEvents(container);
  }

  function parseOptNum(sel, container) {
    const el = container.querySelector(sel);
    const raw = el ? el.value.trim() : '';
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : null;
  }

  function bindViewEvents(container) {
    container.querySelectorAll('[data-crew-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crewState.lockedMode = btn.dataset.crewMode;
        crewState.statusError = '';
        renderView(container);
      });
    });

    const unlockForm = container.querySelector('#crew-unlock-form');
    if (unlockForm) {
      unlockForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const pw = container.querySelector('#crew-unlock-pw').value;
        const tok = (container.querySelector('#crew-unlock-token') || {}).value || '';
        const repo = (container.querySelector('#crew-unlock-repo') || {}).value || '';
        unlockWithPassphrase(pw, tok.trim(), repo.trim());
      });
    }

    const setupForm = container.querySelector('#crew-setup-form');
    if (setupForm) {
      setupForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const names = ['#setup-m1', '#setup-m2', '#setup-m3']
          .map((sel) => (container.querySelector(sel).value || '').trim())
          .filter(Boolean);
        const members = (names.length > 0 ? names : ['멤버 1']).map((name, i) => ({
          id: `m_${Date.now()}_${i + 1}`,
          name,
          heightCm: null,
          startWeightKg: null,
          targetWeightKg: null,
          targetStartDate: '',
          goalNote: ''
        }));
        const passphrase = container.querySelector('#setup-pw').value;
        const provider = container.querySelector('#setup-provider').value;
        const apiKey = container.querySelector('#setup-apikey').value.trim();
        const githubRepo = container.querySelector('#setup-gh-repo').value.trim();
        const githubToken = container.querySelector('#setup-gh-token').value.trim();

        crewState.config = {
          ...crewState.config,
          passphrase,
          provider,
          apiKey,
          sttModel: provider === 'openai' ? 'gpt-transcribe' : 'gemini-3.8-flash',
          agentModel: provider === 'openai' ? 'gpt-4.1-mini' : 'gemini-3.8-flash',
          githubRepo,
          githubToken,
          myMemberId: members[0].id
        };
        window.CrewSync.saveDeviceConfig(crewState.config);
        crewState.data = window.CrewSync.createEmptyCrewData(members);
        crewState.unlocked = true;
        await persistData('크루 건강 공간을 생성했습니다');
      });
    }

    const pairForm = container.querySelector('#crew-pair-form');
    if (pairForm) {
      pairForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = container.querySelector('#pair-code').value.trim();
        const pw = container.querySelector('#pair-pw').value;
        crewState.statusError = '';
        crewState.loading = true;
        renderView(container);
        try {
          const decoded = await window.CrewCrypto.decodePairingCode(code, pw);
          crewState.config = { ...crewState.config, ...decoded, passphrase: pw };
          window.CrewSync.saveDeviceConfig(crewState.config);
          await unlockWithPassphrase(pw);
          if (crewState.unlocked) hooks.showToast('크루 기기 연결 완료 · 작성자에서 본인 이름을 선택하세요');
        } catch (err) {
          crewState.loading = false;
          crewState.statusError = err.message || '연결 코드 복호화 실패';
          renderView(container);
        }
      });
    }

    const refreshBtn = container.querySelector('#crew-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', refreshFromRemote);

    const settingsBtn = container.querySelector('#crew-toggle-settings');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', () => {
        crewState.showSettings = !crewState.showSettings;
        renderView(container);
      });
    }
    const closeSettingsBtn = container.querySelector('#crew-close-settings');
    if (closeSettingsBtn) {
      closeSettingsBtn.addEventListener('click', () => {
        crewState.showSettings = false;
        renderView(container);
      });
    }

    const lockBtn = container.querySelector('#crew-lock');
    if (lockBtn) {
      lockBtn.addEventListener('click', () => {
        cancelVoiceRecording();
        window.CrewSync.clearPassphrase();
        crewState.config.passphrase = '';
        crewState.unlocked = false;
        crewState.data = null;
        crewState.showSettings = false;
        crewState.quickForm = null;
        crewState.showCheckupForm = false;
        crewState.askResult = null;
        crewState.askDraft = '';
        crewState.lockedMode = 'unlock';
        hooks.onStateChange();
        renderView(container);
        hooks.showToast('크루 기록을 잠갔습니다');
      });
    }

    // Tabs & Member switches
    container.querySelectorAll('[data-crew-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crewState.activeTab = btn.dataset.crewTab;
        renderView(container);
      });
    });

    container.querySelectorAll('[data-view-member]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crewState.viewMemberId = btn.dataset.viewMember;
        renderView(container);
      });
    });

    container.querySelectorAll('[data-inspect-member]').forEach((card) => {
      card.addEventListener('click', () => {
        crewState.viewMemberId = card.dataset.inspectMember;
        crewState.activeTab = 'trends';
        renderView(container);
      });
    });

    const quickWho = container.querySelector('#quick-who-select');
    if (quickWho) {
      quickWho.addEventListener('change', (e) => {
        crewState.config.myMemberId = e.target.value;
        window.CrewSync.saveDeviceConfig(crewState.config);
        renderView(container);
      });
    }

    // Quick Log Form triggers
    container.querySelectorAll('[data-open-qform]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.openQform;
        crewState.quickForm = crewState.quickForm === kind ? null : kind;
        renderView(container);
      });
    });
    container.querySelectorAll('[data-close-qform]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crewState.quickForm = null;
        renderView(container);
      });
    });

    container.querySelectorAll('[data-wk-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crewState.quickWorkoutType = btn.dataset.wkType;
        renderView(container);
      });
    });
    container.querySelectorAll('[data-dr-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crewState.quickDrinkLabel = btn.dataset.drPreset;
        renderView(container);
      });
    });
    container.querySelectorAll('[data-gl-timing]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crewState.quickGlucoseTiming = btn.dataset.glTiming;
        renderView(container);
      });
    });

    const qwkForm = container.querySelector('#quick-workout-form');
    if (qwkForm) {
      qwkForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = ensureDataShape(crewState.data);
        const date = (container.querySelector('#qwk-date').value || '').trim() || getLocalDateStr();
        const minutes = parseOptNum('#qwk-min', container);
        const note = (container.querySelector('#qwk-note').value || '').trim();
        const type = crewState.quickWorkoutType === '기타' && note ? note : crewState.quickWorkoutType;
        const now = new Date().toISOString();
        d.workoutLogs = [{
          id: `wk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          memberId: getMyMemberId(d),
          date,
          type,
          minutes: minutes != null ? Math.round(minutes) : null,
          note: crewState.quickWorkoutType === '기타' && note ? '' : note,
          createdAt: now,
          updatedAt: now
        }, ...d.workoutLogs].sort((a, b) => (b.date || '').localeCompare(a.date || '') || new Date(b.createdAt) - new Date(a.createdAt));
        crewState.quickForm = null;
        await persistData('운동을 기록했습니다');
      });
    }

    const qwtForm = container.querySelector('#quick-weight-form');
    if (qwtForm) {
      qwtForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const kg = parseOptNum('#qwt-kg', container);
        if (kg == null) { hooks.showToast('체중 숫자를 입력해 주세요'); return; }
        const d = ensureDataShape(crewState.data);
        const date = (container.querySelector('#qwt-date').value || '').trim() || getLocalDateStr();
        const note = (container.querySelector('#qwt-note').value || '').trim();
        const now = new Date().toISOString();
        d.weightLogs = [{
          id: `wt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          memberId: getMyMemberId(d),
          date,
          kg,
          note,
          createdAt: now,
          updatedAt: now
        }, ...d.weightLogs].sort((a, b) => (b.date || '').localeCompare(a.date || '') || new Date(b.createdAt) - new Date(a.createdAt));
        crewState.quickForm = null;
        await persistData(`체중 ${kg}kg 저장 완료`);
      });
    }

    const qdrForm = container.querySelector('#quick-drink-form');
    if (qdrForm) {
      qdrForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = ensureDataShape(crewState.data);
        const date = (container.querySelector('#qdr-date').value || '').trim() || getLocalDateStr();
        const note = (container.querySelector('#qdr-note').value || '').trim();
        const label = crewState.quickDrinkLabel === '기타' && note ? note : crewState.quickDrinkLabel;
        const now = new Date().toISOString();
        d.drinkLogs = [{
          id: `dr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          memberId: getMyMemberId(d),
          date,
          label,
          note: crewState.quickDrinkLabel === '기타' && note ? '' : note,
          createdAt: now,
          updatedAt: now
        }, ...d.drinkLogs].sort((a, b) => (b.date || '').localeCompare(a.date || '') || new Date(b.createdAt) - new Date(a.createdAt));
        crewState.quickForm = null;
        await persistData('음주를 기록했습니다');
      });
    }

    const qglForm = container.querySelector('#quick-glucose-form');
    if (qglForm) {
      qglForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const mgdl = parseOptNum('#qgl-val', container);
        if (mgdl == null) { hooks.showToast('혈당 숫자를 입력해 주세요'); return; }
        const d = ensureDataShape(crewState.data);
        const date = (container.querySelector('#qgl-date').value || '').trim() || getLocalDateStr();
        const note = (container.querySelector('#qgl-note').value || '').trim();
        const now = new Date().toISOString();
        d.glucoseLogs = [{
          id: `gl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          memberId: getMyMemberId(d),
          date,
          timing: crewState.quickGlucoseTiming,
          mgdl: Math.round(mgdl),
          note,
          createdAt: now,
          updatedAt: now
        }, ...d.glucoseLogs].sort((a, b) => (b.date || '').localeCompare(a.date || '') || new Date(b.createdAt) - new Date(a.createdAt));
        crewState.quickForm = null;
        await persistData(`혈당 ${Math.round(mgdl)} 저장 완료`);
      });
    }

    const feedMoreBtn = container.querySelector('#crew-feed-more');
    if (feedMoreBtn) {
      feedMoreBtn.addEventListener('click', () => {
        crewState.feedLimit += 15;
        renderView(container);
      });
    }

    // Checkup form
    const toggleCkBtn = container.querySelector('#crew-toggle-checkup-form');
    if (toggleCkBtn) {
      toggleCkBtn.addEventListener('click', () => {
        crewState.showCheckupForm = !crewState.showCheckupForm;
        renderView(container);
      });
    }
    const cancelCkBtn = container.querySelector('#crew-checkup-cancel');
    if (cancelCkBtn) {
      cancelCkBtn.addEventListener('click', () => {
        crewState.showCheckupForm = false;
        renderView(container);
      });
    }
    const ckForm = container.querySelector('#crew-checkup-form');
    if (ckForm) {
      ckForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = ensureDataShape(crewState.data);
        const rawViewId = getViewMemberId(d);
        const memberId = rawViewId === 'all' ? getMyMemberId(d) : rawViewId;
        const date = (container.querySelector('#ck-date').value || '').trim() || getLocalDateStr();
        const entry = {
          id: `ck_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          memberId,
          date,
          weight: parseOptNum('#ck-weight', container),
          glucose: parseOptNum('#ck-glucose', container),
          hba1c: parseOptNum('#ck-hba1c', container),
          apob: parseOptNum('#ck-apob', container),
          apoa1: parseOptNum('#ck-apoa1', container),
          ldl: parseOptNum('#ck-ldl', container),
          hdl: parseOptNum('#ck-hdl', container),
          tg: parseOptNum('#ck-tg', container),
          alt: parseOptNum('#ck-alt', container),
          ggt: parseOptNum('#ck-ggt', container),
          note: (container.querySelector('#ck-note').value || '').trim(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        if (entry.weight == null && entry.glucose == null && entry.hba1c == null && entry.apob == null && entry.apoa1 == null && entry.ldl == null && entry.tg == null && entry.hdl == null && entry.alt == null && entry.ggt == null) {
          hooks.showToast('최소 1개 이상의 검진 수치를 입력해 주세요');
          return;
        }
        d.checkupLogs = [entry, ...d.checkupLogs].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        crewState.showCheckupForm = false;
        await persistData('건강검진 결과를 저장했습니다');
      });
    }

    // Unified log deletion with tombstone
    container.querySelectorAll('[data-del-log]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const [kind, id] = btn.dataset.delLog.split(':');
        if (!window.confirm('이 기록을 삭제할까요?')) return;
        const d = ensureDataShape(crewState.data);
        const map = {
          weight: ['weightLogs', 'deletedWeightIds'],
          workout: ['workoutLogs', 'deletedWorkoutIds'],
          drink: ['drinkLogs', 'deletedDrinkIds'],
          glucose: ['glucoseLogs', 'deletedGlucoseIds'],
          checkup: ['checkupLogs', 'deletedCheckupIds'],
          note: ['notes', 'deletedNoteIds'],
          qa: ['qaLogs', 'deletedQaIds']
        };
        const pair = map[kind];
        if (!pair) return;
        d[pair[0]] = d[pair[0]].filter((x) => x.id !== id);
        d[pair[1]] = Array.from(new Set([...d[pair[1]], id]));
        await persistData('기록을 삭제했습니다');
      });
    });

    // AI Coach & Notes bindings
    const runSynBtn = container.querySelector('#crew-run-synthesis');
    if (runSynBtn) {
      runSynBtn.addEventListener('click', () => runSynthesis(getViewMemberId(crewState.data)));
    }
    const askInput = container.querySelector('#crew-ask-input');
    if (askInput) {
      askInput.addEventListener('input', (e) => { crewState.askDraft = e.target.value; });
      askInput.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); runAskQuestion(); }
      });
    }
    const askVoiceBtn = container.querySelector('#crew-ask-voice-btn');
    if (askVoiceBtn) askVoiceBtn.addEventListener('click', () => toggleVoiceRecording('ask'));
    const askVoiceCancel = container.querySelector('#crew-ask-voice-cancel');
    if (askVoiceCancel) askVoiceCancel.addEventListener('click', cancelVoiceRecording);
    const askSearchCheck = container.querySelector('#crew-ask-search');
    if (askSearchCheck) askSearchCheck.addEventListener('change', (e) => { crewState.askUseSearch = e.target.checked; });
    const askSubmitBtn = container.querySelector('#crew-ask-submit');
    if (askSubmitBtn) askSubmitBtn.addEventListener('click', runAskQuestion);

    // Shared Crew Q&A search, expand/collapse, edit, load-more
    const qaSearch = container.querySelector('#crew-qa-search');
    if (qaSearch) {
      qaSearch.addEventListener('input', (e) => {
        const pos = e.target.selectionStart;
        crewState.qaQuery = e.target.value;
        crewState.qaLimit = 6;
        renderView(container);
        const re = container.querySelector('#crew-qa-search');
        if (re) { re.focus(); re.setSelectionRange(pos, pos); }
      });
    }
    container.querySelectorAll('[data-toggle-qa]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.toggleQa;
        const d = ensureDataShape(crewState.data);
        const idx = (d.qaLogs || []).findIndex((x) => x.id === id);
        const currentlyOpen = crewState.expandedQaIds[id] !== undefined ? crewState.expandedQaIds[id] : idx === 0;
        crewState.expandedQaIds[id] = !currentlyOpen;
        renderView(container);
      });
    });
    container.querySelectorAll('[data-edit-qa]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crewState.editingQaId = btn.dataset.editQa;
        renderView(container);
      });
    });
    container.querySelectorAll('[data-cancel-qa]').forEach((btn) => {
      btn.addEventListener('click', () => {
        crewState.editingQaId = null;
        renderView(container);
      });
    });
    container.querySelectorAll('[data-save-qa]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.saveQa;
        const qVal = (container.querySelector('#qa-edit-q') || {}).value || '';
        const aVal = (container.querySelector('#qa-edit-a') || {}).value || '';
        if (!qVal.trim()) { hooks.showToast('질문 내용이 비어 있습니다'); return; }
        const d = ensureDataShape(crewState.data);
        d.qaLogs = d.qaLogs.map((x) =>
          x.id === id ? { ...x, question: qVal.trim(), answer: aVal.trim(), updatedAt: new Date().toISOString() } : x
        );
        crewState.editingQaId = null;
        crewState.expandedQaIds[id] = true;
        await persistData('공유 Q&A를 수정했습니다');
      });
    });
    const qaMoreBtn = container.querySelector('#crew-qa-more');
    if (qaMoreBtn) {
      qaMoreBtn.addEventListener('click', () => {
        crewState.qaLimit += 10;
        renderView(container);
      });
    }

    const voiceBtn = container.querySelector('#crew-voice-btn');
    if (voiceBtn) voiceBtn.addEventListener('click', () => toggleVoiceRecording('note'));
    const voiceCancel = container.querySelector('#crew-voice-cancel');
    if (voiceCancel) voiceCancel.addEventListener('click', cancelVoiceRecording);
    const draftInput = container.querySelector('#crew-draft-input');
    if (draftInput) {
      draftInput.addEventListener('input', (e) => {
        crewState.draftText = e.target.value;
        if (!crewState.draftText.trim()) crewState.draftSource = 'text';
      });
    }
    const saveNoteBtn = container.querySelector('#crew-save-note');
    if (saveNoteBtn) {
      saveNoteBtn.addEventListener('click', async () => {
        const text = crewState.draftText.trim();
        if (!text) { hooks.showToast('메모 내용을 입력해 주세요'); return; }
        const d = ensureDataShape(crewState.data);
        const rawViewId = getViewMemberId(d);
        const mid = rawViewId === 'all' ? getMyMemberId(d) : rawViewId;
        const mem = findMember(d, mid);
        const now = new Date().toISOString();
        d.notes = [{
          id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          memberId: mid,
          author: mem ? mem.name : '멤버',
          source: crewState.draftSource || 'text',
          text,
          createdAt: now,
          updatedAt: now
        }, ...d.notes];
        crewState.draftText = '';
        crewState.draftSource = 'text';
        await persistData('메모를 저장했습니다');
      });
    }

    const notesSearch = container.querySelector('#crew-notes-search');
    if (notesSearch) {
      notesSearch.addEventListener('input', (e) => {
        const pos = e.target.selectionStart;
        crewState.notesQuery = e.target.value;
        crewState.notesLimit = 8;
        renderView(container);
        const re = container.querySelector('#crew-notes-search');
        if (re) { re.focus(); re.setSelectionRange(pos, pos); }
      });
    }
    container.querySelectorAll('[data-edit-note]').forEach((btn) => {
      btn.addEventListener('click', () => { crewState.editingNoteId = btn.dataset.editNote; renderView(container); });
    });
    container.querySelectorAll('[data-cancel-edit]').forEach((btn) => {
      btn.addEventListener('click', () => { crewState.editingNoteId = null; renderView(container); });
    });
    container.querySelectorAll('[data-save-edit]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.saveEdit;
        const ta = container.querySelector('#crew-edit-textarea');
        const newText = ta ? ta.value.trim() : '';
        if (!newText) { hooks.showToast('내용이 비어 있습니다'); return; }
        const d = ensureDataShape(crewState.data);
        d.notes = d.notes.map((n) => (n.id === id ? { ...n, text: newText, updatedAt: new Date().toISOString() } : n));
        crewState.editingNoteId = null;
        await persistData('메모를 수정했습니다');
      });
    });
    const notesMoreBtn = container.querySelector('#crew-notes-more');
    if (notesMoreBtn) {
      notesMoreBtn.addEventListener('click', () => { crewState.notesLimit += 20; renderView(container); });
    }

    container.querySelectorAll('[data-crew-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [secId, topicId] = btn.dataset.crewJump.split('/');
        hooks.onJumpTopic(secId, topicId);
      });
    });

    // Settings: Member add/remove & save
    const addMemberBtn = container.querySelector('#crew-add-member');
    if (addMemberBtn) {
      addMemberBtn.addEventListener('click', () => {
        const d = ensureDataShape(crewState.data);
        d.members = [
          ...d.members,
          { id: `m_${Date.now()}_${d.members.length + 1}`, name: `멤버 ${d.members.length + 1}`, heightCm: null, startWeightKg: null, targetWeightKg: null, targetStartDate: '', goalNote: '' }
        ];
        d.membersUpdatedAt = new Date().toISOString();
        renderView(container);
      });
    }
    container.querySelectorAll('[data-remove-member]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = ensureDataShape(crewState.data);
        if (d.members.length <= 1) return;
        if (!window.confirm('이 멤버를 목록에서 삭제할까요? (기존 기록은 데이터에 남습니다)')) return;
        d.members = d.members.filter((m) => m.id !== btn.dataset.removeMember);
        d.membersUpdatedAt = new Date().toISOString();
        renderView(container);
      });
    });

    const settingsForm = container.querySelector('#crew-settings-form');
    if (settingsForm) {
      settingsForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const newGhToken = container.querySelector('#cfg-gh-token').value.trim();
        if (newGhToken && !newGhToken.startsWith('github_pat_') && !newGhToken.startsWith('ghp_')) {
          crewState.statusError = 'GitHub 토큰 형식이 올바르지 않습니다 (github_pat_... 로 시작해야 합니다).';
          renderView(container);
          return;
        }
        const d = ensureDataShape(crewState.data);
        const updatedMembers = [];
        container.querySelectorAll('[data-member-edit-id]').forEach((row) => {
          const id = row.dataset.memberEditId;
          const getVal = (f) => (row.querySelector(`[data-mf="${f}"]`) || {}).value || '';
          const getNum = (f) => {
            const raw = getVal(f).trim();
            if (!raw) return null;
            const n = Number(raw);
            return Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : null;
          };
          updatedMembers.push({
            id,
            name: getVal('name').trim() || '멤버',
            heightCm: getNum('heightCm'),
            startWeightKg: getNum('startWeightKg'),
            targetWeightKg: getNum('targetWeightKg'),
            targetStartDate: getVal('targetStartDate').trim(),
            goalNote: getVal('goalNote').trim()
          });
        });
        if (updatedMembers.length > 0) {
          d.members = updatedMembers;
          d.membersUpdatedAt = new Date().toISOString();
        }
        const provider = container.querySelector('#cfg-provider').value;
        crewState.config = {
          ...crewState.config,
          myMemberId: container.querySelector('#cfg-my-member').value,
          provider,
          apiKey: container.querySelector('#cfg-apikey').value.trim(),
          sttModel: provider === 'openai' ? 'gpt-transcribe' : 'gemini-3.8-flash',
          agentModel: provider === 'openai' ? 'gpt-4.1-mini' : 'gemini-3.8-flash',
          githubRepo: container.querySelector('#cfg-gh-repo').value.trim(),
          githubToken: newGhToken
        };
        window.CrewSync.saveDeviceConfig(crewState.config);
        crewState.showSettings = false;
        await persistData('설정을 저장했습니다');
      });
    }

    const copyPairingBtn = container.querySelector('#crew-copy-pairing');
    if (copyPairingBtn) {
      copyPairingBtn.addEventListener('click', async () => {
        try {
          const readVal = (sel, fb) => { const el = container.querySelector(sel); return el ? el.value.trim() : (fb || ''); };
          const payload = {
            provider: readVal('#cfg-provider', crewState.config.provider) || 'gemini',
            apiKey: readVal('#cfg-apikey', crewState.config.apiKey),
            sttModel: crewState.config.sttModel || 'gemini-3.8-flash',
            agentModel: crewState.config.agentModel || 'gemini-3.8-flash',
            githubToken: readVal('#cfg-gh-token', crewState.config.githubToken),
            githubRepo: readVal('#cfg-gh-repo', crewState.config.githubRepo)
          };
          if (payload.githubToken && !payload.githubToken.startsWith('github_pat_') && !payload.githubToken.startsWith('ghp_')) {
            crewState.statusError = 'GitHub 토큰 형식이 올바르지 않아 연결 코드를 만들 수 없습니다.';
            renderView(container);
            return;
          }
          if (payload.githubToken && payload.githubRepo) {
            copyPairingBtn.disabled = true;
            copyPairingBtn.textContent = '토큰 확인 중…';
            const checkRes = await fetch(`https://api.github.com/repos/${payload.githubRepo}`, {
              headers: { Authorization: `Bearer ${payload.githubToken}`, Accept: 'application/vnd.github+json' },
              cache: 'no-store'
            });
            copyPairingBtn.disabled = false;
            copyPairingBtn.textContent = '크루 기기 연결 코드 복사';
            if (!checkRes.ok) {
              crewState.statusError = `GitHub 토큰이 유효하지 않습니다 (${checkRes.status}).`;
              renderView(container);
              return;
            }
          }
          crewState.statusError = '';
          const code = await window.CrewCrypto.encodePairingCode(payload, crewState.config.passphrase);
          hooks.copyText(code, '크루 연결 코드 복사 완료 (토큰 확인 ✓)');
        } catch (err) {
          copyPairingBtn.disabled = false;
          copyPairingBtn.textContent = '크루 기기 연결 코드 복사';
          crewState.statusError = err.message || '연결 코드 생성 실패';
          renderView(container);
        }
      });
    }

    const exportBtn = container.querySelector('#crew-export-backup');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        window.CrewSync.downloadBackupJson(crewState.data);
        hooks.showToast('크루 기록 JSON 백업을 다운로드했습니다');
      });
    }
  }

  window.CrewUI = {
    init,
    renderView,
    getHomeSummary,
    getSidebarBadge,
    getTopicNote
  };
})();
