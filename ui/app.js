/* 提示词轮盘 · 前端逻辑
 * 有 Tauri 时走 invoke；在普通浏览器里用 localStorage 兜底，方便单独预览视觉。
 */

const T = window.__TAURI__;
const hasTauri = !!(T && T.core && T.core.invoke);
const invoke = hasTauri ? T.core.invoke : null;

/* 几何：整体按窗口边长等比缩放，改尺寸时只需要换 W */
const G = { W: 560, CX: 280, CY: 280, R_HUB: 58, PLATE: 256, R_MAX: 250 };

function applyGeometry(winSize, winBox) {
  const W = Math.round(winSize || 560);
  // WIN 是窗口/舞台的边长，W 只用于轮盘本身（面板打开时窗口更大，轮盘仍按真实尺寸画）
  const WIN = Math.round(winBox || W);
  G.W = W;
  G.CX = W / 2;
  G.CY = W / 2;
  G.R_HUB = Math.round(W * 0.1035);
  G.PLATE = Math.round(W * 0.458);
  G.R_MAX = Math.round(W * 0.4465);

  const root = document.documentElement.style;
  root.setProperty('--w', W + 'px');
  root.setProperty('--win', WIN + 'px');
  root.setProperty('--hub', G.R_HUB * 2 + 'px');

  const wheel = document.getElementById('wheel');
  if (wheel) wheel.setAttribute('viewBox', `0 0 ${W} ${W}`);

  const cx = G.CX;
  [['plate', G.PLATE], ['glowC', G.PLATE], ['sheenC', G.PLATE], ['edgeC', G.PLATE], ['rimC', G.PLATE - 0.6]]
    .forEach(([id, r]) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.setAttribute('cx', String(cx));
      el.setAttribute('cy', String(cx));
      el.setAttribute('r', String(r));
    });
}

const FONT = '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif';

const S = {
  data: null,
  file: '',
  groupId: null,
  focusGroup: null,
  fan: false,
  hoverId: null,
  editing: null,
  editingGroupId: null,
  pending: null,
  confirmFn: null,
  manageGroup: null,
  editGroupId: null,
  afterEditor: null,
  busy: false,
  busyAt: 0,
  coolUntil: 0,
  panelOpen: false,
  shownAt: 0,
  saveTimer: null,
  sizeTimer: null
};

const $ = (id) => document.getElementById(id);
const svgNS = 'http://www.w3.org/2000/svg';

/* ---------------- 兜底数据（仅浏览器预览用） ---------------- */

const FALLBACK = {
  version: 1,
  settings: {
    opacity: 0.72,
    autopaste: true,
    showAtCursor: true,
    hideOnBlur: true,
    hotkey: 'Control+Shift+Space'
  },
  groups: [
    {
      id: 'g_write',
      name: '写作',
      color: '#7c9cff',
      items: [
        { id: 'i1', title: '润色', body: '请帮我润色下面这段文字，保持原意，让表达更简洁、书面、有力，并指出你改动的地方：\n\n' },
        { id: 'i2', title: '扩写', body: '请把下面这段话扩写成 3 段，保留原有信息量，补充具体的例子与细节，不要加入我没有提供的事实：\n\n' },
        { id: 'i3', title: '缩写', body: '请把下面这段内容压缩到原来的三分之一，保留关键结论与数字，删掉铺垫和重复：\n\n' },
        { id: 'i4', title: '译英', body: 'Translate the following Chinese into natural, idiomatic English. Keep technical terms accurate. Only output the translation:\n\n' },
        { id: 'i5', title: '起标题', body: '为下面这篇内容起 8 个标题，要求：一个克制理性、一个带冲突感、一个具体数字式、一个提问式，其余自由发挥。不要标题党：\n\n' }
      ]
    },
    {
      id: 'g_code',
      name: '代码',
      color: '#59d3b0',
      items: [
        { id: 'i6', title: '读代码', body: '请逐段解释这段代码在做什么，指出它的输入、输出、副作用和潜在的坑。用中文，不要复述语法：\n\n' },
        { id: 'i7', title: '找 Bug', body: '请找出这段代码里的 bug 和边界条件问题，按严重程度排序，每条给出触发条件和修复写法：\n\n' },
        { id: 'i8', title: '重构', body: '请重构这段代码，目标是可读性和可测试性。保持对外行为完全一致，说明你做了什么改动、为什么：\n\n' },
        { id: 'i9', title: '写正则', body: '帮我写一个正则表达式，需求是：{需求}\n\n请同时给出：正则本身、逐部分解释、3 个匹配样例、3 个不该匹配的样例。' }
      ]
    },
    {
      id: 'g_daily',
      name: '日常',
      color: '#f2a65a',
      items: [
        { id: 'i10', title: '写邮件', body: '帮我写一封邮件。收件人：{收件人}\n目的：{目的}\n语气要求：简洁、专业、不客套。控制在 120 字以内。' },
        { id: 'i11', title: '会议纪要', body: '把下面的会议记录整理成纪要，结构为：结论 / 待办（含负责人和截止时间）/ 待定问题。没有提到的不要编：\n\n' },
        { id: 'i12', title: '拆任务', body: '把下面这件事拆成可执行的步骤清单，每步控制在 30 分钟内能完成，标出依赖关系和最容易卡住的一步：\n\n' }
      ]
    }
  ]
};

/* ---------------- 几何 ---------------- */

const rad = (d) => (d * Math.PI) / 180;
const polar = (r, a) => [G.CX + r * Math.cos(rad(a)), G.CY + r * Math.sin(rad(a))];
const round = (n) => Math.round(n * 100) / 100;

function sectorPath(r0, r1, a0, a1) {
  const large = a1 - a0 > 180 ? 1 : 0;
  const [x0, y0] = polar(r1, a0);
  const [x1, y1] = polar(r1, a1);
  const [x2, y2] = polar(r0, a1);
  const [x3, y3] = polar(r0, a0);
  return `M${round(x0)},${round(y0)}A${r1},${r1} 0 ${large} 1 ${round(x1)},${round(y1)}L${round(x2)},${round(y2)}A${r0},${r0} 0 ${large} 0 ${round(x3)},${round(y3)}Z`;
}

function fullRingPath(r0, r1) {
  const [ax, ay] = polar(r1, -90);
  const [bx, by] = polar(r1, 90);
  const [cx2, cy2] = polar(r0, -90);
  const [dx, dy] = polar(r0, 90);
  return `M${round(ax)},${round(ay)}A${r1},${r1} 0 1 1 ${round(bx)},${round(by)}A${r1},${r1} 0 1 1 ${round(ax)},${round(ay)}M${round(cx2)},${round(cy2)}A${r0},${r0} 0 1 0 ${round(dx)},${round(dy)}A${r0},${r0} 0 1 0 ${round(cx2)},${round(cy2)}Z`;
}

