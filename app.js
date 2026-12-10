/* 听说 · 交互
   一个词四步：认 → 指 → 跟读 → 看图说。
   听懂和说出分开记：听懂了不等于说得出，首页那两个数字的差就是产品要解决的问题。 */

(function () {
  // 手机上开不了控制台，出问题至少能从 window.__errors 看到原因
  window.__errors = [];
  window.addEventListener('error', e => {
    window.__errors.push((e.message || 'error') + ' @' + String(e.filename || '').split('/').pop() + ':' + (e.lineno || 0));
  });

  const $ = id => document.getElementById(id);
  const DATA = window.APP_DATA;
  const SCENES = DATA.scenes || [];
  const VOICES = DATA.voices || [];

  /* ---------- 存档 ---------- */
  const KEY = 'tingshuo.save.v1';
  const DEF = { voice: 'A', per: 4, heard: {}, said: {}, done: {} };
  let state = load();

  function load() {
    const s = Object.assign({}, DEF);
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) Object.assign(s, JSON.parse(raw));
    } catch (e) {}
    if (!VOICES.some(v => v.tag === s.voice)) s.voice = 'A';
    s.per = Math.min(8, Math.max(1, s.per || 4));
    // 链接上带 ?per=1 可以临时压低一轮的词数，演示和调试用
    try {
      const q = new URLSearchParams(location.search).get('per');
      if (q) s.per = Math.min(8, Math.max(1, +q || 4));
    } catch (e) {}
    if (!s.heard) s.heard = {};
    if (!s.said) s.said = {};
    if (!s.done) s.done = {};
    return s;
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} };
  const voiceId = () => (VOICES.find(v => v.tag === state.voice) || VOICES[0] || { id: 'Jenny' }).id;
  const audioPath = (w, kind) => `assets/audio/${voiceId()}/${kind}/${w.en}.mp3`;

  /* ---------- 音频 ---------- */
  const player = new Audio();
  player.preload = 'auto';
  const mic = new Audio();
  let seqTimer = null;

  function stopAll() {
    clearTimeout(seqTimer);
    player.pause();
    mic.pause();
  }

  /** 播一条，结束回调 */
  function play(src, onEnd) {
    clearTimeout(seqTimer);
    player.onended = null;
    player.src = src;
    const p = player.play();
    if (p && p.catch) p.catch(() => {});
    if (onEnd) player.onended = onEnd;
    return player;
  }

  /** 按顺序播一串 {src, gap}。gap 是这条播完到下一条的间隔，
      跟读窗口、词与词的呼吸都靠它，不写进音频文件里，改节奏不用重录。 */
  function playList(items, onEnd) {
    clearTimeout(seqTimer);
    let i = 0;
    const step = () => {
      if (i >= items.length) { if (onEnd) onEnd(); return; }
      const it = items[i++];
      player.onended = null;
      player.src = it.src;
      const p = player.play();
      if (p && p.catch) p.catch(() => { seqTimer = setTimeout(step, 260); });
      player.onended = () => { seqTimer = setTimeout(step, it.gap || 0); };
    };
    step();
  }

  /* ---------- 麦克风 ---------- */
  const micOK = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  let rec = null, chunks = [], recUrl = null, stream = null;

  async function startRec() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      rec = new MediaRecorder(stream);
      chunks = [];
      rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        if (stream) stream.getTracks().forEach(t => t.stop());
        if (chunks.length) {
          if (recUrl) URL.revokeObjectURL(recUrl);
          recUrl = URL.createObjectURL(new Blob(chunks, { type: 'audio/mp4' }));
        }
      };
      rec.start();
      return true;
    } catch (e) {
      return false;
    }
  }
  function stopRec() { try { if (rec && rec.state === 'recording') rec.stop(); } catch (e) {} }

  /* ---------- 路由 ---------- */
  function show(id) {
    stopAll();
    document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id));
  }

  /* ---------- 首页 ---------- */
  function sceneStat(sc) {
    const total = sc.words.length;
    const heard = sc.words.filter(w => state.heard[w.en]).length;
    return { total, heard, done: heard >= total };
  }

  function renderHome() {
    const g = $('sceneGrid');
    g.innerHTML = SCENES.map(sc => {
      const st = sceneStat(sc);
      const pics = sc.words.slice(0, 3).map(w =>
        `<img src="assets/${w.img}" alt="" loading="lazy">`).join('');
      const pct = st.total ? Math.round(st.heard / st.total * 100) : 0;
      return `<button class="scene ${st.done ? 'done' : ''}" data-id="${sc.id}">
        <span class="scene-crown">✓</span>
        <div class="scene-pics">${pics}</div>
        <div class="scene-meta">
          <div class="scene-zh">${sc.zh}</div>
          <div class="scene-pg">${st.heard} / ${st.total}</div>
          <div class="scene-bar"><i style="width:${pct}%"></i></div>
        </div>
      </button>`;
    }).join('');

    g.querySelectorAll('.scene').forEach(b => {
      b.onclick = () => {
        const sc = SCENES.find(s => s.id === b.dataset.id);
        if (sc) startScene(sc);
      };
    });

    const h = Object.keys(state.heard).length;
    const s = Object.keys(state.said).length;
    $('statHeard').textContent = h;
    $('statSaid').textContent = s;
    $('footCount').textContent = `词库 ${SCENES.reduce((a, c) => a + c.words.length, 0)} 个词 · ${SCENES.length} 个场景`;
    $('homeHint').textContent = '选一个场景，一天四个词';

    renderReview();
  }

  /* ---------- 复习 ----------
     从所有听懂过的词里抽，不分场景。第一版只做随机抽，
     等有了"哪天学的"记录再上 1/3/7/15/30 天。 */
  function allLearned() {
    const out = [];
    SCENES.forEach(sc => sc.words.forEach(w => {
      if (state.heard[w.en]) out.push(w);
    }));
    return out;
  }

  function renderReview() {
    const bar = $('reviewBar');
    const pool = allLearned();
    if (pool.length < 3) { bar.innerHTML = ''; return; }
    bar.innerHTML = `<button class="review" id="btnReview">
      <span class="rv-ico">↺</span>
      <span class="rv-txt">复习听过的</span>
      <b>${pool.length}</b>
    </button>`;
    $('btnReview').onclick = () => {
      const words = pool.slice().sort(() => Math.random() - 0.5).slice(0, Math.min(state.per, pool.length));
      S = { scene: { id: '_review', zh: '复习', words }, words, i: 0, step: 1, wrong: 0 };
      show('s-learn');
      renderStep(true);
    };
  }

  /* ---------- 一次学习的会话 ---------- */
  let S = null;   // { scene, words, i, step, wrong }

  function startScene(sc) {
    // 优先取没听懂过的；都听懂了就复习说得出最少的
    let pool = sc.words.filter(w => !state.heard[w.en]);
    if (!pool.length) pool = sc.words.slice();
    // 打散，别每天固定从 cat 开始
    pool = pool.slice().sort(() => Math.random() - 0.5);
    const words = pool.slice(0, Math.min(state.per, pool.length));
    if (!words.length) return;
    S = { scene: sc, words, i: 0, step: 1, wrong: 0 };
    show('s-learn');
    renderStep(true);
  }

  const cur = () => S.words[S.i];

  function renderStep(first) {
    const w = cur();
    const total = S.words.length * 4;
    const done = S.i * 4 + (S.step - 1);
    $('flowFill').style.width = `${Math.round(done / total * 100)}%`;

    $('stepDots').innerHTML = [1, 2, 3, 4].map(n =>
      `<span class="${n < S.step ? 'pass' : n === S.step ? 'on' : ''}"></span>`).join('');

    const body = $('flowBody');
    body.scrollTop = 0;

    if (S.step === 1) return stepLearn(w, first);
    if (S.step === 2) return stepPick(w);
    if (S.step === 3) return stepFollow(w);
    return stepSay(w);
  }

  function foot(html) { $('flowFoot').innerHTML = html; }

  /* ---- 第 1 步：认 ---- */
  function stepLearn(w, first) {
    $('flowBody').innerHTML = `
      <div class="learn-card">
        <div class="step-tag">第 1 步 · 认一认</div>
        <div class="learn-pic"><div class="pic" style="background-image:url('assets/${w.img}')"></div></div>
        <div class="learn-en">${w.en}</div>
        <div class="learn-zh">${w.zh}</div>
        <div class="learn-sent">${w.sent}</div>
      </div>`;
    foot(`
      <button class="speaker" id="spk" aria-label="再听一遍">
        <svg viewBox="0 0 24 24"><use href="#i-sound"/></svg>
      </button>
      <button class="btn-main" id="next" disabled>听清了</button>`);

    const btn = $('next');
    // 词读两遍：第一遍认声音，第二遍才抓得住音节从哪开口。中间 0.7 秒给呼吸。
    const SEQ = [
      { src: audioPath(w, 'word'), gap: 700 },
      { src: audioPath(w, 'word'), gap: 1100 },
      { src: audioPath(w, 'sent'), gap: 0 },
    ];
    const unlock = () => { btn.disabled = false; };
    const speak = () => {
      btn.disabled = true;
      playList(SEQ, unlock);
    };
    // 第一次进门是用户手势触发的，必须同步播，否则 iOS 会拦
    if (first) speak(); else setTimeout(speak, 150);
    setTimeout(unlock, 8000);   // 音频挂了也别把她卡在这一屏
    $('spk').onclick = speak;
    $('next').onclick = () => { S.step = 2; renderStep(); };
  }

  /* ---- 第 2 步：听音指图 ----
     关键：进入这一屏时选项是盖着的，先只听声音，播完两遍才把图放出来。
     不这么做，她靠"刚才那张大图"直接点，测的是图像记忆，不是听力。 */
  function stepPick(w) {
    const others = S.scene.words.filter(x => x.en !== w.en);
    const picks = others.slice().sort(() => Math.random() - 0.5).slice(0, 3);
    const opts = [w, ...picks].sort(() => Math.random() - 0.5);

    $('flowBody').innerHTML = `
      <div class="pick-ask">
        <div class="step-tag">第 2 步 · 听音指图</div>
        <div class="big" id="askTip">先听，图还没出来</div>
      </div>
      <div class="pick-grid dim" id="pickGrid">
        ${opts.map(o => `<button class="pick-opt" data-en="${o.en}">
          <div class="pic" style="background-image:url('assets/${o.img}')"></div>
          <span class="mark"><svg viewBox="0 0 24 24"><use href="#i-check"/></svg></span>
        </button>`).join('')}
      </div>`;
    foot(`
      <button class="speaker" id="spk" aria-label="再听一遍">
        <svg viewBox="0 0 24 24"><use href="#i-sound"/></svg>
      </button>
      <button class="btn-main" id="next" disabled>下一题</button>`);

    const grid = $('pickGrid');
    let revealed = false;
    const reveal = () => {
      grid.classList.remove('dim');
      const tip = $('askTip');
      if (tip) tip.textContent = '听一听，是哪一张？';
      revealed = true;
    };
    const listen = () => {
      if (!revealed) { grid.classList.add('dim'); $('askTip').textContent = '先听，图还没出来'; }
      playList([
        { src: audioPath(w, 'word'), gap: 650 },
        { src: audioPath(w, 'word'), gap: 0 },
      ], reveal);
    };
    setTimeout(listen, 380);
    $('spk').onclick = listen;

    let solved = false;
    grid.querySelectorAll('.pick-opt').forEach(b => {
      b.onclick = () => {
        if (solved || !revealed) return;
        if (b.dataset.en === w.en) {
          solved = true;
          b.classList.add('right');
          state.heard[w.en] = true;
          save();
          play(audioPath(w, 'word'));
          $('next').disabled = false;
          setTimeout(() => { if (S) { S.step = 3; renderStep(); } }, 1000);
        } else {
          b.classList.add('wrong', 'shake');
          setTimeout(() => b.classList.remove('shake'), 320);
          S.wrong++;
        }
      };
    });
    $('next').onclick = () => { S.step = 3; renderStep(); };
  }

  /* ---- 第 3 步：跟读 ---- */
  function stepFollow(w) {
    const canRec = micOK();
    $('flowBody').innerHTML = `
      <div class="speak-wrap">
        <div class="step-tag">第 3 步 · 跟着说</div>
        <div class="speak-pic"><div class="pic" style="background-image:url('assets/${w.img}')"></div></div>
        <div class="speak-word">${w.en}</div>
        <div class="speak-tip" id="tip">先听一遍，再跟着说</div>
        ${canRec ? `<button class="rec-btn" id="rec" aria-label="录音">
          <svg viewBox="0 0 24 24"><use href="#i-mic"/></svg>
        </button>` : ''}
        <div class="speak-actions" id="acts"></div>
        ${canRec ? '' : '<div class="speak-note">这个页面没有录音权限（要用 https 打开）。先跟着说，说完点「好了」。</div>'}
      </div>`;
    foot(`
      <button class="speaker" id="spk" aria-label="听示范">
        <svg viewBox="0 0 24 24"><use href="#i-sound"/></svg>
      </button>
      <button class="btn-main" id="next">说完了</button>`);

    play(audioPath(w, 'word'));
    $('spk').onclick = () => play(audioPath(w, 'word'));

    if (canRec) {
      let recording = false;
      const btn = $('rec');
      btn.onclick = async () => {
        if (!recording) {
          const ok = await startRec();
          if (!ok) { $('tip').textContent = '麦克风打不开，先跟着说吧'; return; }
          recording = true;
          btn.classList.add('rec');
          $('tip').textContent = '在录了，说完点一下停';
        } else {
          stopRec();
          recording = false;
          btn.classList.remove('rec');
          $('tip').textContent = '听听自己说的';
          setTimeout(() => {
            if (recUrl) mic.src = recUrl;
            mic.play().catch(() => {});
            $('acts').innerHTML = `
              <button class="btn-ghost" id="again">再说一次</button>
              <button class="btn-main" id="ok">像</button>`;
            $('again').onclick = () => { $('acts').innerHTML = ''; $('tip').textContent = '再来一遍'; };
            $('ok').onclick = () => { markSaid(w); S.step = 4; renderStep(); };
          }, 260);
        }
      };
    }

    $('next').onclick = () => { markSaid(w); S.step = 4; renderStep(); };
  }

  /* ---- 第 4 步：看图说（不给示范） ---- */
  function stepSay(w) {
    const canRec = micOK();
    $('flowBody').innerHTML = `
      <div class="speak-wrap">
        <div class="step-tag">第 4 步 · 看图说</div>
        <div class="speak-pic"><div class="pic" style="background-image:url('assets/${w.img}')"></div></div>
        <div class="speak-word hidden" id="hiddenWord">${w.en}</div>
        <div class="speak-tip" id="tip">这是什么？说出来</div>
        ${canRec ? `<button class="rec-btn" id="rec" aria-label="录音">
          <svg viewBox="0 0 24 24"><use href="#i-mic"/></svg>
        </button>` : ''}
        <div class="speak-actions" id="acts"></div>
        ${canRec ? '<div class="speak-note">这一步没有示范音。说不出来也算正常，先跳过，明天还会见到它。</div>'
                 : '<div class="speak-note">没有录音权限。心里说出来，再点「听标准音」对一下。</div>'}
      </div>`;
    foot(`
      <button class="speaker" id="spk" aria-label="听标准音">
        <svg viewBox="0 0 24 24"><use href="#i-sound"/></svg>
      </button>
      <button class="btn-main" id="next">下一个</button>`);

    // 这一步故意不自动播——她要先自己想
    $('spk').onclick = () => playList([
      { src: audioPath(w, 'word'), gap: 500 },
      { src: audioPath(w, 'sent'), gap: 0 },
    ], () => {
      state.said[w.en] = true; save();
    });

    if (canRec) {
      let recording = false;
      const btn = $('rec');
      btn.onclick = async () => {
        if (!recording) {
          const ok = await startRec();
          if (!ok) { $('tip').textContent = '麦克风打不开'; return; }
          recording = true;
          btn.classList.add('rec');
          $('tip').textContent = '在录了，说完点一下停';
        } else {
          stopRec();
          recording = false;
          btn.classList.remove('rec');
          $('tip').textContent = '先听自己说的，再听标准音';
          setTimeout(() => {
            if (recUrl) mic.src = recUrl;
            mic.play().catch(() => {});
            $('acts').innerHTML = `
              <button class="btn-ghost" id="std">听标准音</button>
              <button class="btn-main" id="ok">好了</button>`;
            $('std').onclick = () => play(audioPath(w, 'word'));
            $('ok').onclick = () => { markSaid(w); advance(); };
          }, 260);
        }
      };
    }

    $('next').onclick = () => { markSaid(w); advance(); };
  }

  function markSaid(w) { state.said[w.en] = true; save(); }

  function advance() {
    S.i++;
    S.step = 1;
    if (S.i >= S.words.length) return finish();
    renderStep();
  }

  /* ---- 完成 ---- */
  function finish() {
    const sc = S.scene;
    const all = sc.words.every(w => state.heard[w.en]);
    if (all) state.done[sc.id] = true;
    save();

    const words = S.words.map(w => w.en);
    const heard = words.filter(e => state.heard[e]).length;
    const said = words.filter(e => state.said[e]).length;

    $('doneBadge').textContent = all ? '🏅' : '⭐';
    $('doneTitle').textContent = all ? `${sc.zh} · 全听懂了` : '这轮学完了';
    $('doneSub').textContent = `听懂 ${heard} 个 · 说得出 ${said} 个` +
      (S.wrong ? ` · 指错 ${S.wrong} 次` : '');
    $('doneWords').innerHTML = words.map(e => `<span>${e}</span>`).join('');
    show('s-done');
  }

  /* ---------- 设置 ---------- */
  function openSet() {
    const row = $('voiceRow');
    row.innerHTML = VOICES.map(v =>
      `<button class="voice ${state.voice === v.tag ? 'on' : ''}" data-v="${v.tag}">
        <b>${v.tag} · ${v.name}</b><span>${v.tag === 'A' ? '清楚、标准' : '同龄同伴'}</span>
      </button>`).join('');
    row.querySelectorAll('.voice').forEach(b => {
      b.onclick = () => {
        state.voice = b.dataset.v;
        save();
        row.querySelectorAll('.voice').forEach(x => x.classList.toggle('on', x === b));
        // 换音色立刻读一个词，让她当场听到差别
        const w = SCENES[0] && SCENES[0].words[0];
        if (w) play(audioPath(w, 'word'));
      };
    });

    const nr = $('numRow');
    nr.innerHTML = [2, 3, 4, 6].map(n =>
      `<button class="num ${state.per === n ? 'on' : ''}" data-n="${n}">${n} 个</button>`).join('');
    nr.querySelectorAll('.num').forEach(b => {
      b.onclick = () => {
        state.per = +b.dataset.n;
        save();
        nr.querySelectorAll('.num').forEach(x => x.classList.toggle('on', x === b));
      };
    });

    $('todayLine').innerHTML =
      `听懂 <b>${Object.keys(state.heard).length}</b> 个，说得出 <b>${Object.keys(state.said).length}</b> 个。<br>
       录音功能要 https 才可用，局域网 http 下会自动隐藏。`;
    $('setSheet').classList.add('on');
  }

  /* ---------- 绑定 ---------- */
  $('btnSet').onclick = openSet;
  $('btnSetClose').onclick = () => $('setSheet').classList.remove('on');
  $('setSheet').onclick = e => { if (e.target.id === 'setSheet') $('setSheet').classList.remove('on'); };
  $('btnBack').onclick = () => { S = null; show('s-home'); renderHome(); };
  $('btnHome').onclick = () => { S = null; show('s-home'); renderHome(); };

  renderHome();
})();
