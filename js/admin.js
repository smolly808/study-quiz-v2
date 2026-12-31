// =============================================
//  Admin Dashboard Logic (Google Apps Script 版)
// =============================================

let allQuestions    = [];
let progressData    = {};   // { questionId: {correct, wrong, accuracy} }
let currentAdminUser = null;  // 現在ダッシュボードで表示中のユーザー

// ---- API ----
async function apiFetch(params) {
  const url = SCRIPT_URL + '?' + new URLSearchParams(params).toString();
  const res  = await fetch(url);
  return res.json();
}

// ---- Login ----
function login() {
  const pw = document.getElementById('pw-input').value;
  if (pw === ADMIN_PASSWORD) {
    document.getElementById('login-section').style.display = 'none';
    document.getElementById('admin-section').style.display = 'block';
    initAdmin();
  } else {
    document.getElementById('login-error').textContent = 'パスワードが違います';
  }
}

function logout() {
  document.getElementById('admin-section').style.display = 'none';
  document.getElementById('login-section').style.display = 'flex';
  document.getElementById('pw-input').value = '';
}

// ---- Init ----
async function initAdmin() {
  // ユーザー選択ドロップダウンを生成
  currentAdminUser = USERS[0];
  const sel = document.getElementById('dashboard-user-select');
  sel.innerHTML = USERS.map(u =>
    `<option value="${u.key}">${u.icon} ${u.name}</option>`
  ).join('');

  try {
    await Promise.all([loadQuestions(), loadProgress()]);
    renderDashboard();
    renderQuestionInfo();
  } catch(e) {
    // dashboard-tab ごと書き換えると成績の表示欄が消えるため、一覧の中にだけ表示する
    document.getElementById('subject-tbody').innerHTML =
      '<tr><td colspan="3" class="empty-msg" style="color:var(--wrong)">読み込みに失敗しました</td></tr>';
    const msg = document.createElement('p');
    msg.className   = 'empty-msg';
    msg.textContent = e.message;
    document.getElementById('weak-list').replaceChildren(msg);
  }
}

// ---- ユーザー切替 ----
async function switchDashboardUser() {
  const key = document.getElementById('dashboard-user-select').value;
  currentAdminUser = USERS.find(u => u.key === key) || USERS[0];
  await loadProgress();
  renderDashboard();
}

