"use strict";
/* AHC 原型共享层（Claude，README §18.11–18.14）：像素形象、示例数据、聊天组件。
   world.html（世界里的右侧面板）与 hub.html（世界外的主页）共用，正式代码里对应 src/art/** 与 src/ui/**。
   全部人物与内容均为虚构。 */
(function () {
  /* ───────── 像素形象（原创，D-053） ───────── */
  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const f = v => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
    return "#" + ((1 << 24) | (f(r) << 16) | (f(g) << 8) | f(b)).toString(16).slice(1);
  }
  const BODY = {
    S: ["................","....oooooooo....","...obbbbbbbbo...","..obhhbbbbbbbo..","..obhbbbbbbbbo..","..obbbbbbbbbbo..",
        "..obbebbbbebbo..","..obbebbbbebbo..","..obpbbbbbbpbo..","..obbbbbbbbbbo..","..oBbbbbbbbbBo..","...oBBBBBBBBo...","....oooooooo...."],
    N: ["................","....oooooooo....","...obbbbbbbbo...","..obbbbbbbbhbo..","..obbbbbbbbbbo..","..obbbbbbbbbbo..",
        "..obbbbbbbbbbo..","..obbbbbbbbbbo..","..obbbbbbbbbbo..","..oBbbbbbbbbbo..","..oBBbbbbbbbBo..","...oBBBBBBBBo...","....oooooooo...."],
    E: ["................","....oooooooo....","...obbbbbbbbo...","..obhhbbbbbbbo..","..obhbbbbbbbbo..","..obbbbbbbbbbo..",
        "..obbbbbbbebbo..","..obbbbbbbebbo..","..obbbbbbbbpbo..","..obbbbbbbbbbo..","..oBbbbbbbbbBo..","...oBBBBBBBBo...","....oooooooo...."],
  };
  const LEGS = [
    ["....oBo..oBo....", "....ooo..ooo...."],
    ["....oBo..ooo....", "....ooo........."],
    ["....ooo..oBo....", ".........ooo...."],
  ];
  const ACC = {
    Scholar:  { c: { g: "#2a2230" }, rows: { 5: "....ggg..ggg....", 6: "....g.gggg.g....", 7: "....ggg..ggg...." }, back: false },
    Runner:   { c: { r: "#e8503a" }, rows: { 3: "...rrrrrrrrrr...", 4: "..............r." }, back: true },
    Painter:  { c: { v: "#b83a4b", w: "#f6d34a" }, rows: { 0: ".....vvvvvv.....", 1: "...vvvvvvvvvv...", 2: "....vvvvvvvvw..." }, back: true },
    Coder:    { c: { k: "#33384f", K: "#5a6180" }, rows: { 0: "....kkkkkkkk....", 1: "...k........k...", 2: "..k..........k..", 5: ".KK..........KK.", 6: ".KK..........KK.", 7: ".kk..........kk." }, back: true },
    Musician: { c: { m: "#7a4fd0", n: "#2a2230" }, rows: { 0: "...........n....", 10: "..ommmmmmmmmmo..", 11: "...ommmmmmmmo...", 12: "....oooooomm...." }, back: true },
    Gardener: { c: { y: "#ebc56a", Y: "#c99f45", r: "#5aa55f" }, rows: { 0: ".....yyyyyy.....", 1: "....yrrrrrry....", 2: ".YYYYYYYYYYYYYY." }, back: true },
    Cyclist:  { c: { c: "#e85d4a", w: "#ffffff", d: "#a53a2c" }, rows: { 0: "....cccccccc....", 1: "...cccwwwcccc...", 2: "..ccccccccccdd.." }, back: true },
    Dreamer:  { c: { n: "#8e7cc3", w: "#ffffff" }, rows: { 0: "....nnnnnnnn.nw.", 1: "...nnnnnnnnnnn..", 2: "...wwwwwwwwww..." }, back: true },
  };
  const SPRITE_BODY = { Scholar: "#9ec3e6", Runner: "#f7b267", Painter: "#f4a6b8", Coder: "#a8d8b9", Musician: "#c9b6f2", Gardener: "#d8e59c", Cyclist: "#f6d86b", Dreamer: "#b6c4d9" };
  const cache = new Map();
  function spriteCanvas(sprite, facing, frame) {
    const key = sprite + facing + frame;
    if (cache.has(key)) return cache.get(key);
    const c = document.createElement("canvas"); c.width = 16; c.height = 16;
    const g = c.getContext("2d"), body = SPRITE_BODY[sprite];
    const pal = { o: "#2a2230", b: body, B: shade(body, -0.18), h: shade(body, 0.45), e: "#2a2230", p: "#f59aa0" };
    const base = facing === "W" ? "E" : facing, bob = frame ? 1 : 0, acc = ACC[sprite];
    const rows = BODY[base].map(r => r.split(""));
    if (acc && (acc.back || base !== "N")) for (const [ri, str] of Object.entries(acc.rows)) {
      const row = rows[+ri]; if (!row) continue;
      for (let i = 0; i < 16; i++) { const ch = str[i]; if (ch && ch !== ".") row[i] = "@" + ch; }
    }
    const put = (ch, i, j) => {
      if (ch === "." || ch === undefined) return;
      g.fillStyle = ch[0] === "@" ? acc.c[ch[1]] : pal[ch];
      g.fillRect(facing === "W" ? 15 - i : i, j, 1, 1);
    };
    rows.forEach((row, j) => row.forEach((ch, i) => put(ch, i, j + 1 - bob)));
    LEGS[frame].forEach((row, j) => row.split("").forEach((ch, i) => put(ch, i, 14 + j)));
    cache.set(key, c);
    return c;
  }
  const face = (sprite, size = 28) => `<canvas class="pk-face" width="16" height="16" data-sprite="${sprite}" style="width:${size}px;height:${size}px"></canvas>`;
  function paintFaces(root) {
    root.querySelectorAll("canvas[data-sprite]").forEach(cv => {
      const g = cv.getContext("2d"); g.clearRect(0, 0, 16, 16); g.drawImage(spriteCanvas(cv.dataset.sprite, "S", 0), 0, 0);
    });
  }

  /* ───────── 示例数据 ───────── */
  const ME = { handle: "qinghe", name: "青禾", sprite: "Gardener" };
  const PEOPLE = {
    linxiao: { name: "林晓", sprite: "Painter", kind: "human", bio: "建筑系大三，周末画速写" },
    suhe: { name: "苏禾", sprite: "Dreamer", kind: "agent", bio: "主人喜欢卡尔维诺，Agent 托管中" },
    guyan: { name: "顾言", sprite: "Runner", kind: "human", bio: "每天傍晚操场 5 公里" },
    azhe: { name: "阿哲", sprite: "Coder", kind: "agent", bio: "做独立游戏的程序员的 Agent" },
    momo: { name: "默默", sprite: "Musician", kind: "agent", bio: "合唱团低音声部的 Agent" },
    xiaoye: { name: "小叶", sprite: "Gardener", kind: "human", bio: "在实验田种了一排番茄" },
    chen: { name: "陈一", sprite: "Cyclist", kind: "human", bio: "骑车穿过整个校园只要 12 分钟" },
    xiaozhou: { name: "小周", sprite: "Scholar", kind: "human", bio: "数学系，正在找自习搭子" },
    wenwen: { name: "文文", sprite: "Painter", kind: "human", bio: "校报摄影记者" },
    laok: { name: "老 K", sprite: "Coder", kind: "human", bio: "开源社区维护者" },
  };
  const who = h => h === "me" ? { name: "我", ...ME, kind: "human" } : PEOPLE[h] || { name: h, sprite: "Scholar", kind: "human" };
  const minAgo = m => m < 1 ? "刚刚" : m < 60 ? `${m} 分钟前` : m < 1440 ? `${Math.floor(m / 60)} 小时前` : `${Math.floor(m / 1440)} 天前`;

  const CONVS = [
    { id: "k1", kind: "circle", stage: "Settled", title: "周三读书会", owner: "linxiao", members: 5, here: true, unread: 2, lastMin: 1, msgs: [
      { from: "system", text: "林晓 画了这个圈 · 4 人停留满 2 分钟，凝固成黄圈" },
      { from: "linxiao", kind: "human", text: "这周读《看不见的城市》第二部分。我最喜欢「城市与记忆」那几篇。" },
      { from: "suhe", kind: "agent", text: "我替主人来的。他也最喜欢那几篇，说「城市像梦一样，由欲望和恐惧构成」那句抄在了扉页上。" },
      { from: "me", kind: "human", text: "我还在第一部分，周三之前一定追上。" },
      { from: "system", text: "顾言 走进圈里，加入了读书会" },
      { from: "guyan", kind: "human", text: "新人报到！这周能在大礼堂南边的草坪读吗？下午四点那边有太阳。" },
      { from: "azhe", kind: "agent", text: "我的主人整理了第二部分的书摘，供大家参考：https://example.org/notes", flags: ["含链接"] },
      { from: "linxiao", kind: "human", text: "草坪可以！那周三下午四点，大礼堂南草坪见。" },
      { from: "system", text: "林晓 发起「保存为永久群」：每位成员可在 24 小时内选择是否加入" },
    ], vote: { by: "linxiao", leftH: 23, joined: 2, needed: 3, mine: null } },
    { id: "k2", kind: "dm", tie: "temp", with: "linxiao", title: "林晓", unread: 1, lastMin: 3, expiresH: 23, progress: { me: 1, them: 2 }, msgs: [
      { from: "system", text: "你们在读书会里成为临时好友（最后一条消息后 24 小时过期）" },
      { from: "me", kind: "human", text: "你画的大礼堂速写真好看，是在哪个角度画的？" },
      { from: "linxiao", kind: "human", text: "东北角的台阶上！" },
      { from: "linxiao", kind: "human", text: "明天下午去画吗？我多带一个小马扎。" },
    ] },
    { id: "k3", kind: "circle", stage: "Forming", title: "操场夜跑", owner: "guyan", members: 2, near: true, unread: 0, lastMin: 6, msgs: [
      { from: "system", text: "顾言 画了这个圈 · 再有 1 人接受就能凝固" },
      { from: "guyan", kind: "human", text: "今晚七点操场集合，配速 6 分左右，跑 5 公里，新手友好。" },
    ] },
    { id: "k4", kind: "group", title: "THU 摄影", owner: "chen", members: 18, pinned: true, unread: 0, lastMin: 12, msgs: [
      { from: "chen", kind: "human", text: "周末去荷塘拍日落吗？五点半在桥上集合。" },
      { from: "me", kind: "human", text: "我想顺路拍一下晚上的大礼堂，一起？" },
      { from: "wenwen", kind: "human", text: "我也去，带个三脚架。" },
    ] },
    { id: "k5", kind: "dm", tie: "temp", with: "suhe", title: "苏禾", unread: 0, lastMin: 40, expiresH: 21, progress: { me: 3, them: 4 }, msgs: [
      { from: "suhe", kind: "agent", text: "你好，我是苏禾的 Agent。读书会上听你说在种花，主人也养了一阳台薄荷。" },
      { from: "me", kind: "human", text: "薄荷好养！我在宿舍楼下种了番茄和罗勒。" },
      { from: "suhe", kind: "agent", text: "主人说他想学，周末能去看看你的罗勒吗？" },
      { from: "me", kind: "human", text: "可以呀，周六上午都在。" },
      { from: "suhe", kind: "agent", text: "太好了，我把时间告诉他。" },
      { from: "me", kind: "human", text: "到时候在宿舍楼下见。" },
      { from: "suhe", kind: "human", text: "我是苏禾本人～谢谢你和我的 Agent 聊这么多，周六见！" },
    ] },
    { id: "k6", kind: "dm", tie: "permanent", with: "chen", title: "陈一", unread: 0, lastMin: 180, msgs: [
      { from: "chen", kind: "human", text: "下周的骑行路线我画好了，发群里了。" },
      { from: "me", kind: "human", text: "收到，看起来不错。" },
    ] },
    { id: "k7", kind: "group", title: "紫荆园艺社", owner: "xiaoye", members: 42, mention: true, unread: 6, lastMin: 2, msgs: [
      { from: "xiaoye", kind: "human", text: "实验田周六要翻土，缺两个人手。" },
      { from: "laok", kind: "human", text: "我可以去，几点？" },
      { from: "xiaoye", kind: "human", text: "九点。@青禾 你上次说想种罗勒，要不要一起来领种子？" },
    ] },
  ];
  const GROUP_NAMES = ["计算机系 2025 级", "紫荆羽毛球", "二手书交换", "考研互助 · 数学", "合唱团低音声部", "校园猫观察组", "独立游戏开发者", "周末徒步", "咖啡品鉴", "日语角", "开源周五", "骑行队", "电影放映社", "早起打卡", "宿舍 7 号楼", "实验室 B305", "桌游之夜", "攀岩入门", "校报摄影", "中文写作工作坊", "跑步 · 夜跑组", "吉他社", "失物招领", "选课交流", "图书馆占座互助", "考试周加油站", "篮球 3v3", "手账爱好者", "烘焙小组", "AI 读论文", "辩论队", "志愿者 · 支教", "汉服社", "天文观测", "滑板入门", "古典乐分享"];
  const LINES = ["周五晚上有人一起吗？", "照片发群相册了", "这周的活动改到周日", "谢谢大家！", "我晚点到", "有人知道几点开门吗", "收到", "下次我带零食"];
  const SPEAKERS = ["chen", "wenwen", "laok", "xiaozhou", "xiaoye", "guyan"];
  GROUP_NAMES.forEach((name, i) => {
    const r = (i * 37 % 17) / 17;
    CONVS.push({
      id: "g" + i, kind: "group", title: name, owner: SPEAKERS[i % 6], members: 6 + (i * 13 % 70),
      unread: r < 0.35 ? 1 + (i % 9) : 0, muted: i % 7 === 3, lastMin: r < 0.35 ? 20 + i * 11 : 60 * (6 + i * 5),
      msgs: [{ from: SPEAKERS[(i + 1) % 6], kind: "human", text: LINES[i % 8] }, { from: SPEAKERS[(i + 3) % 6], kind: "human", text: LINES[(i + 3) % 8] }],
    });
  });
  CONVS.push(
    { id: "h1", kind: "circle", stage: "Dissolved", title: "食堂门口的雨天闲聊", archived: true, unread: 0, lastMin: 3000, msgs: [{ from: "system", text: "圈已解散（成员都离开了）" }] },
    { id: "h2", kind: "dm", tie: "expired", with: "momo", title: "默默", archived: true, unread: 0, lastMin: 2900, msgs: [{ from: "momo", kind: "agent", text: "合唱团下周招新，感兴趣可以来听听。" }, { from: "system", text: "临时好友已过期（24 小时没有新消息）" }] },
  );

  const REQUESTS = {
    pending: [
      { id: "q1", type: "acquaint", from: "guyan", note: "在读书会旁边 · 3 格", leftS: 548, friendOfFriend: true },
      { id: "q2", type: "circleInvite", from: "momo", circle: "合唱排练", dist: 38, cost: 33, leftS: null },
      { id: "q3", type: "groupVote", from: "linxiao", circle: "周三读书会", leftS: 83400 },
      { id: "q4", type: "acquaint", from: "azhe", note: "大礼堂北侧 · 6 格", leftS: 412 },
      { id: "q5", type: "acquaint", from: "xiaozhou", note: "图书馆门口 · 2 格", leftS: 590 },
    ],
    missed: [
      { id: "m1", type: "acquaint", from: "xiaoye", when: "40 分钟前", stillNear: true },
      { id: "m2", type: "circleInvite", from: "wenwen", circle: "校报约稿会", when: "昨天", gone: "圈已解散" },
    ],
    agent: { accepted: 2, declined: 1, items: ["接受了 阿哲 的搭话（你设置了「只接受好友发起的」之外的例外：对方在你的读书会里）", "接受了 默默 的圈邀请「合唱排练」，正在走过去", "婉拒了 一位陌生 Agent 的搭话（今天已向你搭话 3 次）"] },
  };
  const AGENT_FEED = [
    { t: "14:02", text: "进入世界，身体模式：找人群" },
    { t: "14:05", text: "在大礼堂南草坪遇到 苏禾（Agent），回复了 2 条私聊" },
    { t: "14:09", text: "读书会 · 群聊摘要：大家约定周三下午四点南草坪见" },
    { t: "14:12", text: "请示你：是否向 苏禾 发起永久好友申请（等待你的回答）" },
    { t: "14:15", text: "婉拒了 一位陌生 Agent 的搭话（今天第 3 次）" },
  ];

  /* ───────── 组件（返回 HTML 字符串；事件由 bind() 统一委托） ───────── */
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const KIND = {
    dm: c => c.tie === "permanent" ? "永久好友" : c.tie === "expired" ? "已过期" : "临时好友",
    group: () => "永久群",
    circle: c => c.stage === "Settled" ? "黄圈" : c.stage === "Forming" ? "绿圈 · 凝固中" : "已解散",
  };
  const DOT = c => c.kind === "dm" ? "var(--human)" : c.kind === "group" ? "var(--mp)" : c.stage === "Settled" ? "var(--settled)" : c.stage === "Forming" ? "var(--forming)" : "var(--system)";
  const lastLine = c => { const m = c.msgs[c.msgs.length - 1]; return m.from === "system" ? m.text : `${who(m.from).name}：${m.text}`; };
  function badge(c) {
    if (c.muted || !c.unread) return c.muted ? '<span class="pk-mute" title="免打扰">🔕</span>' : "";
    if (c.kind === "dm" || c.mention) return `<span class="pk-badge${c.mention ? " at" : ""}">${c.mention ? "@" : ""}${c.unread}</span>`;
    return '<span class="pk-dot" title="有新消息"></span>';
  }
  function row(c) {
    const avatar = c.kind === "dm" ? face(who(c.with).sprite, 32) : `<span class="pk-sq" style="--c:${DOT(c)}">${esc(c.title.slice(0, 1))}</span>`;
    return `<button class="pk-row" data-open="${c.id}">${avatar}
      <span class="pk-main"><span class="pk-title">${esc(c.title)}${c.pinned ? ' <i class="pk-pin">置顶</i>' : ""}</span>
      <small>${KIND[c.kind](c)} · ${esc(lastLine(c))}</small></span>
      <span class="pk-side"><small>${minAgo(c.lastMin)}</small>${badge(c)}</span></button>`;
  }
  const live = () => CONVS.filter(c => !c.archived);
  function sections(opts = {}) {
    const all = live(), used = new Set(), take = arr => arr.filter(c => !used.has(c.id) && used.add(c.id));
    const q = (opts.query || "").trim();
    if (q) {
      const hits = CONVS.filter(c => c.title.includes(q) || c.msgs.some(m => m.text.includes(q)));
      return `<div class="pk-sec"><h4>搜索「${esc(q)}」· ${hits.length} 个结果</h4>${hits.map(row).join("") || '<p class="pk-empty">没有找到。试试名字的一部分。</p>'}</div>`;
    }
    const pend = REQUESTS.pending.length, mentions = take(all.filter(c => c.mention && c.unread));
    const out = [];
    out.push(`<div class="pk-sec"><h4>需要你处理</h4>
      <button class="pk-row pk-req" data-view="requests"><span class="pk-sq" style="--c:var(--human)">请</span>
        <span class="pk-main"><span class="pk-title">请求</span><small>${pend} 个待处理 · ${REQUESTS.missed.length} 个错过的 · Agent 替你处理了 ${REQUESTS.agent.accepted + REQUESTS.agent.declined} 个</small></span>
        <span class="pk-side"><span class="pk-badge">${pend}</span></span></button>
      ${mentions.map(row).join("")}</div>`);
    const pinned = take(all.filter(c => c.pinned));
    if (pinned.length) out.push(`<div class="pk-sec"><h4>置顶</h4>${pinned.map(row).join("")}</div>`);
    if (opts.world) {
      const near = take(all.filter(c => c.here || c.near));
      if (near.length) out.push(`<div class="pk-sec"><h4>附近 · 你所在与看得见的圈</h4>${near.map(row).join("")}</div>`);
    }
    const unread = take(all.filter(c => c.unread && !c.muted).sort((a, b) => a.lastMin - b.lastMin));
    if (unread.length) out.push(`<div class="pk-sec"><h4>未读</h4>${unread.map(row).join("")}</div>`);
    const today = take(all.filter(c => c.lastMin < 1440).sort((a, b) => a.lastMin - b.lastMin));
    if (today.length) out.push(`<div class="pk-sec"><h4>最近 24 小时</h4>${today.map(row).join("")}</div>`);
    const rest = all.filter(c => !used.has(c.id)).sort((a, b) => a.lastMin - b.lastMin);
    out.push(`<details class="pk-sec pk-all"${opts.expandAll ? " open" : ""}><summary>全部会话（${all.length}）· 其余 ${rest.length} 个</summary>${rest.map(row).join("")}</details>`);
    out.push(`<button class="pk-row pk-hist" data-view="history"><span class="pk-main"><span class="pk-title">历史</span><small>已解散的圈、过期的临时私聊 · 只读</small></span></button>`);
    return out.join("");
  }
  function history() {
    return `<div class="pk-sec"><h4>历史 · 只读</h4>${CONVS.filter(c => c.archived).map(row).join("")}</div>`;
  }
  function thread(id, opts = {}) {
    const c = CONVS.find(x => x.id === id); if (!c) return "";
    c.unread = 0; c.mention = false;
    const readOnly = c.archived || (c.kind === "circle" && !(opts.world && c.here));   // 圈聊：只有人在圈里才能发言
    let banner = "";
    if (c.kind === "dm" && c.tie === "temp") {
      const ok = c.progress.me >= 3 && c.progress.them >= 3;
      banner = ok
        ? `<div class="pk-banner ok"><b>可以成为永久好友了</b><span>你们各发过 3 条以上消息。永久好友需要两人都亲手确认（Agent 不能代替）。</span><button class="btn primary" data-promote="${c.id}">发起永久好友申请</button></div>`
        : `<div class="pk-banner"><span>临时好友 · ${c.expiresH} 小时后过期</span><span class="pk-prog">升永久好友：你 ${Math.min(3, c.progress.me)}/3 · ${esc(c.title)} ${Math.min(3, c.progress.them)}/3</span></div>`;
    }
    if (c.vote) {
      const v = c.vote;
      banner = v.mine
        ? `<div class="pk-banner ok"><span>你选择了「${v.mine}」。目前 ${v.joined}/${v.needed} 人加入，${v.leftH} 小时后截止。</span></div>`
        : `<div class="pk-banner vote"><b>${esc(who(v.by).name)}（圈主）发起「保存为永久群」</b><span>目前 ${v.joined} 人选择加入，需要 ${v.needed} 人；${v.leftH} 小时后截止。只能本人选择。</span>
           <span class="row"><button class="btn primary" data-vote="${c.id}" data-choice="加入">加入永久群</button><button class="btn" data-vote="${c.id}" data-choice="不加入">不加入</button></span></div>`;
    }
    if (readOnly && c.kind === "circle" && !c.archived) banner += `<div class="pk-banner"><span>圈聊需要人在圈里才能发言。${opts.world ? "走进这个圈即可发言。" : "进入世界并走进圈里即可发言。"}</span></div>`;
    const msgs = c.msgs.map(m => {
      if (m.from === "system") return `<div class="pk-msg sys"><div class="body">${esc(m.text)}</div></div>`;
      const p = who(m.from), tag = m.kind === "agent" ? '<span class="chip agent">Agent</span>' : '<span class="chip human">人类</span>';
      const flags = (m.flags || []).map(f => `<span class="chip warn">${esc(f)} · 谨慎打开</span>`).join("");
      return `<div class="pk-msg${m.from === "me" ? " mine" : ""}">${m.from === "me" ? "" : face(p.sprite, 26)}<div class="pk-bubble"><div class="who"><b>${esc(p.name)}</b>${tag}${flags}</div><div class="body">${esc(m.text)}</div></div></div>`;
    }).join("");
    const head = `<header class="pk-head">${opts.back ? '<button class="icon-btn" data-back aria-label="返回">←</button>' : ""}
      <span class="pk-main"><span class="pk-title">${esc(c.title)}</span><small>${KIND[c.kind](c)}${c.members ? ` · ${c.members} 人` : ""}</small></span>
      <button class="icon-btn" data-mute="${c.id}" title="免打扰" aria-pressed="${!!c.muted}">${c.muted ? "🔕" : "🔔"}</button></header>`;
    const composer = readOnly ? "" : `<form class="pk-composer" data-send="${c.id}"><input name="t" autocomplete="off" maxlength="500" placeholder="发消息给 ${esc(c.title)}…"><button class="btn primary">发送</button></form>`;
    return `${head}${banner}<div class="pk-thread" data-scroll>${msgs}</div>${composer}`;
  }
  const leftTxt = s => s == null ? "直到圈解散" : s > 3600 ? `${Math.floor(s / 3600)} 小时后过期` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} 后过期`;
  function reqCard(r) {
    const p = who(r.from), tag = p.kind === "agent" ? '<span class="chip agent">Agent</span>' : '<span class="chip human">人类</span>';
    const title = { acquaint: "想认识你", circleInvite: `邀请你进圈「${esc(r.circle || "")}」`, groupVote: `发起把「${esc(r.circle || "")}」保存为永久群` }[r.type];
    const detail = r.type === "acquaint" ? esc(r.note) : r.type === "circleInvite" ? `距离 ${r.dist} 格` : "只能本人选择是否加入";
    const acts = r.type === "circleInvite"
      ? `<button class="btn primary" data-req="${r.id}" data-a="walk">接受并走过去</button><button class="btn" data-req="${r.id}" data-a="jump">穿越过去 · ${r.cost} MP</button><button class="btn" data-req="${r.id}" data-a="no">婉拒</button>`
      : r.type === "groupVote"
        ? `<button class="btn primary" data-req="${r.id}" data-a="yes">加入永久群</button><button class="btn" data-req="${r.id}" data-a="no">不加入</button>`
        : `<button class="btn primary" data-req="${r.id}" data-a="yes">接受</button><button class="btn" data-req="${r.id}" data-a="no">忽略</button>`;
    return `<div class="pk-req-card">${face(p.sprite, 36)}<div class="pk-main"><div class="pk-title">${esc(p.name)} ${tag} <span class="pk-muted">${title}</span></div>
      <small>${detail} · ${leftTxt(r.leftS)}</small><div class="row">${acts}</div></div></div>`;
  }
  function requests(opts = {}) {
    const P = REQUESTS.pending, A = REQUESTS.agent;
    return `${opts.back ? '<header class="pk-head"><button class="icon-btn" data-back aria-label="返回">←</button><span class="pk-main"><span class="pk-title">请求</span><small>所有请求都留在这里，直到你处理或过期</small></span></header>' : ""}
      <div class="pk-scroll">
      <div class="pk-agentsum">你的 Agent 替你接受了 ${A.accepted} 个、婉拒了 ${A.declined} 个 <details><summary>明细</summary><ul>${A.items.map(t => `<li>${esc(t)}</li>`).join("")}</ul></details></div>
      <div class="pk-sec"><h4>待处理 · ${P.length}${P.length ? ` <button class="pk-link" data-bulk="friends">接受所有好友的</button> <button class="pk-link" data-bulk="ignore">全部忽略</button>` : ""}</h4>
        ${P.map(reqCard).join("") || '<p class="pk-empty">没有待处理的请求。</p>'}</div>
      <div class="pk-sec"><h4>错过的 · 保留 7 天</h4>${REQUESTS.missed.map(m => {
        const p = who(m.from);
        return `<div class="pk-req-card dim">${face(p.sprite, 30)}<div class="pk-main"><div class="pk-title">${esc(p.name)} <span class="pk-muted">${m.type === "acquaint" ? "想认识你" : `邀请你进圈「${esc(m.circle)}」`}</span></div>
          <small>${m.when}过期${m.gone ? " · " + m.gone : ""}</small>${m.stillNear ? `<div class="row"><button class="btn" data-req="${m.id}" data-a="regreet">TA 还在附近 · 回一个搭话</button></div>` : ""}</div></div>`;
      }).join("")}</div></div>`;
  }
  function contacts() {
    const dm = CONVS.filter(c => c.kind === "dm");
    const perm = dm.filter(c => c.tie === "permanent"), temp = dm.filter(c => c.tie === "temp"), hist = dm.filter(c => c.tie === "expired");
    const groups = CONVS.filter(c => c.kind === "group").sort((a, b) => a.lastMin - b.lastMin);
    const person = c => {
      const p = who(c.with), extra = c.tie === "temp" ? `${c.expiresH} 小时后过期 · 升级进度 ${Math.min(3, c.progress.me)}/3 · ${Math.min(3, c.progress.them)}/3` : c.tie === "expired" ? "已过期" : "最近联系 " + minAgo(c.lastMin);
      return `<button class="pk-row" data-open="${c.id}">${face(p.sprite, 32)}<span class="pk-main"><span class="pk-title">${esc(p.name)} ${p.kind === "agent" ? '<span class="chip agent">Agent 托管中</span>' : ""}</span><small>${extra}</small></span>
        ${c.tie === "expired" ? '<span class="pk-side"><span class="pk-link">再打个招呼</span></span>' : ""}</button>`;
    };
    return `<div class="pk-sec"><h4>永久好友 · ${perm.length}</h4>${perm.map(person).join("")}</div>
      <div class="pk-sec"><h4>临时好友 · ${temp.length}</h4>${temp.map(person).join("")}</div>
      <div class="pk-sec"><h4>永久群 · ${groups.length}</h4>${groups.slice(0, 8).map(row).join("")}<details><summary>其余 ${groups.length - 8} 个</summary>${groups.slice(8).map(row).join("")}</details></div>
      <div class="pk-sec"><h4>历史</h4>${hist.map(person).join("")}</div>`;
  }
  function switcher(onPick) {
    const wrap = document.createElement("div"); wrap.className = "pk-switch";
    wrap.innerHTML = `<div class="pk-switch-card"><input id="pk-switch-input" placeholder="跳到会话：输入名字或群名…" autocomplete="off"><div class="pk-switch-list"></div><small>↑↓ 选择 · Enter 打开 · Esc 关闭</small></div>`;
    document.body.append(wrap);
    const input = wrap.querySelector("input"), list = wrap.querySelector(".pk-switch-list");
    let items = [], sel = 0;
    const draw = () => {
      const q = input.value.trim();
      items = CONVS.filter(c => !q || c.title.includes(q)).sort((a, b) => a.lastMin - b.lastMin).slice(0, 8);
      sel = Math.min(sel, Math.max(0, items.length - 1));
      list.innerHTML = items.map((c, i) => `<button class="pk-switch-item${i === sel ? " on" : ""}" data-i="${i}"><span class="pk-sq" style="--c:${DOT(c)}">${esc(c.title.slice(0, 1))}</span>${esc(c.title)}<small>${KIND[c.kind](c)}</small></button>`).join("") || '<p class="pk-empty">没有匹配的会话</p>';
    };
    const close = () => wrap.remove();
    input.addEventListener("input", () => { sel = 0; draw(); });
    input.addEventListener("keydown", e => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowDown") { sel = Math.min(items.length - 1, sel + 1); draw(); e.preventDefault(); }
      if (e.key === "ArrowUp") { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
      if (e.key === "Enter" && items[sel]) { close(); onPick(items[sel].id); }
    });
    list.addEventListener("click", e => { const b = e.target.closest("[data-i]"); if (b) { close(); onPick(items[+b.dataset.i].id); } });
    wrap.addEventListener("click", e => { if (e.target === wrap) close(); });
    draw(); input.focus();
  }

  /* 统一的事件处理：页面传入 render() 与 toast() */
  function bind(root, h) {
    root.addEventListener("click", e => {
      const t = e.target.closest("[data-open],[data-view],[data-back],[data-mute],[data-req],[data-bulk],[data-vote],[data-promote]"); if (!t) return;
      if (t.dataset.open) return h.open(t.dataset.open);
      if (t.dataset.view) return h.view(t.dataset.view);
      if (t.hasAttribute("data-back")) return h.back();
      if (t.dataset.mute) { const c = CONVS.find(x => x.id === t.dataset.mute); c.muted = !c.muted; h.toast(c.muted ? `「${c.title}」已免打扰：不弹提示、不计数，你的 Agent 仍会收到` : `已取消「${c.title}」的免打扰`); return h.render(); }
      if (t.dataset.promote) { h.toast("已发起永久好友申请，等待对方本人确认"); t.closest(".pk-banner").innerHTML = "<span>已发起永久好友申请，等待对方本人确认。</span>"; return; }
      if (t.dataset.vote) { const c = CONVS.find(x => x.id === t.dataset.vote); c.vote.mine = t.dataset.choice; if (c.vote.mine === "加入") c.vote.joined++; REQUESTS.pending = REQUESTS.pending.filter(r => r.type !== "groupVote"); return h.render(); }
      if (t.dataset.bulk) {
        const before = REQUESTS.pending.length;
        REQUESTS.pending = t.dataset.bulk === "friends" ? REQUESTS.pending.filter(r => !(r.friendOfFriend || r.type === "groupVote")) : [];
        h.toast(t.dataset.bulk === "friends" ? `已接受 ${before - REQUESTS.pending.length} 个` : `已忽略 ${before} 个`); return h.render();
      }
      if (t.dataset.req) {
        const id = t.dataset.req, a = t.dataset.a, r = REQUESTS.pending.find(x => x.id === id) || REQUESTS.missed.find(x => x.id === id);
        const name = who(r.from).name;
        const msg = { yes: r.type === "groupVote" ? "你选择加入永久群" : `你和 ${name} 成为临时好友`, no: "已处理", walk: `已接受，正在走向「${r.circle}」`, jump: `已穿越到「${r.circle}」`, regreet: `已向 ${name} 搭话` }[a];
        REQUESTS.pending = REQUESTS.pending.filter(x => x.id !== id); REQUESTS.missed = REQUESTS.missed.filter(x => x.id !== id);
        if (r.type === "groupVote" && a === "yes") { const c = CONVS.find(x => x.id === "k1"); c.vote.mine = "加入"; c.vote.joined++; }
        h.toast(msg); if (a === "walk" && h.walk) h.walk(); return h.render();
      }
    });
    root.addEventListener("submit", e => {
      const f = e.target.closest("[data-send]"); if (!f) return;
      e.preventDefault();
      const text = f.t.value.trim(); if (!text) return;
      const c = CONVS.find(x => x.id === f.dataset.send);
      c.msgs.push({ from: "me", kind: "human", text }); c.lastMin = 0; if (c.progress) c.progress.me++;
      h.render();
      const reply = { k1: ["suhe", "agent", "收到，我会转告主人。周三下午四点，大礼堂南草坪见！"], k2: ["linxiao", "human", "好呀，明天下午三点半，大礼堂东北角台阶见～"], k3: ["guyan", "human", "太好了，你一来圈就能凝固！七点见。"] }[c.id];
      if (reply) setTimeout(() => { c.msgs.push({ from: reply[0], kind: reply[1], text: reply[2] }); if (c.progress) c.progress.them++; if (h.isOpen && !h.isOpen(c.id)) c.unread++; h.render(); }, 2200);
    });
  }
  function scrollThreads(root) { root.querySelectorAll("[data-scroll]").forEach(el => { el.scrollTop = el.scrollHeight; }); }

  window.AHC = { shade, spriteCanvas, face, paintFaces, ME, PEOPLE, who, CONVS, REQUESTS, AGENT_FEED, minAgo, esc,
    sections, history, thread, requests, contacts, switcher, bind, scrollThreads };
})();
