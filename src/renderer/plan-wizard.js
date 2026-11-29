/*
 * "Lập kế hoạch từ tài liệu": materials -> study units -> day-by-day goals.
 * Works for anyone: pick files and press one button. The offline outline is
 * always available; the AI path is offered when the user has added an API key.
 */
(function () {
  'use strict';

  const S = window.Scheduler;
  const P = window.Planner;
  const O = window.Outline;
  const app = window.StudyFlowApp;
  const bridge = window.studyflow || null;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = { subjectId: '', exam: '', start: '', files: [], unitsText: '', preview: null, busy: '', ai: { hasKey: false } };

  function todayKey() { return S.dateKey(new Date()); }
  function subjects() { return app.settings().subjects; }
  function examFor(subjectId) {
    const s = app.settings();
    const sub = s.subjects.find(x => x.id === subjectId);
    if (sub && sub.exam) return sub.exam;
    const named = (s.exams || []).find(e => sub && e.name && e.name.toLowerCase().includes(sub.name.toLowerCase()));
    return named ? named.date : '';
  }

  function render() {
    const subs = subjects();
    if (!state.subjectId && subs.length) state.subjectId = (subs.find(x => !x.continuous) || subs[0]).id;
    const ready = O.fromText(state.unitsText).length > 0;
    const p = state.preview;
    $('plan-body').innerHTML =
      '<section><h3>1 · Môn và ngày thi</h3>' +
      '<div class="two"><label class="field"><span>Môn học</span><select id="pw-subject">' +
      subs.map(s => '<option value="' + esc(s.id) + '"' + (s.id === state.subjectId ? ' selected' : '') + '>' + esc(s.name) + '</option>').join('') +
      '</select></label>' +
      '<label class="field"><span>Ngày thi (để trống nếu chỉ muốn học đều)</span><input type="date" id="pw-exam" value="' + esc(state.exam) + '"></label></div>' +
      '<label class="field"><span>Bắt đầu từ</span><input type="date" id="pw-start" value="' + esc(state.start) + '"></label>' +
      '<p class="muted small">Môn chưa có trong lịch? Thêm ở Cài đặt → Môn học (đặt số phút/ngày) rồi quay lại đây.</p></section>' +

      '<section><h3>2 · Tài liệu</h3>' +
      (bridge
        ? '<div class="foot-group"><button type="button" class="btn ghost small" data-pw="pick">Chọn file (PDF, DOCX, PPTX)</button></div>' +
          (state.files.length ? '<p class="small">' + state.files.map(f => esc(f.name)).join('<br>') + '</p>' : '<p class="muted small">Chưa chọn file. Có thể bỏ qua và tự gõ danh sách bài ở bước 3.</p>') +
          '<div class="foot-group">' +
          '<button type="button" class="btn small" data-pw="outline"' + (state.files.length && !state.busy ? '' : ' disabled') + '>Tự tách mục lục</button>' +
          '<button type="button" class="btn small" data-pw="ai-units"' + (state.files.length && state.ai.hasKey && !state.busy ? '' : ' disabled') + '>Phân tích bằng AI</button>' +
          '</div>' +
          (state.ai.hasKey ? '' : '<p class="muted small">Muốn AI đọc tài liệu và chia bài thông minh hơn: thêm API key ở Cài đặt → AI.</p>')
        : '<p class="muted small">Chọn file chỉ có trong app desktop.</p>') +
      (state.busy ? '<p class="small"><strong>' + esc(state.busy) + '</strong></p>' : '') +
      '</section>' +

      '<section><h3>3 · Danh sách bài (theo thứ tự học)</h3>' +
      '<p class="muted small">Mỗi dòng một bài: <code>tên bài | độ dài</code>. Độ dài là số trang/slide hoặc mức độ khó; bài dài sẽ được chia nhiều buổi.</p>' +
      '<textarea id="pw-units" rows="8" class="units-box" placeholder="Ch1 · Hàm số | 36&#10;Ch2 · Giới hạn | 55">' + esc(state.unitsText) + '</textarea>' +
      '<div class="foot-group"><button type="button" class="btn" data-pw="preview"' + (ready ? '' : ' disabled') + '>Xem trước kế hoạch</button></div></section>' +

      (p ? '<section><h3>4 · Kế hoạch</h3>' +
        (p.warnings.length ? '<p class="banner small">' + p.warnings.map(esc).join('<br>') + '</p>' : '') +
        '<p class="muted small">' + Object.keys(p.goals).length + ' buổi · học mới ' + p.phases.learn + ' · ôn lần 2 ' + p.phases.review +
        ' · đề thử ' + p.phases.mock + (p.phases.eve ? ' · ôn nhẹ trước thi 1' : '') + '</p>' +
        '<ol class="plan-preview">' + Object.keys(p.goals).sort().map(d =>
          '<li><time>' + esc(d.slice(8) + '/' + d.slice(5, 7)) + '</time><span>' + esc(p.goals[d]) + '</span></li>').join('') + '</ol>' +
        '<div class="foot-group"><button type="button" class="btn" data-pw="apply"' + (Object.keys(p.goals).length ? '' : ' disabled') + '>Áp dụng vào lịch</button>' +
        (bridge ? '<button type="button" class="btn ghost" data-pw="ai-pack"' + (state.files.length && state.ai.hasKey && !state.busy ? '' : ' disabled') +
          ' title="AI đọc tài liệu và tạo thẻ ghi nhớ + bài tập">Tạo gói ôn tập bằng AI</button>' : '') +
        '</div></section>' : '');
  }

  function readInputs() {
    const sel = $('pw-subject');
    if (!sel) return;
    if (sel.value !== state.subjectId) { state.subjectId = sel.value; state.exam = examFor(sel.value); state.preview = null; }
    else state.exam = $('pw-exam').value;
    state.start = $('pw-start').value || todayKey();
    state.unitsText = $('pw-units').value;
  }

  function preview() {
    readInputs();
    const sub = subjects().find(s => s.id === state.subjectId);
    // Without an exam, plan the next 4 weeks.
    const end = state.exam || S.dateKey(S.addDays(S.parseDate(state.start), 28));
    const dates = app.sessionDates(state.subjectId, state.start, end);
    state.preview = P.plan({ units: O.fromText(state.unitsText), dates, examDate: state.exam });
    if (!dates.length && sub) state.preview.warnings.push(sub.name + ' chưa có buổi học nào trong lịch ở khoảng này (kiểm tra số phút/ngày của môn).');
    render();
  }

  async function run(label, job) {
    state.busy = label;
    render();
    try { await job(); } finally { state.busy = ''; render(); }
  }

  document.addEventListener('click', async e => {
    const btn = e.target.closest('[data-pw]');
    if (btn && $('plan-dialog').contains(btn)) {
      readInputs();
      const act = btn.dataset.pw;
      if (act === 'pick') {
        const files = await bridge.pickMaterials();
        if (files.length) { state.files = files; state.preview = null; }
        render();
      } else if (act === 'outline') {
        await run('Đang đọc tài liệu…', async () => {
          const r = await bridge.outlineMaterials(state.files.map(f => f.path));
          state.unitsText = O.toText(r.units);
          state.preview = null;
          if (r.errors.length) app.toast('Có file không đọc được', r.errors.join(' · '));
        });
      } else if (act === 'ai-units') {
        const sub = subjects().find(s => s.id === state.subjectId);
        await run('AI đang đọc tài liệu (có thể mất 1–2 phút)…', async () => {
          const r = await bridge.aiUnits(state.files.map(f => f.path), sub ? sub.name : '');
          if (!r.ok) { app.toast('AI chưa phân tích được', r.error); return; }
          state.unitsText = O.toText(r.value.units);
          state.preview = null;
          if (r.value.notes) app.toast('AI đã chia bài', r.value.notes);
        });
      } else if (act === 'preview') {
        preview();
      } else if (act === 'apply' && state.preview) {
        const end = state.exam || S.dateKey(S.addDays(S.parseDate(state.start), 28));
        app.applyGoals(state.subjectId, state.start, end, state.preview.goals);
        app.toast('Đã áp dụng kế hoạch', Object.keys(state.preview.goals).length + ' buổi đã có mục tiêu. Xem trong lịch từng ngày.');
        $('plan-dialog').close();
      } else if (act === 'ai-pack') {
        const sub = subjects().find(s => s.id === state.subjectId);
        await run('AI đang tạo thẻ ghi nhớ và bài tập (có thể mất vài phút)…', async () => {
          const r = await bridge.aiPack(state.files.map(f => f.path), state.subjectId, sub ? sub.name : '');
          if (!r.ok) { app.toast('Chưa tạo được gói ôn tập', r.error); return; }
          app.toast('Đã tạo gói ôn tập', r.value.cards + ' thẻ, ' + r.value.problems + ' bài tập. Bấm "Ôn tập" ở buổi học của môn này.');
          app.refreshPacks();
        });
      }
    }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'pw-subject') { readInputs(); render(); }
  });
  // Typing a unit list must unlock "Xem trước" right away, without a re-render that would steal focus.
  document.addEventListener('input', e => {
    if (e.target.id !== 'pw-units') return;
    const btn = document.querySelector('[data-pw="preview"]');
    if (btn) btn.disabled = O.fromText(e.target.value).length === 0;
  });

  $('btn-plan').addEventListener('click', async () => {
    state.start = state.start || (() => {
      const start = S.parseDate(app.settings().startDate);
      const today = S.midnight(new Date());
      return S.dateKey(start && today < start ? start : today);
    })();
    if (!state.exam && state.subjectId) state.exam = examFor(state.subjectId);
    if (bridge) state.ai = await bridge.aiStatus();
    render();
    if (!state.exam && state.subjectId) { state.exam = examFor(state.subjectId); render(); }
    $('plan-dialog').showModal();
  });
  $('plan-close').addEventListener('click', () => $('plan-dialog').close());
})();