const mctx = document.createElement('canvas').getContext('2d');

function fit(text, maxW, size, weight = 400) {
  mctx.font = `${weight} ${size}px ${FONT}`;
  if (mctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 1 && mctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

function hexToRgba(hex, a) {
  const h = (hex || '#7c9cff').replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(v, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

const uid = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

/* ---------------- 数据 ---------------- */

function currentGroup() {
  return S.data.groups.find((g) => g.id === S.groupId) || S.data.groups[0];
}

function groupOf(item) {
  return S.data.groups.find((g) => g.items.some((i) => i.id === item.id));
}

function currentSize() {
  const n = Math.round(Number((S.data && S.data.settings && S.data.settings.size) || 560));
  return Math.min(860, Math.max(360, n));
}

/** 把尺寸滑条同步到当前值（只做 UI，不绑事件） */
function syncSizeUI() {
  const cur = currentSize();
  const r = $('st-size');
  if (r) r.value = String(cur);
  const v = $('st-size-v');
  if (v) v.textContent = String(cur);
}

/* ---------------- 面板模式 ----------------
 * 轮盘越小，窗口越小，设置卡片会被挤得没法用。
 * 所以只要有任何卡片弹出来，就把窗口撑到至少 PANEL_MIN，并把轮盘先藏起来；
 * 卡片关掉再缩回轮盘尺寸。
 */
const PANEL_MIN = 660;

function openPanel() {
  if (S.panelOpen) return;
  S.panelOpen = true;
  // 设置面板固定这个大小，不随轮盘尺寸变化
  const w = PANEL_MIN;
  applyGeometry(currentSize(), w);
  document.body.classList.add('panel');
  if (S.data) render();
  resizeWindow(w);
}

function closePanel() {
  if (!S.panelOpen) return;
  S.panelOpen = false;
  document.body.classList.remove('panel');
  applyGeometry(currentSize());
  if (S.data) render();
  resizeWindow(currentSize());
}

/** 窗口改尺寸做了防抖：拖滑条时会连续触发，太频繁 WebView 会卡 */
let winSizeTimer = null;

function resizeWindow(size) {
  if (!hasTauri) return;
  clearTimeout(winSizeTimer);
  winSizeTimer = setTimeout(() => {
    invoke('set_wheel_size', { size }).catch(() => {});
  }, 70);
}

function applyPlate() {
  const op = Number(S.data.settings.opacity ?? 0.72);
  $('plate').setAttribute('fill', `rgba(11,12,17,${op})`);
}

function saveNow() {
  if (!hasTauri) {
    localStorage.setItem('promptwheel', JSON.stringify(S.data));
    return Promise.resolve({ ok: true });
  }
  return invoke('save_data', { data: S.data }).catch((e) => ({ ok: false, error: String(e) }));
}

function saveDebounced() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(() => saveNow(), 260);
}

/* ---------------- 渲染 ---------------- */

const FAN_MIN_STEP = 23; // 散开模式下，每个条目至少要占的角度

function render() {
  const layer = $('sectors');
  layer.textContent = '';
  if (!S.data || !S.data.groups.length) return;

  const groups = S.data.groups;
  const focus = groups.length > 1 && !!S.focusGroup && groups.some((g) => g.id === S.focusGroup);
  S.fan = groups.length > 1 && !focus;

  const gR0 = G.R_HUB + 6;

  // 只有一个分组：没有内圈，整圈铺开
  if (groups.length < 2) {
    const g = groups[0];
    const items = g.items || [];
    if (items.length) {
      drawBand({ kind: 'item', r0: gR0, color: g.color, gid: g.id, nodes: items }, -90, 360);
    } else {
      drawSlot(gR0, G.R_MAX, -90, 270, g.color || '#7c9cff', '＋', () => openEditor(null));
    }
    updateHub(null, items.length, g);
    return;
  }

  const bandAvail = G.R_MAX - gR0;
  const groupH = Math.max(34, Math.round((bandAvail - 6) * (focus ? 0.30 : 0.40)));
  const gRing = { kind: 'group', r0: gR0, r1: gR0 + groupH };
  const itemStart = gRing.r1 + 6;

  if (!focus) {
    drawFan(gRing, itemStart, groups);
    const total = groups.reduce((n, g) => n + (g.items || []).length, 0);
    updateHub(null, total, null);
    return;
  }

  const g = groups.find((x) => x.id === S.focusGroup);
  const items = g.items || [];
  drawRing({ ...gRing, nodes: groups });
  if (items.length) {
    drawBand({ kind: 'item', r0: itemStart, color: g.color, gid: g.id, nodes: items }, -90, 360);
  } else {
    drawSlot(itemStart, G.R_MAX, -90, 270, g.color || '#7c9cff', '＋', () => openEditor(null));
  }
  updateHub(null, items.length, g);
}

/** 散开模式：每个分组的条目就排在它自己的角度区间里，全部同时可见 */
function drawFan(gRing, itemStart, groups) {
  const gap = 6;
  const avail = G.R_MAX - itemStart;
  const minH = Math.max(40, G.W * 0.072);
  const maxRows = Math.max(1, Math.min(3, Math.floor((avail + gap) / (minH + gap))));

  // 按条目数分配角度：条目多的组宽一点，但上下都封顶，
  // 免得某一组把整圈吃掉（吃不下时会出现「＋N」，点开看全部）
  const weights = groups.map((g) => Math.min(9, Math.max(2, (g.items || []).length)));
  const sum = weights.reduce((a, b) => a + b, 0);
  let acc = -90;

  // 先在整个扇区铺一层透明楔形：分组之间的缝、行与行之间的空隙也算这一组的，
  // 免得差一两个像素没点中，看起来像「点了没反应」
  {
    let a = -90;
    groups.forEach((g, gi) => {
      const span = (weights[gi] / sum) * 360;
      const p = document.createElementNS(svgNS, 'path');
      p.setAttribute('d', sectorPath(gRing.r0, G.R_MAX, a, a + span));
      p.setAttribute('fill', 'rgba(0,0,0,0.001)');
      p.setAttribute('stroke', 'none');
      p.style.cursor = 'pointer';
      p.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onGroupClick(g.id);
      });
      $('sectors').appendChild(p);
      a += span;
    });
  }

  groups.forEach((g, gi) => {
    const span = (weights[gi] / sum) * 360;
    const a0 = acc;
    const a1 = acc + span;
    acc = a1;
    const color = g.color || '#7c9cff';

    drawNode({ ...gRing, nodes: groups }, g, a0 + 2.4, a1 - 2.4);

    const items = g.items || [];
    if (!items.length) {
      drawSlot(itemStart, G.R_MAX, a0 + 2.4, a1 - 2.4, color, '＋', () => {
        S.groupId = g.id;
        openEditor(null);
      });
      return;
    }

    const perRow = Math.max(1, Math.floor((span - 4.8) / FAN_MIN_STEP));
    const cap = perRow * maxRows;
    const shown = items.length > cap ? Math.max(1, cap - 1) : items.length;

    const inner0 = a0 + 2.4;
    const innerSpan = span - 4.8;
    const tokens = items.slice(0, shown).map((it) => ({ item: it }));
    if (items.length > shown) tokens.push({ more: items.length - shown });

    const useRows = Math.min(maxRows, Math.max(1, Math.ceil(tokens.length / perRow)));
    const rowH = (avail - gap * (useRows - 1)) / useRows;
    const per = Math.ceil(tokens.length / useRows);
    const stepA = innerSpan / per;

    tokens.forEach((tk, i) => {
      const row = Math.floor(i / per);
      if (row >= useRows) return;
      const r0 = itemStart + row * (rowH + gap);
      const r1 = r0 + rowH;
      const b0 = inner0 + (i % per) * stepA + 0.8;
      const b1 = inner0 + ((i % per) + 1) * stepA - 0.8;
      if (tk.item) {
        drawNode({ kind: 'item', r0, r1, nodes: items, color, gid: g.id }, tk.item, b0, b1);
      } else {
        drawSlot(r0, r1, b0, b1, color, '＋' + tk.more, () => enterFocus(g.id));
      }
    });
  });
}

/** 一条环形带：从 from 起、占 span 度，条目按行铺开 */
function drawBand(ring, from, span) {
  const n = ring.nodes.length;
  if (!n) return;
  const gap = 6;
  const avail = G.R_MAX - ring.r0;
  const minH = Math.max(40, G.W * 0.072);
  const rows = Math.max(1, Math.min(3, Math.floor((avail + gap) / (minH + gap))));
  const perRow = Math.max(1, Math.floor(span / FAN_MIN_STEP));
  const useRows = Math.min(rows, Math.max(1, Math.ceil(n / perRow)));
  const rowH = (avail - gap * (useRows - 1)) / useRows;
  const per = Math.ceil(n / useRows);
  const stepA = span / per;

  for (let r = 0; r < useRows; r++) {
    const slice = ring.nodes.slice(r * per, (r + 1) * per);
    if (!slice.length) break;
    const r0 = ring.r0 + r * (rowH + gap);
    slice.forEach((node, i) => {
      drawNode({ ...ring, r0, r1: r0 + rowH }, node, from + i * stepA + 1, from + (i + 1) * stepA - 1);
    });
  }
}

/** 虚线占位楔子：空分组 / 更多条目 */
function drawSlot(r0, r1, a0, a1, color, text, onClick) {
  const g = document.createElementNS(svgNS, 'g');
  g.setAttribute('class', 'node slot');
  const p = document.createElementNS(svgNS, 'path');
  p.setAttribute('d', sectorPath(r0, r1, a0, a1));
  p.setAttribute('fill', hexToRgba(color, 0.05));
  p.setAttribute('stroke', hexToRgba(color, 0.32));
  p.setAttribute('stroke-width', '1');
  p.setAttribute('stroke-dasharray', '4 4');

  const t = document.createElementNS(svgNS, 'text');
  const [tx, ty] = polar((r0 + r1) / 2, (a0 + a1) / 2);
  t.setAttribute('x', round(tx));
  t.setAttribute('y', round(ty));
  t.setAttribute('class', 'slot-t');
  t.setAttribute('font-size', String(Math.max(10.5, Math.min(12.5, G.W * 0.0205))));
  t.setAttribute('text-anchor', 'middle');
  t.setAttribute('dominant-baseline', 'middle');
  t.setAttribute('fill', hexToRgba(color, 0.88));
  t.textContent = text;

  g.append(p, t);
  g.addEventListener('pointerenter', () => p.setAttribute('fill', hexToRgba(color, 0.15)));
  g.addEventListener('pointerleave', () => p.setAttribute('fill', hexToRgba(color, 0.05)));
  g.addEventListener('click', (ev) => {
    ev.stopPropagation();
    onClick();
  });
  $('sectors').appendChild(g);
}

function drawRing(ring) {
  const n = ring.nodes.length;
  const isGroup = ring.kind === 'group';
  const gapDeg = n <= 1 ? 0 : isGroup ? 2.6 : 1.8;
  const step = 360 / n;

  ring.nodes.forEach((node, i) => {
    drawNode(ring, node, -90 + i * step + gapDeg / 2, -90 + (i + 1) * step - gapDeg / 2);
  });
}

function drawNode(ring, node, a0, a1) {
  const isGroup = ring.kind === 'group';
  const span = a1 - a0;
  const active = isGroup && !S.fan && node.id === S.groupId;
  const color = isGroup ? node.color || '#7c9cff' : ring.color || (currentGroup() || {}).color || '#7c9cff';

  const g = document.createElementNS(svgNS, 'g');
  g.setAttribute('class', 'node');
  g.dataset.kind = isGroup ? 'group' : 'item';
  g.dataset.id = node.id;
  if (!isGroup && ring.gid) g.dataset.group = ring.gid;

  const p = document.createElementNS(svgNS, 'path');
  p.setAttribute('class', 'sec');
  p.setAttribute('d', span >= 358 ? fullRingPath(ring.r0, ring.r1) : sectorPath(ring.r0, ring.r1, a0, a1));
  const baseFill = isGroup
    ? active
      ? hexToRgba(color, 0.18)
      : S.fan
        ? hexToRgba(color, 0.09)
        : 'rgba(255,255,255,0.075)'
    : hexToRgba(color, 0.055);
  p.setAttribute('fill', baseFill);
  p.setAttribute('fill-rule', 'evenodd');
  p.setAttribute(
    'stroke',
    isGroup ? hexToRgba(color, active ? 0.5 : S.fan ? 0.24 : 0.16) : hexToRgba(color, 0.16)
  );
  p.setAttribute('stroke-width', '1');
  g.appendChild(p);

  const mid = (a0 + a1) / 2;
  const midR = (ring.r0 + ring.r1) / 2;
  // 文字限制在本扇区在中半径处的弧宽内，并居中放置，
  // 否则左半边的字会从扇区中心往右排、压到隔壁扇区
  const arc = 2 * Math.PI * midR * (span / 360) * 0.86;
  const maxW = Math.max(30, Math.min(arc, 132));
  const size = Math.max(10.5, Math.min(13, Math.round(G.W * 0.0225 + 1))) - (isGroup ? 0.5 : 0);

  const lab = document.createElementNS(svgNS, 'g');
  lab.setAttribute('class', 'label');
  const text = document.createElementNS(svgNS, 'text');
  const [tx, ty] = polar(midR, mid);
  text.setAttribute('x', round(tx));
  text.setAttribute('y', round(ty));
  text.setAttribute('text-anchor', 'middle');
  text.setAttribute('dominant-baseline', 'middle');
  text.setAttribute('font-size', String(size));
  text.setAttribute('font-weight', isGroup && active ? '600' : '400');
  text.setAttribute('fill', isGroup ? (active ? '#ffffff' : 'rgba(255,255,255,0.82)') : 'rgba(240,243,250,0.95)');
  text.textContent = fit(String(node.title || node.name || ''), maxW, size);
  lab.appendChild(text);
  g.appendChild(lab);

  if (!isGroup) {
    const [dx, dy] = polar(ring.r1 - 11, mid);
    const del = document.createElementNS(svgNS, 'g');
    del.setAttribute('class', 'del');
    del.setAttribute('transform', `translate(${round(dx)},${round(dy)})`);
    const c = document.createElementNS(svgNS, 'circle');
    c.setAttribute('r', '11');
    c.setAttribute('fill', 'rgba(255,255,255,0.14)');
    c.setAttribute('stroke', 'rgba(255,255,255,0.22)');
    c.setAttribute('stroke-width', '1');
    const x1 = document.createElementNS(svgNS, 'path');
    x1.setAttribute('d', 'M-3.6,-3.6L3.6,3.6M3.6,-3.6L-3.6,3.6');
    x1.setAttribute('stroke', 'rgba(255,255,255,0.95)');
    x1.setAttribute('stroke-width', '1.6');
    x1.setAttribute('stroke-linecap', 'round');
    x1.setAttribute('fill', 'none');
    del.append(c, x1);
    del.addEventListener('click', (ev) => {
      ev.stopPropagation();
      askDelete(node);
    });
    g.appendChild(del);
  }

  g.addEventListener('pointerenter', () => setHot(g, ring, node, true));
  g.addEventListener('pointerleave', () => setHot(g, ring, node, false));
  g.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (isGroup) {
      onGroupClick(node.id);
    } else {
      pick(node);
    }
  });
  g.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (isGroup) openGroupEditor(node.id);
    else openEditor(node);
  });

  g.__path = p;
  g.__baseFill = baseFill;
  g.__baseStroke = p.getAttribute('stroke');
  g.__color = color;
  g.__node = node;
  g.__ring = ring;
  $('sectors').appendChild(g);
}