// ---- 穴埋め：進捗は空欄ごとに「長文のID_番号」で記録されるので、空欄1つ＝1問に分ける ----
// 「1940年、日本は【A:ドイツ】・【A:イタリア】と…【ハワイ、真珠湾】」のような文を分解する
//   【 】=空欄、「A:」「B:」=順番が逆でもよい組、「、」=別の正解の区切り
function parseCloze(text) {
  const parts = [], blanks = [];
  let last = 0;
  for (const m of text.matchAll(/【([^【】]*)】/g)) {
    const g       = m[1].match(/^\s*([ABab\uFF21\uFF22\uFF41\uFF42])\s*[:：]/);
    const answers = (g ? m[1].slice(g[0].length) : m[1]).split(/[、､]/).map(a => a.trim()).filter(Boolean);
    if (answers.length === 0) continue; // 中身のない【 】はただの文字として扱う
    parts.push(text.slice(last, m.index), blanks.length);
    blanks.push({ answers, group: g ? g[1].normalize('NFKC').toUpperCase() : '' });
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return { parts, blanks };
}

function expandCloze(questions) {
  return questions.flatMap(q => {
    if (!['cloze', '穴埋め'].includes(String(q.type || '').trim().toLowerCase())) return [q];
    const { parts, blanks } = parseCloze(String(q.question || ''));
    const no    = i => i < 20 ? String.fromCharCode(0x2460 + i) : `(${i + 1})`;
    const plain = parts.map(p => typeof p === 'number' ? `（${no(p)}）` : p).join('');
    return blanks.map((b, i) => ({
      ...q, id: `${q.id}_${i + 1}`, question: `${no(i)}「${b.answers[0]}」 ${plain}`,
    }));
  });
}

// ---- Load ----
async function loadQuestions() {
  const json = await apiFetch({});
  allQuestions = expandCloze((json.data || []).map(q => ({
    ...q,
    id: Number(q.id) || 0
  })));
}

async function loadProgress() {
  const json = await apiFetch({ action: 'progress', user: currentAdminUser.key });
  progressData = {};
  (json.data || []).forEach(p => {
    progressData[String(p.questionId)] = {
      correct:  Number(p.correct)  || 0,
      wrong:    Number(p.wrong)    || 0,
      accuracy: Number(p.accuracy) || 0
    };
  });
}

// ---- Tabs ----
function showTab(name) {
  ['dashboard','questions','shop','settings'].forEach(t => {
    const content = document.getElementById(t + '-tab');
    const btn     = document.getElementById('tab-' + t);
    if (content) content.style.display = t === name ? 'block' : 'none';
    if (btn)     btn.classList.toggle('active', t === name);
  });
  if (name === 'shop')     renderShopRequests();
  if (name === 'settings') { renderSettings(); loadSectionStops(); }
}

// ---- Dashboard ----
function renderDashboard() {
  const entries       = Object.values(progressData);
  const totalAnswered = entries.reduce((s, p) => s + p.correct + p.wrong, 0);
  const totalCorrect  = entries.reduce((s, p) => s + p.correct, 0);
  const overallAcc    = totalAnswered > 0
    ? Math.round((totalCorrect / totalAnswered) * 100) : 0;
  const uniqueQs      = entries.filter(p => (p.correct + p.wrong) > 0).length;

  document.getElementById('stat-total-answered').textContent = totalAnswered.toLocaleString();
  document.getElementById('stat-unique-qs').textContent      = uniqueQs.toLocaleString();
  document.getElementById('stat-accuracy').textContent       = overallAcc + '%';
  document.getElementById('stat-q-count').textContent        = allQuestions.length.toLocaleString();

  // ユーザー名表示を更新
  document.getElementById('dashboard-user-name').textContent =
    currentAdminUser.icon + ' ' + currentAdminUser.name + ' の成績';

  renderSubjectTable();
  renderWeakList();
}

function renderSubjectTable() {
  const subjectMap = {};
  allQuestions.forEach(q => {
    const s = q.subject || '(未分類)';
    if (!subjectMap[s]) subjectMap[s] = { correct: 0, wrong: 0 };
    const p = progressData[String(q.id)];
    if (p) {
      subjectMap[s].correct += p.correct;
      subjectMap[s].wrong   += p.wrong;
    }
  });

  const rows = Object.entries(subjectMap)
    .map(([subj, d]) => {
      const total = d.correct + d.wrong;
      const acc   = total > 0 ? Math.round((d.correct / total) * 100) : null;
      return { subj, total, acc };
    })
    .filter(r => r.total > 0)
    .sort((a, b) => (a.acc ?? 101) - (b.acc ?? 101));

  const tbody = document.getElementById('subject-tbody');
  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="3" class="empty-msg">まだ回答データがありません</td></tr>';
    return;
  }

  tbody.innerHTML = rows.map(r => `
    <tr>
      <td>${r.subj}</td>
      <td>${r.total}</td>
      <td>
        <div class="acc-bar-wrap">
          <div class="acc-bar" style="width:${r.acc}px;background:${accColor(r.acc)}"></div>
          <span class="acc-val">${r.acc}%</span>
        </div>
      </td>
    </tr>`).join('');
}

function renderWeakList() {
  const items = allQuestions
    .map(q => {
      const p = progressData[String(q.id)];
      if (!p || (p.correct + p.wrong) < 3) return null;
      return { q, acc: Math.round(p.accuracy * 100), total: p.correct + p.wrong };
    })
    .filter(Boolean)
    .sort((a, b) => a.acc - b.acc)
    .slice(0, 10);

  const wrap = document.getElementById('weak-list');
  if (items.length === 0) {
    wrap.innerHTML = '<p class="empty-msg">3回以上回答した問題がまだありません</p>';
    return;
  }

  wrap.innerHTML = items.map((item, i) => `
    <div class="weak-item">
      <div class="weak-rank">${i + 1}</div>
      <div class="weak-text">
        <div style="font-size:11px;color:var(--text-sub);margin-bottom:2px">
          ${item.q.subject || ''} ${item.q.unit_section || ''}
        </div>
        ${item.q.question || ''}
      </div>
      <div class="weak-acc">${item.acc}%<br>
        <span style="font-size:10px;font-weight:400;color:var(--text-sub)">${item.total}回</span>
      </div>
    </div>`).join('');
}

function accColor(acc) {
  if (acc >= 80) return 'var(--correct)';
  if (acc >= 50) return 'var(--warn)';
  return 'var(--wrong)';
}

