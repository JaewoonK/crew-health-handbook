(function () {
  'use strict';

  const MAX_RECORD_SEC = 300;
  const GEMINI_FALLBACK_MODELS = [
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash',
    'gemini-2.0-flash'
  ];

  function pickAudioMimeType() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(mime)) return mime;
    }
    return '';
  }

  function normalizeMimeForApi(mimeType) {
    if (!mimeType) return 'audio/webm';
    return mimeType.split(';')[0].trim().toLowerCase() || 'audio/webm';
  }

  function extensionForMime(mimeType) {
    const clean = normalizeMimeForApi(mimeType);
    if (clean.includes('mp4') || clean.includes('m4a') || clean.includes('aac')) return 'm4a';
    if (clean.includes('ogg')) return 'ogg';
    if (clean.includes('wav')) return 'wav';
    return 'webm';
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || '');
        const commaIdx = res.indexOf(',');
        resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
      };
      reader.onerror = () => reject(new Error('오디오 변환에 실패했습니다.'));
      reader.readAsDataURL(blob);
    });
  }

  async function startRecording(onTick, onAutoStop) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('이 브라우저는 마이크 녹음을 지원하지 않습니다 (HTTPS 환경 필요).');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = pickAudioMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks = [];
    let seconds = 0;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const timer = setInterval(() => {
      seconds += 1;
      if (onTick) onTick(seconds);
      if (seconds >= MAX_RECORD_SEC && onAutoStop) onAutoStop();
    }, 1000);

    recorder.start();

    function cleanup() {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
    }

    return {
      stop() {
        return new Promise((resolve, reject) => {
          recorder.onstop = () => {
            cleanup();
            const finalMime = recorder.mimeType || mimeType || 'audio/webm';
            resolve({ blob: new Blob(chunks, { type: finalMime }), mimeType: finalMime, durationSec: seconds });
          };
          recorder.onerror = (err) => {
            cleanup();
            reject(err.error || new Error('녹음 중 오류가 발생했습니다.'));
          };
          if (recorder.state !== 'inactive') recorder.stop();
          else {
            cleanup();
            resolve({ blob: new Blob(chunks), mimeType: mimeType || 'audio/webm', durationSec: seconds });
          }
        });
      },
      cancel() {
        recorder.onstop = null;
        if (recorder.state !== 'inactive') {
          try { recorder.stop(); } catch { /* ignore */ }
        }
        cleanup();
      }
    };
  }

  async function callGeminiWithFallback(apiKey, preferredModel, bodyObj) {
    const modelsToTry = [preferredModel, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== preferredModel)].filter(Boolean);
    let lastErr = null;

    for (const model of modelsToTry) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(bodyObj)
      });
      if (res.ok) return { json: await res.json(), modelUsed: model };
      const errText = await res.text().catch(() => '');
      lastErr = new Error(`Gemini API 오류 (${res.status}, ${model}): ${errText.slice(0, 180)}`);
      if (res.status !== 404) throw lastErr;
    }
    throw lastErr || new Error('사용 가능한 Gemini 모델을 찾지 못했습니다.');
  }

  function extractGeminiText(json) {
    const parts = json && json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts;
    if (!Array.isArray(parts)) return '';
    return parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('').trim();
  }

  function extractGeminiUsage(json) {
    const u = json && json.usageMetadata;
    if (!u) return null;
    return {
      inputTokens: u.promptTokenCount || 0,
      outputTokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0)
    };
  }

  function extractGroundingSources(json) {
    const meta = json && json.candidates && json.candidates[0] && json.candidates[0].groundingMetadata;
    const chunks = meta && Array.isArray(meta.groundingChunks) ? meta.groundingChunks : [];
    const seen = new Set();
    const sources = [];
    for (const ch of chunks) {
      const web = ch && ch.web;
      if (!web || !web.uri || seen.has(web.uri)) continue;
      seen.add(web.uri);
      let label = web.title || '';
      if (!label) {
        try { label = new URL(web.uri).hostname.replace(/^www\./, ''); } catch { label = web.uri; }
      }
      sources.push({ title: label, uri: web.uri });
      if (sources.length >= 5) break;
    }
    return sources;
  }

  async function transcribeAudio(blob, mimeType, cfg) {
    if (!cfg.apiKey) throw new Error('설정에서 AI API 키를 먼저 입력해 주세요.');
    const glossary = '체중, 체지방, 근육량, 단백질, 공복혈당, 식후혈당, 당화혈색소, HbA1c, ApoB, ApoA1, Lp(a), 중성지방, LDL, HDL, 간수치, AST, ALT, 감마GTP, 웨이트, 러닝, 유산소, 음주, 금주, 건강검진';

    if (cfg.provider === 'openai') {
      const formData = new FormData();
      formData.append('file', blob, `memo.${extensionForMime(mimeType)}`);
      formData.append('model', cfg.sttModel || 'gpt-transcribe');
      formData.append('language', 'ko');
      formData.append('prompt', `한국어 30대 건강·운동·식단·검진 음성 메모. 자주 나오는 단어: ${glossary}`);
      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        body: formData
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`OpenAI 받아쓰기 오류 (${res.status}): ${errText.slice(0, 180)}`);
      }
      const json = await res.json();
      return { text: (json.text || '').trim(), modelUsed: cfg.sttModel || 'gpt-transcribe' };
    }

    const base64Audio = await blobToBase64(blob);
    const cleanMime = normalizeMimeForApi(mimeType);
    const prompt = [
      '다음 한국어 건강·운동·식단·검진 음성 메모를 정확하고 자연스러운 한국어 문장으로 받아적어 주세요.',
      '규칙: 1) 숫자(체중, 혈당, 운동 시간, 음주량, 검진 수치 등)를 빠짐없이 정확히 적고 추측 금지. 2) 본문 텍스트만 출력(머리말 금지).',
      `3) 자주 나오는 단어: ${glossary}`
    ].join('\n');

    const { json, modelUsed } = await callGeminiWithFallback(cfg.apiKey, cfg.sttModel || 'gemini-3.8-flash', {
      contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: cleanMime, data: base64Audio } }] }],
      generationConfig: { temperature: 0.1 }
    });
    const text = extractGeminiText(json);
    if (!text) throw new Error('음성에서 인식된 내용이 없습니다.');
    return { text, modelUsed, usage: extractGeminiUsage(json) };
  }

  function buildTopicCatalog(sections) {
    const list = [];
    for (const sec of sections || []) {
      for (const topic of sec.topics || []) {
        list.push(`${sec.id}/${topic.id}: [${sec.shortLabel}] ${topic.title}`);
      }
    }
    return list;
  }

  function parseJsonSafely(rawText) {
    let cleaned = String(rawText || '').trim();
    if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    }
    try {
      return JSON.parse(cleaned);
    } catch {
      const start = cleaned.indexOf('{');
      const end = cleaned.lastIndexOf('}');
      if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
      throw new Error('AI 응답을 JSON으로 해석하지 못했습니다. 다시 시도해 주세요.');
    }
  }

  function daysAgoStr(days) {
    const d = new Date();
    d.setDate(d.getDate() - days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatMemberContext(crewData, memberId) {
    const members = Array.isArray(crewData.members) ? crewData.members : [];
    const member = members.find((m) => m.id === memberId) || members[0];
    if (!member) return '(멤버 정보 없음)';
    const mid = member.id;
    const cut30 = daysAgoStr(29);

    const wLogs = (crewData.weightLogs || []).filter((x) => x.memberId === mid);
    const wkLogs = (crewData.workoutLogs || []).filter((x) => x.memberId === mid);
    const drLogs = (crewData.drinkLogs || []).filter((x) => x.memberId === mid);
    const glLogs = (crewData.glucoseLogs || []).filter((x) => x.memberId === mid);
    const ckLogs = (crewData.checkupLogs || []).filter((x) => x.memberId === mid);
    const nLogs = (crewData.notes || []).filter((x) => x.memberId === mid);

    const lines = [
      `[대상 멤버] ${member.name}`,
      `- 키: ${member.heightCm ? member.heightCm + 'cm' : '미입력'} · 시작체중: ${member.startWeightKg ? member.startWeightKg + 'kg' : '미입력'} · 목표체중: ${member.targetWeightKg ? member.targetWeightKg + 'kg' : '미입력'}${member.targetStartDate ? ` (시작일: ${member.targetStartDate})` : ''}`,
      `- 목표/메모: ${member.goalNote || '없음'}`
    ];

    lines.push('\n[체중 기록 (최근 15건)]');
    if (wLogs.length === 0) lines.push('(없음)');
    else {
      for (const x of wLogs.slice(0, 15).slice().reverse()) {
        lines.push(`- ${x.date}: ${x.kg}kg${x.note ? ' · ' + x.note : ''}`);
      }
    }

    const wk30 = wkLogs.filter((x) => (x.date || '') >= cut30);
    lines.push(`\n[운동 기록 (최근 30일 ${wk30.length}회 · 최근 20건)]`);
    if (wkLogs.length === 0) lines.push('(없음)');
    else {
      for (const x of wkLogs.slice(0, 20).slice().reverse()) {
        lines.push(`- ${x.date}: ${x.type || '운동'}${x.minutes ? ` ${x.minutes}분` : ''}${x.note ? ' · ' + x.note : ''}`);
      }
    }

    const dr30 = drLogs.filter((x) => (x.date || '') >= cut30);
    lines.push(`\n[음주 기록 (최근 30일 ${dr30.length}회 · 최근 15건)]`);
    if (drLogs.length === 0) lines.push('(없음)');
    else {
      for (const x of drLogs.slice(0, 15).slice().reverse()) {
        lines.push(`- ${x.date}: ${x.label || '음주'}${x.note ? ' · ' + x.note : ''}`);
      }
    }

    lines.push('\n[혈당 기록 (최근 15건)]');
    if (glLogs.length === 0) lines.push('(없음)');
    else {
      for (const x of glLogs.slice(0, 15).slice().reverse()) {
        const t = x.timing === 'fasting' ? '공복' : x.timing === 'post2h' ? '식후2시간' : '기타';
        lines.push(`- ${x.date} (${t}): ${x.mgdl} mg/dL${x.note ? ' · ' + x.note : ''}`);
      }
    }

    lines.push('\n[연 1회 건강검진 추이]');
    if (ckLogs.length === 0) lines.push('(없음)');
    else {
      for (const c of ckLogs.slice(0, 5).slice().reverse()) {
        const pts = [];
        if (c.weight != null) pts.push(`체중 ${c.weight}kg`);
        if (c.glucose != null) pts.push(`공복혈당 ${c.glucose}`);
        if (c.hba1c != null) pts.push(`HbA1c ${c.hba1c}%`);
        if (c.apob != null) pts.push(`ApoB ${c.apob}`);
        if (c.apoa1 != null) pts.push(`ApoA1 ${c.apoa1}`);
        if (c.apob != null && c.apoa1 != null && Number(c.apoa1) > 0) {
          pts.push(`ApoB/ApoA1 ${(Number(c.apob) / Number(c.apoa1)).toFixed(2)}`);
        }
        if (c.ldl != null) pts.push(`LDL ${c.ldl}`);
        if (c.hdl != null) pts.push(`HDL ${c.hdl}`);
        if (c.tg != null) pts.push(`중성지방 ${c.tg}`);
        if (c.ast != null || c.alt != null) pts.push(`AST/ALT ${c.ast ?? '-'}/${c.alt ?? '-'}`);
        if (c.ggt != null) pts.push(`γ-GTP ${c.ggt}`);
        if (c.note) pts.push(c.note);
        lines.push(`- ${c.date}: ${pts.join(' · ')}`);
      }
    }

    lines.push('\n[자유 메모 (최근 30건)]');
    if (nLogs.length === 0) lines.push('(없음)');
    else {
      for (const n of nLogs.slice(0, 30).slice().reverse()) {
        lines.push(`- [${(n.createdAt || '').slice(0, 10)}] ${n.text}`);
      }
    }

    return lines.join('\n');
  }

  function formatAllCrewSummary(crewData) {
    const members = Array.isArray(crewData.members) ? crewData.members : [];
    const cut30 = daysAgoStr(29);
    return members.map((m) => {
      const w = (crewData.weightLogs || []).filter((x) => x.memberId === m.id)[0];
      const wk30 = (crewData.workoutLogs || []).filter((x) => x.memberId === m.id && (x.date || '') >= cut30).length;
      const dr30 = (crewData.drinkLogs || []).filter((x) => x.memberId === m.id && (x.date || '') >= cut30).length;
      const gl = (crewData.glucoseLogs || []).filter((x) => x.memberId === m.id)[0];
      return `- ${m.name}: 최근체중 ${w ? w.kg + 'kg' : '미기록'}${m.targetWeightKg ? `(목표 ${m.targetWeightKg}kg)` : ''} · 최근30일 운동 ${wk30}회 · 음주 ${dr30}회 · 최근혈당 ${gl ? gl.mgdl : '미기록'}`;
    }).join('\n');
  }

  async function synthesizeMemberGuide(crewData, memberId, allSections, cfg) {
    if (!cfg.apiKey) throw new Error('설정에서 AI API 키를 먼저 입력해 주세요.');
    const todayStr = new Date().toISOString().slice(0, 10);
    const context = formatMemberContext(crewData, memberId);
    const catalog = buildTopicCatalog(allSections).join('\n');

    const prompt = `당신은 대한비만학회, 대한당뇨병학회, WHO, ACSM, ISSN 근거를 바탕으로 20대 후반~30대 직장인의 체중·운동·혈당·음주·검진을 실용적이고 간결하게 코칭하는 AI입니다.

[오늘 날짜] ${todayStr}
${context}

[핸드북 주제 키 목록]
${catalog}

[작성 원칙]
1. 간결하고 구체적인 숫자·행동 위주로 작성하세요(장황한 서론·과한 칭찬·중복 금지).
2. 비주기적 기록 특성을 이해하고, 기록 빈도보다 실제 추세(체중·운동·음주·혈당·검진)에 집중하세요.
3. \`topicNotes\`와 \`relatedTopic\`에는 위 주제 키 목록에 정확히 존재하는 키만 사용하세요(없으면 null).

[출력 JSON 스키마 (순수 JSON만 출력)]
{
  "upcoming": [
    { "timing": "예: 이번 주 / 다음 검진", "title": "15자 내외 제목", "detail": "구체적 행동 1–2문장", "relatedTopic": "diet/fat-loss-diet 또는 null" }
  ],
  "actionPoints": [
    { "title": "15자 내외 제목", "detail": "기록을 반영한 식단·운동·음주·혈당 조정 1–2문장", "relatedTopic": "training/busy-training 또는 null" }
  ],
  "topicNotes": {
    "sectionId/topicId": "해당 가이드 상단에 보여줄 1문장 맞춤 메모"
  }
}`;

    if (cfg.provider === 'openai') {
      const model = cfg.agentModel || 'gpt-4.1-mini';
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: '당신은 30대 건강·운동·영양·대사 지표 전문의 간결한 코치입니다. 유효한 JSON만 반환합니다.' },
            { role: 'user', content: prompt }
          ]
        })
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`OpenAI 정리 오류 (${res.status}): ${errText.slice(0, 180)}`);
      }
      const json = await res.json();
      const parsed = parseJsonSafely(json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content);
      const usage = json.usage ? { inputTokens: json.usage.prompt_tokens || 0, outputTokens: json.usage.completion_tokens || 0 } : null;
      return { synthesis: normalizeSynthesis(parsed, model, usage), usage, modelUsed: model };
    }

    const { json, modelUsed } = await callGeminiWithFallback(cfg.apiKey, cfg.agentModel || 'gemini-3.8-flash', {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3, responseMimeType: 'application/json', maxOutputTokens: 8192 }
    });
    const parsed = parseJsonSafely(extractGeminiText(json));
    const usage = extractGeminiUsage(json);
    return { synthesis: normalizeSynthesis(parsed, modelUsed, usage), usage, modelUsed };
  }

  function normalizeSynthesis(parsed, modelUsed, usage) {
    return {
      generatedAt: new Date().toISOString(),
      modelUsed: modelUsed || '',
      usage: usage || null,
      upcoming: Array.isArray(parsed.upcoming) ? parsed.upcoming : [],
      actionPoints: Array.isArray(parsed.actionPoints) ? parsed.actionPoints : [],
      topicNotes: parsed.topicNotes && typeof parsed.topicNotes === 'object' ? parsed.topicNotes : {}
    };
  }

  async function askCrewQuestion(question, crewData, targetMemberId, cfg, opts = {}) {
    if (!cfg.apiKey) throw new Error('설정에서 AI API 키를 먼저 입력해 주세요.');
    const q = String(question || '').trim();
    if (!q) throw new Error('질문을 입력해 주세요.');

    const todayStr = new Date().toISOString().slice(0, 10);
    const context = targetMemberId === 'all'
      ? `[크루 전체 최근 30일 요약]\n${formatAllCrewSummary(crewData)}`
      : formatMemberContext(crewData, targetMemberId);

    const prompt = `당신은 대한비만학회, 대한당뇨병학회, WHO, ACSM, ISSN 근거를 최우선으로 참고해 20대 후반~30대의 체중·운동·식단·혈당·음주·검진 질문에 답하는 AI 코치입니다.

[오늘 날짜] ${todayStr}
${context}

[질문]
${q}

[답변 형식 — 간결하고 실전적으로]
1. **결론 먼저 (1–2문장)**: 핵심 판단을 바로 답하세요.
2. **근거 & 바로 적용할 액션 (짧은 불릿 3–4개)**: 기록된 체중·운동·음주·혈당·검진 수치를 반영해 구체적 숫자 중심으로 답하세요.
3. **병원 확인 기준 (해당 시 1문장)**: 검진·증상 경고 신호가 있을 때만 짧게 덧붙이세요.
- 인사말·긴 서론 금지. 전체 10–15줄 이내.`;

    if (cfg.provider === 'openai') {
      const model = cfg.agentModel || 'gpt-4.1-mini';
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          max_tokens: 1000,
          messages: [
            { role: 'system', content: '당신은 30대 건강·체중·혈당·운동 전문 간결한 한국어 코치입니다.' },
            { role: 'user', content: prompt }
          ]
        })
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`OpenAI 질문 오류 (${res.status}): ${errText.slice(0, 180)}`);
      }
      const json = await res.json();
      const text = (json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content || '').trim();
      const usage = json.usage ? { inputTokens: json.usage.prompt_tokens || 0, outputTokens: json.usage.completion_tokens || 0 } : null;
      return { text, sources: [], usedSearch: false, modelUsed: model, usage };
    }

    const useSearch = opts.useSearch !== false;
    const preferredOrder = Array.from(new Set(['gemini-4-hydrogen', cfg.agentModel, ...GEMINI_FALLBACK_MODELS].filter(Boolean)));

    async function callWithOrder(withSearchTool) {
      let lastErr = null;
      for (const model of preferredOrder) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
        const body = {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 8192 }
        };
        if (withSearchTool) body.tools = [{ google_search: {} }];
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey },
          body: JSON.stringify(body)
        });
        if (res.ok) return { json: await res.json(), modelUsed: model, usedSearch: withSearchTool };
        const errText = await res.text().catch(() => '');
        lastErr = new Error(`Gemini 질문 오류 (${res.status}, ${model}): ${errText.slice(0, 180)}`);
        lastErr.status = res.status;
        if (res.status !== 404) throw lastErr;
      }
      throw lastErr || new Error('사용 가능한 Gemini 모델을 찾지 못했습니다.');
    }

    let result;
    let searchFallbackNote = '';
    if (useSearch) {
      try {
        result = await callWithOrder(true);
      } catch (err) {
        if (err && (err.status === 429 || err.status === 400 || err.status === 403)) {
          result = await callWithOrder(false);
          searchFallbackNote = '현재 API 티어에서 웹 검색 미지원으로 기본 지식으로 답변했습니다.';
        } else {
          throw err;
        }
      }
    } else {
      result = await callWithOrder(false);
    }

    let text = extractGeminiText(result.json);
    if (!text && result.usedSearch) {
      result = await callWithOrder(false);
      text = extractGeminiText(result.json);
    }
    if (!text) {
      const cand = result.json && result.json.candidates && result.json.candidates[0];
      throw new Error(`답변을 생성하지 못했습니다 (${result.modelUsed}, ${(cand && cand.finishReason) || 'EMPTY'}). 다시 시도해 주세요.`);
    }

    return {
      text,
      sources: result.usedSearch ? extractGroundingSources(result.json) : [],
      usedSearch: result.usedSearch,
      searchFallbackNote,
      modelUsed: result.modelUsed,
      usage: extractGeminiUsage(result.json)
    };
  }

  window.CrewAI = {
    startRecording,
    transcribeAudio,
    synthesizeMemberGuide,
    askCrewQuestion
  };
})();