function setHot(g, ring, node, on) {
  const p = g.__path;
  if (on) {
    g.classList.add('hot');
    p.setAttribute('fill', hexToRgba(g.__color, ring.kind === 'group' ? 0.24 : 0.17));
    p.setAttribute('stroke', hexToRgba(g.__color, 0.55));
    S.hoverId = node.id;
    if (ring.kind === 'group') {
      hideTip();
      $('hub-name').textContent = node.name;
      $('hub-meta').textContent = node.items.length + ' 条';
      $('hub-hint').textContent = S.fan ? '点开看全部' : S.groupId === node.id ? '点一下收回' : '切到这组';
      tintGroup(node.id, true);
    } else {
      $('hub-name').textContent = node.title;
      $('hub-meta').textContent = '左键复制';
      $('hub-hint').textContent = '右键编辑';
      clearTimeout(S.tipTimer);
      S.tipTimer = setTimeout(() => {
        if (S.hoverId === node.id) showTip(node, g.__color);
      }, 130);
    }
  } else {
    g.classList.remove('hot');
    p.setAttribute('fill', g.__baseFill);
    p.setAttribute('stroke', g.__baseStroke);
    if (S.hoverId === node.id) S.hoverId = null;
    clearTimeout(S.tipTimer);
    hideTip();
    if (ring.kind === 'group') tintGroup(node.id, false);
    refreshHub();
  }
}