// ---- Question info ----
function renderQuestionInfo() {
  document.getElementById('q-total-count').textContent = allQuestions.length;
}

// ---- Reset progress ----
async function clearProgress() {
  const name = currentAdminUser ? currentAdminUser.name : 'ユーザー';
  alert(`${name}の回答履歴をリセットするには、\nスプレッドシートの「progress」シートと「results」シートで\n該当ユーザーの行を削除してください。`);
}

// ---- Shop: 利用申請管理（Google Sheets 版）----
function formatShopDate(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
}

async function renderShopRequests() {
  const wrap = document.getElementById('shop-requests-list');
  if (!wrap) return;
  wrap.innerHTML = '<p class="empty-msg" style="padding:20px 0">読み込み中…</p>';

  try {
    const json = await apiFetch({ action: 'getPurchases', all: 'true' });
    const all  = (json.ok && Array.isArray(json.data)) ? json.data : [];

    const pending = all
      .filter(p => p.status === 'pending')
      .map(p => {
        const u = USERS.find(u => u.key === p.userKey);
        return { ...p, userName: u ? u.name : p.userKey };
      })
      .sort((a, b) => (a.requestedAt || '').localeCompare(b.requestedAt || ''));

    if (pending.length === 0) {
      wrap.innerHTML = '<p class="empty-msg">承認待ちの申請はありません</p>';
      return;
    }

    wrap.innerHTML = pending.map(p => `
      <div class="purchase-card" style="margin-bottom:12px">
        <div class="purchase-info">
          <div style="font-size:12px;color:var(--text-sub);margin-bottom:3px">${p.userName}</div>
          <div class="purchase-name">${p.itemName}</div>
          <div class="purchase-date">申請日: ${formatShopDate(p.requestedAt)}</div>
          <div class="purchase-date">購入日: ${formatShopDate(p.purchasedAt)}</div>
        </div>
        <button class="btn-approve" onclick="approveRequest('${p.id}', this)">承認</button>
      </div>
    `).join('');
  } catch(e) {
    wrap.innerHTML = '<p class="empty-msg" style="color:var(--wrong)">読み込みに失敗しました</p>';
  }
}

function nowJST() {
  const d   = new Date();
  const jst = new Date(d.getTime() + 9 * 3600 * 1000);
  return jst.toISOString().replace('Z', '+09:00');
}

async function approveRequest(purchaseId, btn) {
  if (btn) { btn.disabled = true; btn.textContent = '処理中…'; }
  try {
    await apiFetch({
      action: 'updatePurchase',
      id:     purchaseId,
      status: 'used',
      date:   nowJST(),
    });
    renderShopRequests();
  } catch(e) {
    if (btn) { btn.disabled = false; btn.textContent = '承認'; }
    alert('エラーが発生しました。もう一度お試しください。');
  }
}

// ---- Settings ----
function renderSettings() {
  const val = localStorage.getItem('quiz_setting_trialRestriction') || 'none';
  document.getElementById('setting-restriction').value = val;
  updateSettingDesc(val);
  document.getElementById('settings-saved').style.display = 'none';
  document.getElementById('setting-restriction').addEventListener('change', function() {
    updateSettingDesc(this.value);
  });
}

function updateSettingDesc(val) {
  const desc = document.getElementById('setting-desc');
  if (val === 'limit') {
    desc.textContent = '選択肢１：全問4回正解済み＆前回と同じ教科の場合は、別の教科をトライしないと同教科のおすすめトライアルが開始できなくなります。';
  } else {
    desc.textContent = '選択肢２：制限なし。いつでも自由におすすめトライアルを開始できます。';
  }
}

function saveSettings() {
  const val = document.getElementById('setting-restriction').value;
  localStorage.setItem('quiz_setting_trialRestriction', val);
  document.getElementById('settings-saved').style.display = 'block';
  setTimeout(() => {
    document.getElementById('settings-saved').style.display = 'none';
  }, 2000);
}

// ---- おすすめトライアルの出題停止（小単元ごと・全アカウント共通）----
let stoppedSections = new Set();

function sectionStopKey(q) {
  return JSON.stringify([q.subject, q.unit_big, q.unit_section].map(v => String(v || '')));
}

function showStopMessage(text) {
  const p = document.createElement('p');
  p.className   = 'empty-msg';
  p.textContent = text;
  document.getElementById('stop-list').replaceChildren(p);
}

