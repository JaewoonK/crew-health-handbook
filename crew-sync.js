(function () {
  'use strict';

  const DEFAULT_REPO = '';
  const DATA_PATH = 'data/crew.enc.json';
  const PUBLIC_REPO_BLOCKLIST = ['crew-health-handbook', 'parent-care-handbook', 'parenting-handbook'];
  const CONFIG_KEY = 'crew_device_config_v1';
  const ENC_CACHE_KEY = 'crew_enc_cache_v1';

  function isBlockedPublicRepo(repo) {
    const lower = String(repo || '').trim().toLowerCase();
    return PUBLIC_REPO_BLOCKLIST.some((name) => lower === name || lower.endsWith('/' + name));
  }

  function loadDeviceConfig() {
    try {
      const raw = localStorage.getItem(CONFIG_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      const savedRepo = isBlockedPublicRepo(parsed.githubRepo) ? '' : (parsed.githubRepo || '');
      return {
        passphrase: parsed.passphrase || '',
        provider: parsed.provider || 'gemini',
        apiKey: parsed.apiKey || '',
        sttModel: parsed.sttModel || 'gemini-3.8-flash',
        agentModel: parsed.agentModel || 'gemini-3.8-flash',
        githubToken: parsed.githubToken || '',
        githubRepo: savedRepo,
        myMemberId: parsed.myMemberId || ''
      };
    } catch {
      return {
        passphrase: '',
        provider: 'gemini',
        apiKey: '',
        sttModel: 'gemini-3.8-flash',
        agentModel: 'gemini-3.8-flash',
        githubToken: '',
        githubRepo: DEFAULT_REPO,
        myMemberId: ''
      };
    }
  }

  function saveDeviceConfig(cfg) {
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
    } catch {
      // ignore
    }
  }

  function clearPassphrase() {
    const cfg = loadDeviceConfig();
    cfg.passphrase = '';
    saveDeviceConfig(cfg);
  }

  function loadLocalEncCache() {
    try {
      const raw = localStorage.getItem(ENC_CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveLocalEncCache(encPayload) {
    try {
      localStorage.setItem(ENC_CACHE_KEY, JSON.stringify(encPayload));
    } catch {
      // ignore
    }
  }

  function createEmptyCrewData(initialMembers) {
    const now = new Date().toISOString();
    const list = Array.isArray(initialMembers) && initialMembers.length > 0
      ? initialMembers
      : [
          { id: 'm_1', name: '멤버 1', heightCm: null, startWeightKg: null, targetWeightKg: null, targetStartDate: '', goalNote: '' },
          { id: 'm_2', name: '멤버 2', heightCm: null, startWeightKg: null, targetWeightKg: null, targetStartDate: '', goalNote: '' },
          { id: 'm_3', name: '멤버 3', heightCm: null, startWeightKg: null, targetWeightKg: null, targetStartDate: '', goalNote: '' }
        ];
    return {
      version: 1,
      updatedAt: now,
      members: list,
      membersUpdatedAt: now,
      weightLogs: [],
      deletedWeightIds: [],
      workoutLogs: [],
      deletedWorkoutIds: [],
      drinkLogs: [],
      deletedDrinkIds: [],
      glucoseLogs: [],
      deletedGlucoseIds: [],
      checkupLogs: [],
      deletedCheckupIds: [],
      notes: [],
      deletedNoteIds: [],
      qaLogs: [],
      deletedQaIds: [],
      synthesisByMember: {}
    };
  }

  function mergeTimestampedList(localList, remoteList, deletedSet, useDateSort) {
    const map = new Map();
    const all = [
      ...(Array.isArray(remoteList) ? remoteList : []),
      ...(Array.isArray(localList) ? localList : [])
    ];
    for (const item of all) {
      if (!item || !item.id || deletedSet.has(item.id)) continue;
      const existing = map.get(item.id);
      if (!existing) {
        map.set(item.id, item);
      } else {
        const exTs = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
        const inTs = new Date(item.updatedAt || item.createdAt || 0).getTime();
        if (inTs >= exTs) map.set(item.id, item);
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (useDateSort && (b.date || '') !== (a.date || '')) {
        return (b.date || '').localeCompare(a.date || '');
      }
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    });
  }

  function unionSet(a, b) {
    return new Set([
      ...(Array.isArray(a) ? a : []),
      ...(Array.isArray(b) ? b : [])
    ]);
  }

  function mergeCrewData(localData, remoteData) {
    if (!remoteData) return localData;
    if (!localData) return remoteData;

    const delWeight = unionSet(localData.deletedWeightIds, remoteData.deletedWeightIds);
    const delWorkout = unionSet(localData.deletedWorkoutIds, remoteData.deletedWorkoutIds);
    const delDrink = unionSet(localData.deletedDrinkIds, remoteData.deletedDrinkIds);
    const delGlucose = unionSet(localData.deletedGlucoseIds, remoteData.deletedGlucoseIds);
    const delCheckup = unionSet(localData.deletedCheckupIds, remoteData.deletedCheckupIds);
    const delNote = unionSet(localData.deletedNoteIds, remoteData.deletedNoteIds);
    const delQa = unionSet(localData.deletedQaIds, remoteData.deletedQaIds);

    const localMemTs = new Date(localData.membersUpdatedAt || localData.updatedAt || 0).getTime();
    const remoteMemTs = new Date(remoteData.membersUpdatedAt || remoteData.updatedAt || 0).getTime();
    const localMembersNewer = localMemTs >= remoteMemTs;

    const members = localMembersNewer
      ? (Array.isArray(localData.members) && localData.members.length > 0 ? localData.members : (remoteData.members || []))
      : (Array.isArray(remoteData.members) && remoteData.members.length > 0 ? remoteData.members : (localData.members || []));

    const synMap = {};
    const localSyn = localData.synthesisByMember || {};
    const remoteSyn = remoteData.synthesisByMember || {};
    const allKeys = new Set([...Object.keys(localSyn), ...Object.keys(remoteSyn)]);
    for (const k of allKeys) {
      const ls = localSyn[k];
      const rs = remoteSyn[k];
      if (!ls) {
        synMap[k] = rs;
      } else if (!rs) {
        synMap[k] = ls;
      } else {
        const lTs = new Date(ls.generatedAt || 0).getTime();
        const rTs = new Date(rs.generatedAt || 0).getTime();
        synMap[k] = lTs >= rTs ? ls : rs;
      }
    }

    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      members,
      membersUpdatedAt: localMembersNewer
        ? (localData.membersUpdatedAt || remoteData.membersUpdatedAt || new Date().toISOString())
        : (remoteData.membersUpdatedAt || localData.membersUpdatedAt || new Date().toISOString()),
      weightLogs: mergeTimestampedList(localData.weightLogs, remoteData.weightLogs, delWeight, true),
      deletedWeightIds: Array.from(delWeight),
      workoutLogs: mergeTimestampedList(localData.workoutLogs, remoteData.workoutLogs, delWorkout, true),
      deletedWorkoutIds: Array.from(delWorkout),
      drinkLogs: mergeTimestampedList(localData.drinkLogs, remoteData.drinkLogs, delDrink, true),
      deletedDrinkIds: Array.from(delDrink),
      glucoseLogs: mergeTimestampedList(localData.glucoseLogs, remoteData.glucoseLogs, delGlucose, true),
      deletedGlucoseIds: Array.from(delGlucose),
      checkupLogs: mergeTimestampedList(localData.checkupLogs, remoteData.checkupLogs, delCheckup, true),
      deletedCheckupIds: Array.from(delCheckup),
      notes: mergeTimestampedList(localData.notes, remoteData.notes, delNote, false),
      deletedNoteIds: Array.from(delNote),
      qaLogs: mergeTimestampedList(localData.qaLogs, remoteData.qaLogs, delQa, false),
      deletedQaIds: Array.from(delQa),
      synthesisByMember: synMap
    };
  }

  function decodeGithubBase64(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const bytes = window.CrewCrypto.fromBase64(clean);
    return new TextDecoder().decode(bytes);
  }

  function encodeGithubBase64(str) {
    const bytes = new TextEncoder().encode(str);
    return window.CrewCrypto.toBase64(bytes);
  }

  async function fetchRemoteEncrypted(cfg) {
    const repo = (cfg && cfg.githubRepo) || DEFAULT_REPO;
    const token = cfg && cfg.githubToken;

    if (token && repo && !isBlockedPublicRepo(repo)) {
      const url = `https://api.github.com/repos/${repo}/contents/${DATA_PATH}`;
      try {
        const res = await fetch(url, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json'
          },
          cache: 'no-store'
        });

        if (res.ok) {
          const json = await res.json();
          const decoded = decodeGithubBase64(json.content);
          const payload = JSON.parse(decoded);
          saveLocalEncCache(payload);
          return { exists: true, payload, sha: json.sha, source: 'github-api' };
        }

        const cachedOnErr = loadLocalEncCache();
        if (cachedOnErr) {
          return {
            exists: true,
            payload: cachedOnErr,
            sha: null,
            source: 'local-cache',
            remoteWarning: `원격 저장소(${repo}) 접근 실패 (${res.status}) — 로컬 캐시로 열었습니다.`
          };
        }

        if (res.status === 404) {
          return { exists: false, payload: null, sha: null, source: 'github-api', remoteStatus: 404 };
        }
        const errText = await res.text().catch(() => '');
        throw new Error(`GitHub 불러오기 실패 (${res.status}): ${errText.slice(0, 120)}`);
      } catch (err) {
        const cachedOnCatch = loadLocalEncCache();
        if (cachedOnCatch) {
          return { exists: true, payload: cachedOnCatch, sha: null, source: 'local-cache', remoteWarning: err.message };
        }
        throw err;
      }
    }

    const cached = loadLocalEncCache();
    if (cached) {
      return { exists: true, payload: cached, sha: null, source: 'local-cache' };
    }
    return { exists: false, payload: null, sha: null, source: 'none' };
  }

  async function pushEncryptedToGithub(data, passphrase, cfg, attempt = 0) {
    const repo = (cfg && cfg.githubRepo) || DEFAULT_REPO;
    const token = cfg && cfg.githubToken;

    if (repo && isBlockedPublicRepo(repo)) {
      throw new Error('보안 보호: 퍼블릭 저장소에는 개인 기록을 저장할 수 없습니다. 별도 비공개 저장소를 입력해 주세요.');
    }

    let finalData = { ...data, updatedAt: new Date().toISOString() };
    let encPayload = await window.CrewCrypto.encryptJson(finalData, passphrase);
    saveLocalEncCache(encPayload);

    if (!token || !repo) {
      return { synced: false, data: finalData, reason: 'no-token-or-repo' };
    }

    const url = `https://api.github.com/repos/${repo}/contents/${DATA_PATH}`;
    const getRes = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json'
      },
      cache: 'no-store'
    });

    let sha = undefined;
    if (getRes.ok) {
      const remoteMeta = await getRes.json();
      sha = remoteMeta.sha;
      try {
        const remoteEnc = JSON.parse(decodeGithubBase64(remoteMeta.content));
        const remoteDec = await window.CrewCrypto.decryptJson(remoteEnc, passphrase);
        finalData = mergeCrewData(finalData, remoteDec);
        encPayload = await window.CrewCrypto.encryptJson(finalData, passphrase);
        saveLocalEncCache(encPayload);
      } catch {
        // overwrite if passphrase changed intentionally
      }
    } else if (getRes.status !== 404) {
      const errText = await getRes.text().catch(() => '');
      throw new Error(`GitHub 상태 확인 실패 (${getRes.status}): ${errText.slice(0, 120)}`);
    }

    const contentStr = JSON.stringify(encPayload, null, 2) + '\n';
    const putBody = {
      message: `Update encrypted crew data (${new Date().toISOString().slice(0, 16)})`,
      content: encodeGithubBase64(contentStr)
    };
    if (sha) putBody.sha = sha;

    const putRes = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(putBody)
    });

    if (putRes.status === 409 && attempt < 2) {
      return pushEncryptedToGithub(finalData, passphrase, cfg, attempt + 1);
    }

    if (!putRes.ok) {
      const errText = await putRes.text().catch(() => '');
      throw new Error(`GitHub 저장 실패 (${putRes.status}): ${errText.slice(0, 140)}`);
    }

    return { synced: true, data: finalData };
  }

  function downloadBackupJson(data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `crew-health-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  window.CrewSync = {
    DEFAULT_REPO,
    DATA_PATH,
    loadDeviceConfig,
    saveDeviceConfig,
    clearPassphrase,
    loadLocalEncCache,
    saveLocalEncCache,
    createEmptyCrewData,
    mergeCrewData,
    fetchRemoteEncrypted,
    pushEncryptedToGithub,
    downloadBackupJson
  };
})();