/** 悬停分组时，把它名下的条目一起点亮 */
function tintGroup(gid, on) {
  if (!S.fan) return;
  $('sectors')
    .querySelectorAll('.node[data-kind="item"]')
    .forEach((el) => {
      if (el.dataset.group !== gid) return;
      const path = el.querySelector('.sec');
      if (!path) return;
      const color = el.__color || '#7c9cff';
      path.setAttribute('fill', on ? hexToRgba(color, 0.16) : hexToRgba(color, 0.055));
      path.setAttribute('stroke', hexToRgba(color, on ? 0.4 : 0.16));
    });
}

function refreshHub() {
  if (S.fan) {
    const total = S.data.groups.reduce((n, g) => n + (g.items || []).length, 0);
    updateHub(null, total, null);
    return;
  }
  if (S.focusGroup) {
    const g = currentGroup();
    updateHub(null, ((g && g.items) || []).length, g);
    return;
  }
  const g = S.data.groups[0];
  updateHub(null, ((g && g.items) || []).length, g);
}

function updateHub(item, count, group) {
  if (group) {
    $('hub-name').textContent = group.name;
    $('hub-meta').textContent = count + ' 条';
    $('hub-hint').textContent = S.fan ? '点内圈展开' : '点中心收回';
  } else {
    $('hub-name').textContent = '提示词';
    $('hub-meta').textContent = count + ' 条';
    $('hub-hint').textContent = count ? '左键复制' : '点右上角 ＋ 添加';
  }
}

/* ---------------- 浮层 ---------------- */

function showTip(node, color) {
  const tip = $('tip');
  tip.textContent = '';
  const h = document.createElement('div');
  h.className = 'tip-h';
  const dot = document.createElement('i');
  dot.style.background = color;
  h.append(dot, document.createTextNode(node.title));
  const body = document.createElement('div');
  body.textContent = (node.body || '').trim() || '（正文为空）';
  tip.append(h, body);
  tip.classList.remove('hidden');
}