async function loadSectionStops() {
  document.getElementById('stop-subject').style.display = 'none';
  showStopMessage('読み込み中…');
  try {
    const [json] = await Promise.all([
      apiFetch({ action: 'getSectionStops', _t: Date.now() }),
      allQuestions.length ? null : loadQuestions(),
    ]);
    // 未デプロイの GAS は、知らない action に問題一覧を返す
    if (!Array.isArray(json.stops)) {
      showStopMessage(json.error
        ? '読み込みに失敗しました：' + json.error
        : 'この機能を使うには、新しい gas_code.txt を GAS にデプロイしてください。');
      return;
    }
    stoppedSections = new Set(json.stops.map(sectionStopKey));
    document.getElementById('stop-subject').style.display = '';
    renderSectionStops();
  } catch(e) {
    showStopMessage('読み込みに失敗しました。もう一度「設定」タブを開いてください。');
  }
}

function renderSectionStops() {
  // 小単元ごとに問題数を数える
  const sections = new Map();
  allQuestions.filter(q => q.subject).forEach(q => {
    const key = sectionStopKey(q);
    if (!sections.has(key)) {
      const [subject, unit_big, unit_section] = JSON.parse(key);
      sections.set(key, { key, subject, unit_big, unit_section, count: 0 });
    }
    sections.get(key).count++;
  });
  const all = [...sections.values()];

  // 教科の選択肢（停止中の数つき）
  const sel      = document.getElementById('stop-subject');
  const subjects = [...new Set(all.map(s => s.subject))].sort();
  const current  = subjects.includes(sel.value) ? sel.value : subjects[0];
  sel.replaceChildren(...subjects.map(s => {
    const n = all.filter(x => x.subject === s && stoppedSections.has(x.key)).length;
    return new Option(n ? `${s}（停止中 ${n}）` : s, s, false, s === current);
  }));

  if (all.length === 0) { showStopMessage('問題がありません'); return; }

  const list = document.getElementById('stop-list');
  list.replaceChildren();
  let lastUnit = null;
  all.filter(s => s.subject === current)
    .sort((a, b) =>
      a.unit_big.localeCompare(b.unit_big, 'ja', { numeric: true }) ||
      a.unit_section.localeCompare(b.unit_section, 'ja', { numeric: true }))
    .forEach(s => {
      if (s.unit_big !== lastUnit) {
        const h = document.createElement('p');
        h.className   = 'section-title';
        h.style.margin = '18px 0 4px';
        h.textContent = s.unit_big || '（大単元なし）';
        list.appendChild(h);
        lastUnit = s.unit_big;
      }
      list.appendChild(buildStopRow(s));
    });
}

function buildStopRow(s) {
  const stopped = stoppedSections.has(s.key);
  const row  = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border)';

  const name = document.createElement('div');
  name.style.cssText = 'flex:1;min-width:0;font-size:14px;overflow-wrap:anywhere' + (stopped ? ';color:var(--text-sub)' : '');
  name.textContent = `${s.unit_section || '（小単元なし）'}（${s.count}問）`;

  const state = document.createElement('span');
  state.style.cssText = 'font-size:12px;font-weight:700;white-space:nowrap;color:' + (stopped ? 'var(--wrong)' : 'var(--correct)');
  state.textContent = stopped ? '停止中' : '出題中';

  const btn = document.createElement('button');
  btn.style.cssText = 'flex-shrink:0;padding:8px 14px;border:1.5px solid var(--border);border-radius:8px;background:#fff;color:var(--text);font-size:13px;font-weight:700;font-family:inherit;cursor:pointer';
  btn.textContent = stopped ? '再開する' : '停止する';
  btn.addEventListener('click', () => toggleSectionStop(s, !stopped, btn));

  row.append(name, state, btn);
  return row;
}

async function toggleSectionStop(s, stop, btn) {
  btn.disabled    = true;
  btn.textContent = '保存中…';
  try {
    const json = await apiFetch({
      action:       'saveSectionStop',
      subject:      s.subject,
      unit_big:     s.unit_big,
      unit_section: s.unit_section,
      stopped:      stop ? '1' : '0',
      _t:           Date.now(),
    });
    if (!json.ok) throw new Error(json.error || '保存できませんでした');
    if (stop) stoppedSections.add(s.key); else stoppedSections.delete(s.key);
  } catch(e) {
    alert('保存に失敗しました。もう一度お試しください。\n' + e.message);
  }
  renderSectionStops();
}

// ---- Boot ----
window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('pw-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') login();
  });
  showTab('dashboard');
});
