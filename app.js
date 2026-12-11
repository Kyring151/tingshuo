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
  // seen：每个词第一次见到是哪天。复习只收"不是今天学的"，这是整条复习线的地基。
  // rv：该词被复习过几次、答对几次、上次是哪天 —— 以后上 1/3/7/15/30 天排期要靠它。
  /* ---------- 日期 ----------
     用本地日期，不用 toISOString：后者是 UTC，中国时区凌晨 0 点到 8 点会算成前一天，
     于是"今天学的"被当成"昨天学的"，刚学完就能复习——正好是我们要防的那件事。
     必须定义在 state = load() 之前：load 里的 demo 分支要用 dstr。 */
  const dstr = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = () => dstr(new Date());
  const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00') - new Date(a + 'T00:00')) / 86400000);

  const DEF = { voice: 'A', per: 4, heard: {}, said: {}, done: {}, seen: {}, rv: {} };
  let DEMO_SNAP = null;   // ?demo=1 时不写存档，刷掉参数就回到真实进度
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
    if (!s.seen) s.seen = {};
    if (!s.rv) s.rv = {};

    // ?demo=1：把已有的词挪到昨天，好让"复习"当天就能预览。
    // 只在内存里改，不落盘 —— 真正共用这个链接的时候不会带上参数。
    try {
      const q = new URLSearchParams(location.search);
      if (q.get('demo')) {
        DEMO_SNAP = JSON.parse(JSON.stringify(s));
        const y = dstr(new Date(Date.now() - 86400000));
        const pool = SCENES.flatMap(sc => sc.words);
        const has = pool.some(w => s.seen[w.en]);
        if (!has) pool.slice(0, 10).forEach(w => { s.seen[w.en] = y; s.heard[w.en] = true; });
        else pool.forEach(w => { if (s.seen[w.en]) s.seen[w.en] = y; });
      }
    } catch (e) {}

    return s;
  }
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(DEMO_SNAP || state)); } catch (e) {}
  };

  /* ---------- 音频路径 ---------- */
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
     一条铁律：复习只收"不是今天学的"词。
     今天刚学完的词，图还在眼前，当天再出图等于测图像记忆，不管换成四选一还是找错都一样。
     所以这里的池子按 seen 日期过滤，当天学的直接排除。 */

  const ALL_WORDS = () => SCENES.flatMap(s => s.words);

  const seenDate = en => state.seen[en] || '2000-01-01';

  function reviewPool() {
    const t = today();
    const seen = new Set(), out = [];
    ALL_WORDS().forEach(w => {
      if (seen.has(w.en)) return;
      if (!state.heard[w.en] && !state.seen[w.en]) return;   // 没学过的不复习
      if (seenDate(w.en) >= t) return;                       // 今天学的，明天再说
      // 今天已经复习过的也拿掉：一天内重复刷同一个词不叫间隔，叫磨。
      const rv = state.rv[w.en];
      if (rv && rv.last === t) return;
      seen.add(w.en);
      out.push(w);
    });
    return out;
  }

  // 越久没见、答对次数越少，越该先复习。第一版用它近似间隔排期。
  function dueScore(w) {
    const r = state.rv[w.en] || { n: 0, ok: 0, last: seenDate(w.en) };
    return daysBetween(r.last, today()) * 2 - r.ok;
  }

  /* 干扰项：三个约束，按优先级来。
     1) 只从她学过的词里挑 —— 没学过的词当干扰项，她分不出来也不该分，
        屏幕上会出现"叉子""笑脸"这种她从没见过的图，是纯噪声。
     2) 音近优先：pig / big、duck / dog、cat / cup、eye / ear 才是真在听音；
        随机抽三个同场景词，视觉差异太大，闭着眼都不会选错。
     3) 画风一致：图标（svg）和插画/实拍/ARASAAC（webp）混在一道题里，
        孩子先注意到的是"哪张画得不一样"，而不是"哪个词不一样"。
     学过的词还不够多时，选项数自然变少，不硬凑。 */
  const NEAR = {
    pig: ['big'], big: ['pig'],
    duck: ['dog'], dog: ['duck'],
    cat: ['cup', 'hat'], cup: ['cat'], hat: ['cat'],
    eye: ['ear'], ear: ['eye'],
    hand: ['head'], head: ['hand'],
    ball: ['bowl'], bowl: ['ball'],
    sheep: ['shoe'], shoe: ['sheep'],
    mother: ['father'], father: ['mother'],
    cold: ['old'], old: ['cold'],
    long: ['lion'], lion: ['long'],
  };

  const imgFamily = w => (w.img || '').endsWith('.svg') ? 'svg' : 'img';
  const isLearned = w => !!(state.heard[w.en] || state.seen[w.en]);

  function distractorPool(target) {
    const learned = ALL_WORDS().filter(w => w !== target && isLearned(w));
    const uniq = [];
    const seen = new Set([target.en]);
    learned.forEach(w => { if (!seen.has(w.en)) { seen.add(w.en); uniq.push(w); } });
    return uniq;
  }

  function distractors(target, k) {
    let base = distractorPool(target);
    // 学过的词太少（第一两天），凑不出选项就退回全库，但选项数会跟着变少
    if (base.length < k) base = ALL_WORDS().filter(w => w.en !== target.en);

    const fam = imgFamily(target);
    const out = [];
    const add = list => {
      list.sort(() => Math.random() - 0.5);
      list.forEach(w => { if (out.length < k && !out.some(x => x.en === w.en)) out.push(w); });
    };

    const near = (NEAR[target.en] || []).map(e => base.find(w => w.en === e)).filter(Boolean);
    add(near);
    add(base.filter(w => imgFamily(w) === fam));
    add(base.filter(w => imgFamily(w) !== fam));
    return out;
  }

  /* 镜像：同一个词换个朝向，像素对不上了，意思没变。
     带方向箭头的图不能镜像 —— go、come、take、fast 一翻箭头就反，那是教错。
     flipChance 只翻一部分，不然"镜像的那张才对"本身就成了新提示。 */
  const FLIP_BAD = new Set(['go', 'come', 'take', 'fast', 'push', 'pull', 'throw', 'up', 'down', 'left', 'right']);
  const flipChance = en => (FLIP_BAD.has(en) ? '' : (Math.random() < 0.6 ? 'flip' : ''));

  function renderReview() {
    const bar = $('reviewBar');
    const pool = reviewPool();
    if (!pool.length) {
      // 空着要说清为什么空，不然看上去像坏了
      const older = ALL_WORDS().some(w => (state.seen[w.en] || state.heard[w.en]) && seenDate(w.en) < today());
      bar.innerHTML = `<div class="rv-wait">${older ? '今天的复习做完了，明天再来' : '今天学的词，明天再来复习'}</div>`;
      return;
    }
    bar.innerHTML = `<button class="review" id="btnReview">
      <span class="rv-ico">↺</span>
      <span class="rv-txt">复习 · 听音找图 / 找错 / 说一遍</span>
      <b>${pool.length}</b>
    </button>`;
    $('btnReview').onclick = startReview;
  }

  /* ---------- 复习流程 ----------
     两轮：先全部听音找图（只有声音，不给画面），再逐个找错或说一遍。
     按任务分轮，不逐词轮换：五岁孩子每十秒换一种玩法，注意力全花在追界面上。 */
  let RV = null;

  function startReview() {
    const pool = reviewPool().sort((a, b) => dueScore(b) - dueScore(a));
    const words = pool.slice(0, Math.min(state.per, pool.length));
    const items = [];
    words.forEach(w => items.push({ t: 'pick', w }));
    words.forEach((w, i) => items.push({ t: i % 2 ? 'say' : 'yn', w }));
    RV = { items, i: 0, ok: 0, n: 0, words };
    show('s-learn');
    rvStep(true);
  }

  function rvStep() {
    if (!RV) return;
    if (RV.i >= RV.items.length) return rvFinish();
    const it = RV.items[RV.i];
    $('flowFill').style.width = `${Math.round(RV.i / RV.items.length * 100)}%`;
    $('stepDots').innerHTML = `<span class="rv-count">${RV.i + 1}/${RV.items.length}</span>`;
    $('flowBody').scrollTop = 0;
    if (it.t === 'pick') return rvPick(it.w);
    if (it.t === 'yn') return rvYesNo(it.w);
    return rvSay(it.w);
  }

  const rvNext = () => { if (RV) { RV.i++; rvStep(); } };

  function rvAnswer(w, ok) {
    const r = state.rv[w.en] || { n: 0, ok: 0, last: today() };
    r.n += 1;
    if (ok) r.ok += 1;
    r.last = today();
    state.rv[w.en] = r;
    // 同一个词连错两次、一次没对，就退回学习队列重学一遍。
    // 掌握态不轻易回收，但"复习两次都没答上"属于确实没掌握，硬留着骗自己没意义。
    if (!ok && r.n >= 2 && r.ok === 0) delete state.heard[w.en];
    RV.n += 1;
    if (ok) RV.ok += 1;
    save();
  }

  /* ---- 复习 A：听音找图（学过的词够多就六选一，不够就少给几个） ---- */
  function rvPick(w) {
    const others = distractors(w, 5);
    const opts = [w, ...others].sort(() => Math.random() - 0.5);
    // 选项超过五个才用三列：学过的词少的时候硬摆六格，会空两格显得像缺图
    const cols = opts.length >= 5 ? 'six' : '';
    $('flowBody').innerHTML = `
      <div class="pick-ask">
        <div class="step-tag">复习 · 听音找图</div>
        <div class="big" id="askTip">先听，图还没出来</div>
      </div>
      <div class="pick-grid ${cols} dim" id="pickGrid">
        ${opts.map(o => `<button class="pick-opt" data-en="${o.en}">
          <div class="pic ${flipChance(o.en)}" style="background-image:url('assets/${o.img}')"></div>
          <span class="mark"><svg viewBox="0 0 24 24"><use href="#i-check"/></svg></span>
        </button>`).join('')}
      </div>`;
    foot(`
      <button class="speaker" id="spk" aria-label="再听一遍">
        <svg viewBox="0 0 24 24"><use href="#i-sound"/></svg>
      </button>
      <button class="btn-main" id="skip">跳过</button>`);

    const grid = $('pickGrid');
    let revealed = false, solved = false;
    const reveal = () => {
      grid.classList.remove('dim');
      $('askTip').textContent = '听一听，是哪一张？';
      revealed = true;
    };
    const listen = () => {
      if (!revealed) { grid.classList.add('dim'); $('askTip').textContent = '先听，图还没出来'; }
      playList([
        { src: audioPath(w, 'word'), gap: 620 },
        { src: audioPath(w, 'word'), gap: 0 },
      ], reveal);
    };
    setTimeout(listen, 300);
    $('spk').onclick = listen;

    grid.querySelectorAll('.pick-opt').forEach(b => {
      b.onclick = () => {
        if (solved || !revealed) return;
        solved = true;
        const right = b.dataset.en === w.en;
        b.classList.add(right ? 'right' : 'wrong');
        if (!right) {
          // 一次只让点一下：点错就亮出正确的那个，别让她靠试错摸出来
          const t = grid.querySelector(`.pick-opt[data-en="${w.en}"]`);
          if (t) t.classList.add('right');
        }
        rvAnswer(w, right);
        play(audioPath(w, 'word'));
        setTimeout(rvNext, right ? 1000 : 1900);
      };
    });
    $('skip').onclick = () => { if (!solved) { solved = true; rvAnswer(w, false); } rvNext(); };
  }

  /* ---- 复习 B：找错（二元回答） ----
     播 cat，屏幕上给一张图，问"对不对"。
     一半是 cat 的图，一半是别的词的图 —— 只看图说"对"是没用的，必须真的比对意思。
     这一步只能在复习里做：今天的词刚看完图，立刻问"对不对"等于送分。 */
  function rvYesNo(w) {
    const isTarget = Math.random() < 0.5;
    const other = isTarget ? null : distractors(w, 1)[0];
    const shown = isTarget ? w : other;

    $('flowBody').innerHTML = `
      <div class="speak-wrap">
        <div class="step-tag">复习 · 对不对</div>
        <div class="speak-pic"><div class="pic ${flipChance(shown.en)}" style="background-image:url('assets/${shown.img}')"></div></div>
        <div class="speak-tip" id="tip">仔细听，这张图对不对？</div>
      </div>`;
    foot(`
      <button class="speaker" id="spk" aria-label="再听一遍">
        <svg viewBox="0 0 24 24"><use href="#i-sound"/></svg>
      </button>
      <button class="btn-yn yes" id="yes">对</button>
      <button class="btn-yn no" id="no">不对</button>`);

    const listen = () => play(audioPath(w, 'word'));
    listen();
    $('spk').onclick = listen;

    let done = false;
    const answer = said => {
      if (done) return;
      done = true;
      const right = said === isTarget;
      rvAnswer(w, right);
      // 不管对错都把画面说清楚，这一步的教学价值全在反馈这一句
      $('tip').textContent = isTarget
        ? `对，就是 ${w.en}`
        : `不对，这是 ${shown.en}。我说的是 ${w.en}`;
      $('yes').disabled = true;
      $('no').disabled = true;
      play(audioPath(w, 'word'));
      setTimeout(rvNext, 1700);
    };
    $('yes').onclick = () => answer(true);
    $('no').onclick = () => answer(false);
  }

  /* ---- 复习 C：看图说 + 语音识别 ----
     识别只用来判断"说的和这个词像不像"，不打分。
     儿童发音在浏览器识别里很不稳，所以它永远不能拦住下一步：
     听不出来就让她重说，三次还不行就过，不扣东西。 */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  function editClose(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, diff = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++diff > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else { i++; j++; }
    }
    return diff + (a.length - i) + (b.length - j) <= 1;
  }

  function matchHeard(transcripts, target) {
    if (!transcripts || !transcripts.length) return null;
    const norm = s => (s || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
    const t = norm(target);
    let first = '';
    for (const raw of transcripts) {
      const got = norm(raw);
      if (!got) continue;
      if (!first) first = raw;
      if (got.split(' ').some(x => x === t || editClose(x, t))) return { ok: true, heard: raw };
    }
    return { ok: false, heard: first };
  }

  function recognize(lang) {
    return new Promise(res => {
      if (!SR) return res(null);
      let r;
      try { r = new SR(); } catch (e) { return res(null); }
      r.lang = lang || 'en-US';
      r.interimResults = false;
      r.maxAlternatives = 4;
      r.continuous = false;
      let done = false;
      const fin = v => { if (done) return; done = true; try { r.abort(); } catch (e) {} res(v); };
      r.onresult = e => { try { fin([...e.results[0]].map(a => a.transcript)); } catch (err) { fin(null); } };
      r.onerror = () => fin(null);
      r.onend = () => fin(null);
      try { r.start(); } catch (e) { fin(null); }
      setTimeout(() => fin(null), 7000);
    });
  }

  function rvSay(w) {
    const canASR = !!SR;
    const canRec = micOK();
    $('flowBody').innerHTML = `
      <div class="speak-wrap">
        <div class="step-tag">复习 · 说一遍</div>
        <div class="speak-pic"><div class="pic ${flipChance(w.en)}" style="background-image:url('assets/${w.img}')"></div></div>
        <div class="speak-tip" id="tip">这是什么？说出来</div>
        <div class="speak-actions" id="acts"></div>
        ${canASR ? '<div class="speak-note">只用来看有没有说对，不打分。说错了不算错。</div>'
                 : canRec ? '<div class="speak-note">这台设备不支持语音识别，录下来自己听听就行。</div>'
                          : '<div class="speak-note">没有麦克风权限。心里说一遍，再点喇叭对一下。</div>'}
      </div>`;
    foot(`
      <button class="speaker" id="spk" aria-label="听标准音">
        <svg viewBox="0 0 24 24"><use href="#i-sound"/></svg>
      </button>
      <button class="btn-main" id="go">${canASR ? '说一说' : '说完了'}</button>`);

    $('spk').onclick = () => play(audioPath(w, 'word'));

    let answered = false, tries = 0, busy = false;
    const finishItem = ok => {
      if (answered) return;
      answered = true;
      rvAnswer(w, ok);
    };
    $('go').onclick = async () => {
      if (answered || busy) return;
      if (canASR) {
        busy = true;
        $('go').disabled = true;
        $('go').textContent = '在听…';
        $('tip').textContent = '说一遍…';
        const ts = await recognize('en-US');
        busy = false;
        $('go').disabled = false;
        tries += 1;

        const got = ts ? matchHeard(ts, w.en) : null;
        if (got && got.ok) {
          $('tip').textContent = `听到了「${got.heard}」，像`;
          finishItem(true);
          play(audioPath(w, 'word'));
          $('go').textContent = '下一个';
          $('go').onclick = rvNext;
        } else if (tries < 3) {
          $('tip').textContent = got && got.heard
            ? `我听到的是「${got.heard}」，再说一次`
            : '没听清，再说一次';
          $('go').textContent = '再说一次';
        } else {
          // 三次没对上就过。不判错、不扣东西，下次复习还会遇到 ——
          // 识别对儿童发音不稳，拿它当闸门会把她卡死在这一屏。
          finishItem(false);
          $('tip').textContent = got && got.heard
            ? `我听到的是「${got.heard}」。先听一遍标准音`
            : `先听一遍：${w.en}`;
          play(audioPath(w, 'word'));
          $('go').textContent = '下一个';
          $('go').onclick = rvNext;
        }
        return;
      }
      // 没有识别能力：录音 → 回放 → 自己判断
      if (canRec) {
        busy = true;
        const okRec = await startRec();
        busy = false;
        if (okRec) {
          $('tip').textContent = '在录了，说完点一下停';
          $('go').onclick = () => {
            stopRec();
            setTimeout(() => {
              if (recUrl) { mic.src = recUrl; mic.play().catch(() => {}); }
              $('tip').textContent = '先听自己说的，再听标准音';
              $('acts').innerHTML = `<button class="btn-ghost" id="std">听标准音</button>
                <button class="btn-main" id="ok">好了</button>`;
              $('std').onclick = () => play(audioPath(w, 'word'));
              $('ok').onclick = () => { finishItem(true); rvNext(); };
            }, 240);
          };
        } else {
          $('tip').textContent = '麦克风打不开，先跟着说吧';
        }
        return;
      }
      finishItem(true);
      rvNext();
    };
  }

  function rvFinish() {
    $('doneBadge').textContent = RV.n && RV.ok / RV.n >= 0.7 ? '🏅' : '⭐';
    $('doneTitle').textContent = '复习完了';
    $('doneSub').textContent = `答对 ${RV.ok} / ${RV.n} 个词次`;
    $('doneWords').innerHTML = RV.words.map(w => `<span>${w.en}</span>`).join('');
    show('s-done');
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
    // 记下"这天第一次见"。复习池靠它把今天学的词挡在外面，所以必须在这里写，不能等学完。
    if (!state.seen[w.en]) { state.seen[w.en] = today(); save(); }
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
  $('btnBack').onclick = () => { S = null; RV = null; show('s-home'); renderHome(); };
  $('btnHome').onclick = () => { S = null; RV = null; show('s-home'); renderHome(); };

  renderHome();
})();