function hideTip() {
  $('tip').classList.add('hidden');
}

function positionTip(x, y) {
  const tip = $('tip');
  if (tip.classList.contains('hidden')) return;
  const r = tip.getBoundingClientRect();
  let left = x + 18;
  let top = y + 16;
  if (left + r.width > G.W - 10) left = x - r.width - 18;
  if (top + r.height > G.W - 24) top = y - r.height - 16;
  tip.style.left = Math.max(8, left) + 'px';
  tip.style.top = Math.max(8, top) + 'px';
}

/* ---------------- 选择 / 粘贴 ---------------- */

async function pick(item) {
  // 连点两下别粘两遍；但如果上一次卡住了（剪贴板被别的程序占着），2 秒后强制放行，
  // 否则整个轮盘会永远点不动
  if (S.busy) {
    if (Date.now() - (S.busyAt || 0) < 2000) return;
    S.busy = false;
  }
  if (Date.now() < (S.coolUntil || 0)) return;
  // 正文原样贴出去，不再弹「填变量」
  await deliver(item.body || '');
}

async function deliver(text) {
  S.busy = true;
  S.busyAt = Date.now();
  const autopaste = S.data.settings.autopaste !== false;
  try {
    if (hasTauri) {
      // 剪贴板被占用时写剪贴板会卡住，这里兜个超时，别让界面一直冻着
      await Promise.race([
        invoke('paste_text', { text, autopaste }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('剪贴板无响应')), 2000))
      ]);
    } else {
      try {
        await navigator.clipboard.writeText(text);
      } catch (e) {
        /* ignore */
      }
      toast('（浏览器预览）已复制');
    }
  } catch (e) {
    toast('复制失败：' + e);
  }
  closeSheets();
  hideTip();
  S.busy = false;
  S.coolUntil = Date.now() + 450;
}

/* ---------------- 增删改 ---------------- */

function fillGroupSelect(selected) {
  const sel = $('ed-group');
  sel.textContent = '';
  S.data.groups.forEach((g) => {
    const o = document.createElement('option');
    o.value = g.id;
    o.textContent = g.name;
    if (g.id === selected) o.selected = true;
    sel.appendChild(o);
  });
}

function openEditor(item) {
  S.editing = item || null;
  S.editingGroupId = item ? (groupOf(item) || {}).id : S.groupId;
  $('ed-head').textContent = item ? '编辑提示词' : '新建提示词';
  $('ed-title').value = item ? item.title : '';
  $('ed-body').value = item ? item.body : '';
  fillGroupSelect(S.editingGroupId);
  show('editor');
  setTimeout(() => (item ? $('ed-body') : $('ed-title')).focus(), 40);
}

async function saveEditor() {
  const body = $('ed-body').value.trim();
  const rawTitle = $('ed-title').value.trim();
  const gid = $('ed-group').value;
  if (!body) {
    toast('正文不能为空');
    return;
  }
  const title = rawTitle || body.replace(/\s+/g, ' ').slice(0, 6);
  const target = S.data.groups.find((g) => g.id === gid) || S.data.groups[0];

  if (S.editing) {
    const old = groupOf(S.editing);
    S.editing.title = title;
    S.editing.body = body;
    if (old && old.id !== target.id) {
      old.items = old.items.filter((i) => i.id !== S.editing.id);
      target.items.push(S.editing);
    }
  } else {
    target.items.push({ id: uid(), title, body });
  }

  S.groupId = target.id;
  await saveNow();
  const back = isOpen('manage') || S.afterEditor === 'manage';
  S.afterEditor = null;
  closeSheets();
  render();
  toast('已保存');
  S.editing = null;
  if (back) openManage();
}

function askConfirm(text, okText, fn) {
  S.confirmFn = fn;
  $('cf-text').textContent = text;
  $('cf-ok').textContent = okText || '删除';
  show('confirm');
}

function askDelete(item) {
  askConfirm(`「${item.title}」删除后不可恢复。`, '删除', async () => {
    const g = groupOf(item);
    if (g) g.items = g.items.filter((i) => i.id !== item.id);
    await saveNow();
    render();
    toast('已删除');
  });
}

async function doDelete() {
  const fn = S.confirmFn;
  S.confirmFn = null;
  const back = isOpen('manage');
  closeSheets();
  if (fn) await fn();
  if (back) openManage();
}

function enterFocus(id) {
  if (!S.data || S.data.groups.length < 2) return;
  S.focusGroup = id;
  S.groupId = id;
  hideTip();
  S.hoverId = null;
  render();
  try {
    localStorage.setItem('lastGroup', id);
  } catch (e) {
    /* ignore */
  }
}

function exitFocus() {
  if (!S.focusGroup) return;
  S.focusGroup = null;
  hideTip();
  S.hoverId = null;
  render();
}

/** 散开时点内圈 = 展开这一组；展开时点当前组 = 收回；点别的组 = 换一组 */
function onGroupClick(id) {
  if (S.fan) enterFocus(id);
  else if (S.groupId === id) exitFocus();
  else enterFocus(id);
}

/* ---------------- 设置 ---------------- */

function openSettings() {
  const st = S.data.settings;
  const pct = Math.round(Number(st.opacity ?? 0.72) * 100);
  $('st-opacity').value = String(pct);
  $('st-opacity-v').textContent = pct + '%';
  $('st-autopaste').checked = st.autopaste !== false;
  $('st-cursor').checked = st.showAtCursor !== false;
  $('st-blur').checked = st.hideOnBlur !== false;
  $('st-top').checked = st.alwaysTop !== false;
  $('st-auto').checked = !!st.autostart;
  syncHotkeyPicker();
  $('st-file').textContent = S.file || '（浏览器预览无数据文件）';
  syncSizeUI();
  show('settings');
}

const DEFAULT_HOTKEY = 'Control+Shift+Space';

const MOD_LABEL = { Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Super: 'Win' };
const MOD_ORDER = ['Control', 'Alt', 'Shift', 'Super'];

/** 主键候选（Tauri 的 accelerator 认的是 Code 名） */
const HK_KEYS = [];
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c) => HK_KEYS.push(['Key' + c, c]));
for (let i = 0; i <= 9; i++) HK_KEYS.push(['Digit' + i, String(i)]);
for (let i = 1; i <= 12; i++) HK_KEYS.push(['F' + i, 'F' + i]);
HK_KEYS.push(
  ['Space', 'Space'],
  ['Enter', 'Enter'],
  ['Tab', 'Tab'],
  ['Backquote', '`'],
  ['Minus', '-'],
  ['Equal', '='],
  ['BracketLeft', '['],
  ['BracketRight', ']'],
  ['Backslash', '\\'],
  ['Semicolon', ';'],
  ['Quote', "'"],
  ['Comma', ','],
  ['Period', '.'],
  ['Slash', '/'],
  ['ArrowUp', '↑'],
  ['ArrowDown', '↓'],
  ['ArrowLeft', '←'],
  ['ArrowRight', '→'],
  ['Insert', 'Insert'],
  ['Delete', 'Delete'],
  ['Home', 'Home'],
  ['End', 'End'],
  ['PageUp', 'PgUp'],
  ['PageDown', 'PgDn']
);

function keyLabel(k) {
  const f = HK_KEYS.find((x) => x[0] === k);
  return f ? f[1] : k;
}

function splitAccel(acc) {
  const parts = String(acc || DEFAULT_HOTKEY).split('+');
  const mods = parts.filter((p) => MOD_LABEL[p]);
  const key = parts.find((p) => !MOD_LABEL[p]) || 'Space';
  return { mods, key };
}

function prettyHotkey(acc) {
  const { mods, key } = splitAccel(acc);
  return mods.map((m) => MOD_LABEL[m]).concat(keyLabel(key)).join(' + ');
}

function refreshHotkeyLabel() {
  $('hk-text').textContent = prettyHotkey(S.data.settings.hotkey || DEFAULT_HOTKEY);
}

/** 一次性把下拉填满 */
function initHotkeyPicker() {
  const sel = $('hk-key');
  if (!sel) return;
  sel.innerHTML = '';
  HK_KEYS.forEach(([code, label]) => {
    const o = document.createElement('option');
    o.value = code;
    o.textContent = label;
    sel.appendChild(o);
  });
  syncHotkeyPicker();
}

/** 把当前设置回填到按钮/下拉上 */
function syncHotkeyPicker() {
  const { mods, key } = splitAccel(S.data.settings.hotkey || DEFAULT_HOTKEY);
  document.querySelectorAll('#hk-mods button').forEach((b) => {
    b.classList.toggle('on', mods.includes(b.dataset.mod));
  });
  const sel = $('hk-key');
  if (!sel) return;
  if (![...sel.options].some((o) => o.value === key)) {
    const o = document.createElement('option');
    o.value = key;
    o.textContent = keyLabel(key);
    sel.appendChild(o);
  }
  sel.value = key;
  refreshHotkeyLabel();
}

/** 组合当前选择并注册 */
async function applyHotkeyPicker() {
  const mods = MOD_ORDER.filter((m) => {
    const b = document.querySelector(`#hk-mods button[data-mod="${m}"]`);
    return b && b.classList.contains('on');
  });
  if (!mods.length) {
    toast('至少勾一个修饰键（Ctrl / Alt / Shift / Win）');
    syncHotkeyPicker();
    return;
  }
  const acc = mods.concat($('hk-key').value || 'Space').join('+');
  const ok = await commitHotkey(acc);
  if (!ok) syncHotkeyPicker();
}

async function commitHotkey(acc) {
  if (!hasTauri) {
    S.data.settings.hotkey = acc;
    refreshHotkeyLabel();
    return true;
  }
  const res = await invoke('set_hotkey', { accelerator: acc }).catch((e) => ({ ok: false, error: String(e) }));
  if (res && res.ok) {
    S.data.settings.hotkey = acc;
    saveNow();
    refreshHotkeyLabel();
    toast('已生效：' + prettyHotkey(acc));
    return true;
  }
  toast('注册失败：' + ((res && res.error) || '这个组合被别的软件占用了'));
  return false;
}

/* ---------------- 卡片显隐 ---------------- */

function show(id) {
  closeSheets(id);
  $(id).classList.remove('hidden');
  openPanel();
}

function closeSheets(except) {
  ['editor', 'confirm', 'settings', 'manage', 'gedit'].forEach((id) => {
    if (id !== except) $(id).classList.add('hidden');
  });
  if (!except && !anySheetOpen()) closePanel();
}

function anySheetOpen() {
  return ['editor', 'confirm', 'settings', 'manage', 'gedit'].some((id) => !$(id).classList.contains('hidden'));
}

/* ---------------- 提示 ---------------- */

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1500);
}

/* ---------------- 事件绑定 ---------------- */

function bind() {
  // 整个窗口禁用浏览器的默认右键菜单（不然会冒出「保存/打印」这类系统菜单）
  document.addEventListener('contextmenu', (e) => e.preventDefault(), true);

  $('btn-add').addEventListener('click', () => openEditor(null));
  $('btn-settings').addEventListener('click', openSettings);
  $('btn-hide').addEventListener('click', () => invoke('hide_wheel').catch(() => {}));

  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeSheets()));
  $('ed-save').addEventListener('click', saveEditor);
  $('cf-ok').addEventListener('click', doDelete);
  $('st-open').addEventListener('click', () => invoke('open_data_file').catch(() => {}));
  bindHubDrag();
  initHotkeyPicker();

  $('st-opacity').addEventListener('input', (e) => {
    const pct = Number(e.target.value);
    S.data.settings.opacity = pct / 100;
    $('st-opacity-v').textContent = pct + '%';
    applyPlate();
    saveDebounced();
  });
  $('st-autopaste').addEventListener('change', (e) => {
    S.data.settings.autopaste = e.target.checked;
    saveDebounced();
  });
  $('st-cursor').addEventListener('change', (e) => {
    S.data.settings.showAtCursor = e.target.checked;
    saveDebounced();
  });
  $('st-blur').addEventListener('change', (e) => {
    S.data.settings.hideOnBlur = e.target.checked;
    saveDebounced();
  });
  // 快捷键：勾修饰键 + 选主键，改完立刻注册
  $('hk-mods').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mod]');
    if (!b) return;
    b.classList.toggle('on');
    applyHotkeyPicker();
  });
  $('hk-key').addEventListener('change', () => applyHotkeyPicker());
  $('hk-reset').addEventListener('click', (e) => {
    e.stopPropagation();
    commitHotkey(DEFAULT_HOTKEY).then((ok) => {
      if (!ok) syncHotkeyPicker();
    });
  });

  $('st-top').addEventListener('change', (e) => {
    S.data.settings.alwaysTop = e.target.checked;
    if (hasTauri) invoke('set_always_top', { on: e.target.checked }).catch(() => {});
    saveDebounced();
  });
  $('st-auto').addEventListener('change', async (e) => {
    const on = e.target.checked;
    if (hasTauri) {
      const r = await invoke('set_autostart', { on }).catch((err) => ({ ok: false, error: String(err) }));
      if (!r || !r.ok) {
        e.target.checked = !on;
        toast('设置失败：' + ((r && r.error) || '未知错误'));
        return;
      }
    }
    S.data.settings.autostart = on;
    saveDebounced();
    toast(on ? '已设为开机启动' : '已取消开机启动');
  });
  $('st-manage').addEventListener('click', openManage);
  $('mg-add-group').addEventListener('click', addGroup);
  $('mg-add-item').addEventListener('click', () => {
    if (S.manageGroup) S.groupId = S.manageGroup;
    S.afterEditor = 'manage';
    openEditor(null);
  });
  $('ge-save').addEventListener('click', saveGroupEdit);
  $('ge-del').addEventListener('click', deleteGroup);

  // 尺寸：连续滑条。拖多少就是多少，只改数值并保存，
  // 不动窗口、不画预览；关掉面板后按新尺寸收起
  $('st-size').addEventListener('input', (e) => {
    const size = Math.min(860, Math.max(360, Number(e.target.value)));
    S.data.settings.size = size;
    $('st-size-v').textContent = String(size);
    saveDebounced();
  });
  $('st-size').addEventListener('change', () => {
    saveNow();
  });

  // 点空白收起
  $('stage').addEventListener('click', (e) => {
    const t = e.target;
    if (t.classList && t.classList.contains('sheet')) {
      if (t.id === 'confirm' || t.id === 'editor') closeSheets();
      return;
    }
    if (t.id === 'stage' || t.id === 'plate' || t.tagName.toLowerCase() === 'svg') {
      if (anySheetOpen()) closeSheets();
      else invoke('hide_wheel').catch(() => {});
    }
  });

  // 滚轮：展开状态下切换分组（散开时全部都在，不用切）
  window.addEventListener(
    'wheel',
    (e) => {
      if (anySheetOpen() || !S.focusGroup) return;
      const gs = S.data.groups;
      if (gs.length < 2) return;
      e.preventDefault();
      const i = gs.findIndex((g) => g.id === S.groupId);
      const next = (i + (e.deltaY > 0 ? 1 : -1) + gs.length) % gs.length;
      enterFocus(gs[next].id);
    },
    { passive: false }
  );

  // 键盘
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      // 刚弹出来的 400ms 内不响应 ESC：长按右键关系统菜单时可能有残留的
      // 按键消息飘到本窗口，会把刚出现的轮盘自己关掉
      if (Date.now() - (S.shownAt || 0) < 400) return;
      if (anySheetOpen()) closeSheets();
      else invoke('hide_wheel').catch(() => {});
      return;
    }
    if (anySheetOpen()) return;
    if (/^[1-9]$/.test(e.key) && !S.fan) {
      const items = (currentGroup() || {}).items || [];
      const it = items[Number(e.key) - 1];
      if (it) pick(it);
    }
  });

  document.addEventListener('pointermove', (e) => positionTip(e.clientX, e.clientY));

  if (hasTauri) {
    T.event
      .listen('wheel:show', () => {
        S.shownAt = Date.now();
        // 先拿内存里的数据立刻画出来：窗口已经显示、扇形还没渲染的那几百毫秒里，
        // 点什么都没反应，很容易被当成「点不中」
        const had = !!S.data;
        if (had) {
          S.focusGroup = null;
          closeSheets();
          applyGeometry(currentSize());
          applyPlate();
          hideTip();
          S.hoverId = null;
          render();
          replay();
        }
        // 再从磁盘同步一次（别处改过 json 时能跟上），内容没变就不重画
        invoke('load_data')
          .then((r) => {
            if (!r || !r.data) return;
            const before = had ? JSON.stringify(S.data) : '';
            S.data = r.data;
            S.file = r.file;
            ensureGroup();
            if (!had) {
              S.focusGroup = null;
              closeSheets();
              applyGeometry(currentSize());
              applyPlate();
              hideTip();
              render();
              replay();
            } else if (JSON.stringify(r.data) !== before) {
              applyPlate();
              render();
            }
          })
          .catch(() => {});
      })
      .catch(() => {});
  }
}

function replay() {
  const st = $('stage');
  st.classList.add('boot');
  void st.offsetWidth;
  requestAnimationFrame(() => st.classList.remove('boot'));
}


/* ---------------- 分类 / 条目的增删改 ---------------- */

function isOpen(id) {
  const el = $(id);
  return !!el && !el.classList.contains('hidden');
}

function miniBtn(txt, fn, cls) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mini' + (cls ? ' ' + cls : '');
  b.textContent = txt;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    fn();
  });
  return b;
}

function openManage() {
  S.manageGroup = S.manageGroup || S.groupId || (S.data.groups[0] || {}).id;
  renderManage();
  show('manage');
}

function renderManage() {
  const groups = S.data.groups;
  if (!groups.length) return;
  if (!groups.some((g) => g.id === S.manageGroup)) S.manageGroup = groups[0].id;

  const list = $('mg-list');
  list.textContent = '';
  groups.forEach((g, i) => {
    const row = document.createElement('div');
    row.className = 'mrow' + (g.id === S.manageGroup ? ' on' : '');

    const color = document.createElement('input');
    color.type = 'color';
    color.className = 'mcolor';
    color.value = g.color || '#7c9cff';
    color.title = '改颜色';
    color.addEventListener('input', () => {
      g.color = color.value;
      saveDebounced();
      render();
    });

    const name = document.createElement('input');
    name.className = 'mname';
    name.value = g.name;
    name.maxLength = 10;
    name.addEventListener('input', () => {
      g.name = name.value || '未命名';
      saveDebounced();
      render();
      $('mg-cur').textContent = '「' + g.name + '」的提示词';
    });
    name.addEventListener('focus', () => {
      S.manageGroup = g.id;
      S.groupId = g.id;
      [...$('mg-list').children].forEach((c) => c.classList.remove('on'));
      row.classList.add('on');
      renderManageItems();
    });

    const cnt = document.createElement('span');
    cnt.className = 'mcount';
    cnt.textContent = (g.items || []).length;

    row.append(
      color,
      name,
      cnt,
      miniBtn('↑', () => moveGroup(i, -1)),
      miniBtn('↓', () => moveGroup(i, 1)),
      miniBtn('×', () => {
        S.editGroupId = g.id;
        deleteGroup();
      })
    );

    row.addEventListener('click', (e) => {
      if (e.target.tagName === 'INPUT') return;
      S.manageGroup = g.id;
      S.groupId = g.id;
      renderManage();
    });
    list.appendChild(row);
  });

  const cur = groups.find((g) => g.id === S.manageGroup);
  $('mg-cur').textContent = '「' + (cur ? cur.name : '') + '」的提示词';
  renderManageItems();
}

function renderManageItems() {
  const g = S.data.groups.find((x) => x.id === S.manageGroup);
  const box = $('mi-list');
  box.textContent = '';
  if (!g || !(g.items || []).length) {
    const e = document.createElement('div');
    e.className = 'mempty';
    e.textContent = '这个分类还没有提示词';
    box.appendChild(e);
    return;
  }
  g.items.forEach((it) => {
    const row = document.createElement('div');
    row.className = 'mi-row';
    const wrap = document.createElement('div');
    wrap.className = 'mi-text';
    const t = document.createElement('span');
    t.className = 'mi-t';
    t.textContent = it.title;
    const b = document.createElement('span');
    b.className = 'mi-b';
    b.textContent = (it.body || '').replace(/\s+/g, ' ').slice(0, 30) || '（空）';
    wrap.append(t, b);
    row.append(
      wrap,
      miniBtn('✎', () => {
        S.afterEditor = 'manage';
        openEditor(it);
      }),
      miniBtn('×', () => askDelete(it))
    );
    box.appendChild(row);
  });
}

async function moveGroup(i, dir) {
  const j = i + dir;
  const gs = S.data.groups;
  if (j < 0 || j >= gs.length) return;
  const tmp = gs[i];
  gs[i] = gs[j];
  gs[j] = tmp;
  await saveNow();
  render();
  renderManage();
}

async function addGroup() {
  const palette = ['#7c9cff', '#59d3b0', '#f2a65a', '#f2709c', '#a78bfa', '#4fc3f7'];
  const id = 'g' + Date.now().toString(36);
  S.data.groups.push({
    id,
    name: '新分类',
    color: palette[S.data.groups.length % palette.length],
    items: []
  });
  S.manageGroup = id;
  S.groupId = id;
  S.focusGroup = null;
  await saveNow();
  render();
  renderManage();
  toast('已新建分类');
}

/* ---------------- 编辑分类 ---------------- */

function openGroupEditor(gid) {
  const g = S.data.groups.find((x) => x.id === gid);
  if (!g) return;
  S.editGroupId = gid;
  $('ge-name').value = g.name;
  $('ge-color').value = g.color || '#7c9cff';
  show('gedit');
  setTimeout(() => $('ge-name').focus(), 40);
}

async function saveGroupEdit() {
  const g = S.data.groups.find((x) => x.id === S.editGroupId);
  if (!g) return;
  const name = $('ge-name').value.trim();
  if (!name) {
    toast('名字不能为空');
    return;
  }
  const back = isOpen('manage');
  g.name = name;
  g.color = $('ge-color').value;
  await saveNow();
  closeSheets();
  render();
  if (back) openManage();
  toast('已保存');
}

function deleteGroup() {
  const g = S.data.groups.find((x) => x.id === S.editGroupId);
  if (!g) return;
  if (S.data.groups.length <= 1) {
    toast('至少要留一个分类');
    return;
  }
  askConfirm(
    `删除分类「${g.name}」会连同里面 ${(g.items || []).length} 条提示词一起删掉，不可恢复。`,
    '删除',
    async () => {
      S.data.groups = S.data.groups.filter((x) => x.id !== S.editGroupId);
      S.manageGroup = S.data.groups[0].id;
      S.groupId = S.data.groups[0].id;
      S.focusGroup = null;
      await saveNow();
      render();
      if (isOpen('manage')) renderManage();
    }
  );
}

/* ---------------- 拖动窗口 ---------------- */

let hubDrag = null;

function bindHubDrag() {
  const hub = $('hub');
  hub.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    hubDrag = { x: e.clientX, y: e.clientY, moved: false };
  });
  window.addEventListener('pointermove', (e) => {
    if (!hubDrag || hubDrag.moved) return;
    if (Math.hypot(e.clientX - hubDrag.x, e.clientY - hubDrag.y) < 3) return;
    hubDrag.moved = true;
    hub.classList.add('dragging');
    if (hasTauri) invoke('start_drag').catch(() => {});
  });
  window.addEventListener('pointerup', () => {
    const d = hubDrag;
    hubDrag = null;
    hub.classList.remove('dragging');
    if (!d) return;
    if (!d.moved && S.focusGroup) exitFocus();
  });
  // 拖动线程结束时会带回真实落点；万一事件没到，用定时器兜一层
  if (hasTauri) {
    T.event
      .listen('drag:end', (ev) => {
        const p = (ev && ev.payload) || {};
        if (typeof p.x !== 'number' || typeof p.y !== 'number') return;
        rememberPos(p.x, p.y);
      })
      .catch(() => {});
  }
}

let posTimer = null;
function rememberPos(x, y) {
  if (!S.data) return;
  S.data.settings.pos = { x, y };
  S.data.settings.showAtCursor = false;
  if ($('st-cursor')) $('st-cursor').checked = false;
  saveNow();
  clearTimeout(posTimer);
  posTimer = setTimeout(() => {
    if (!anySheetOpen()) toast('位置已记住');
  }, 120);
}

/* ---------------- 启动 ---------------- */

function ensureGroup() {
  if (!S.data.groups.length) {
    S.data.groups.push({ id: 'g_new', name: '默认', color: '#7c9cff', items: [] });
  }
  const remembered = (() => {
    try {
      return localStorage.getItem('lastGroup');
    } catch (e) {
      return null;
    }
  })();
  const ids = S.data.groups.map((g) => g.id);
  S.groupId = ids.includes(S.groupId) ? S.groupId : ids.includes(remembered) ? remembered : ids[0];
}

async function boot() {
  if (hasTauri) {
    const res = await invoke('load_data');
    S.data = res.data;
    S.file = res.file;
  } else {
    let raw = null;
    try {
      raw = localStorage.getItem('promptwheel');
    } catch (e) {
      /* ignore */
    }
    S.data = raw ? JSON.parse(raw) : JSON.parse(JSON.stringify(FALLBACK));
    S.data.settings = Object.assign({}, FALLBACK.settings, S.data.settings || {});
  }

  ensureGroup();
  applyGeometry(currentSize());
  applyPlate();
  render();
  bind();
}

boot().catch((e) => {
  document.body.textContent = '加载失败：' + e;
});
