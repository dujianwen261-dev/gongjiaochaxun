/**
 * 城市公交查询系统 · 前端交互脚本（原生 JS，无框架）
 * 职责：拉取线网数据 → 渲染查询结果 → Canvas 绘制线网与路线 → 处理鼠标 / 键盘交互
 * 依赖后端接口：GET /api/network、GET /api/route?from=&to=&mode=
 */
(() => {
  "use strict";

  // 三种查询策略：key 与后端 mode 参数一致，color 同时用于卡片、地图与图例
  const MODES = [
    {
      key: "fastest",
      label: "最快",
      color: "#38BDF8",
      note: "只追求最快到达：行驶时间 + 每次换乘 4 分钟候车，愿意为速度多换乘。",
    },
    {
      key: "least",
      label: "最少换乘",
      color: "#34D399",
      note: "换乘次数优先，次数相同时才比较总耗时。用大常数把换乘次数放在比较高位。",
    },
    {
      key: "best",
      label: "综合最优",
      color: "#FBBF24",
      recommend: true,
      note: "时间与体验折中：候车之外，每次换乘再加 4 分钟“折腾成本”，避免无谓换乘。",
    },
  ];

  // 按 key 取配置；MODE_KEYS 用于按固定顺序并发请求三种方案
  const MODE_MAP = Object.fromEntries(MODES.map((m) => [m.key, m]));
  const MODE_KEYS = MODES.map((m) => m.key);

  // 演示路线：首屏默认用第 0 条，“换个例子”按钮循环切换
  const DEMOS = [
    { from: 8, to: 66 },   // 三套方案全不同
    { from: 10, to: 89 },  // 最快与最少换乘时间差明显
    { from: 36, to: 98 },  // 三套方案全不同
    { from: 0, to: 99 },   // 16 路快线直达
    { from: 2, to: 97 },
    { from: 20, to: 95 },
  ];

  // 加载遮罩的初始结构，重试加载时用它复位
  const MAP_LOADING_HTML =
    '<span class="loader"></span><span>正在加载城市线网…</span>';

  // 全局状态：线网数据与索引 Map、表单值、查询结果、Canvas 视图与交互标记
  const state = {
    network: null,
    stations: [],
    lines: [],
    stationById: new Map(),
    lineById: new Map(),
    // —— 表单与查询状态 ——
    from: null,
    to: null,
    activeField: "from",
    activeMode: "best",
    results: {},
    querySeq: 0,
    demoIndex: 0,
    networkLoading: false,

    // —— Canvas 尺寸、像素比与“世界坐标 → 屏幕坐标”的视图变换 ——
    canvas: null,
    ctx: null,
    width: 0,
    height: 0,
    dpr: 1,
    view: { x: 0, y: 0, scale: 1 },
    fitScale: 1,
    viewReady: false,
    viewAnim: null,

    // —— 交互状态：站名开关、悬停站点、拖拽记录、高亮序号、提示计时器等 ——
    labels: true,
    hoverStation: null,
    pointer: null,
    routeAnimStart: 0,
    now: 0,
    openField: null,
    highlight: { from: 0, to: 0 },
    toastTimer: null,
  };

  // DOM 引用缓存：避免重复查询节点，也便于统一维护
  const el = {};

  // 一次性缓存所有需要的 DOM 节点（对应 index.html 中的 id）
  function cacheElements() {
    el.mapShell = document.getElementById("mapShell");
    el.canvas = document.getElementById("mapCanvas");
    el.results = document.getElementById("results");
    el.fieldFrom = document.getElementById("fieldFrom");
    el.fieldTo = document.getElementById("fieldTo");
    el.fromInput = document.getElementById("fromInput");
    el.toInput = document.getElementById("toInput");
    el.fromDropdown = document.getElementById("fromDropdown");
    el.toDropdown = document.getElementById("toDropdown");
    el.queryBtn = document.getElementById("queryBtn");
    el.demoBtn = document.getElementById("demoBtn");
    el.swapBtn = document.getElementById("swapBtn");
    el.formTip = document.getElementById("formTip");
    el.mapLegend = document.getElementById("mapLegend");
    el.mapLoading = document.getElementById("mapLoading");
    el.mapHint = document.getElementById("mapHint");
    el.stationTooltip = document.getElementById("stationTooltip");
    el.toast = document.getElementById("toast");
    el.statStations = document.getElementById("statStations");
    el.statLines = document.getElementById("statLines");
    el.statWait = document.getElementById("statWait");
    el.aboutModal = document.getElementById("aboutModal");
    el.aboutBtn = document.getElementById("aboutBtn");
    el.closeAbout = document.getElementById("closeAbout");
    el.mapControls = document.querySelector(".map-controls");
  }

  // 启动入口：缓存节点 → 绑定事件 → 初始化画布 → 启动渲染循环 → 加载线网
  function boot() {
    cacheElements();
    state.canvas = el.canvas;
    state.ctx = el.canvas.getContext("2d");
    bindEvents();
    setupCanvas();
    setActiveField("from");
    requestAnimationFrame(loop);
    loadNetwork();
  }

  // ------------------------------------------------------------------
  // 网络数据
  // ------------------------------------------------------------------

  /**
   * 拉取城市线网（站点 + 线路 + 元信息），成功后适配视图并跑一次默认查询
   * 失败时在遮罩与结果区同时给出“本地服务未启动”的提示
   */
  async function loadNetwork() {
    if (state.networkLoading) return;
    state.networkLoading = true;
    resetMapLoading();
    el.mapLoading.classList.remove("hidden");
    try {
      // 禁用缓存，保证刷新后拿到最新线网
      const response = await fetch("/api/network", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const network = await response.json();
      // 防御式校验：结构不对就当作失败处理，避免后续绘制报错
      if (!network || !Array.isArray(network.stations) || !Array.isArray(network.lines)) {
        throw new Error("线网数据格式不正确");
      }
      state.network = network;
      state.stations = network.stations;
      state.lines = network.lines;
      state.stationById = new Map(network.stations.map((s) => [s.id, s]));
      state.lineById = new Map(network.lines.map((l) => [l.id, l]));
      state.networkLoading = false;

      // 底部统计数值 + 恢复提示文案 + 生成图例
      el.statStations.textContent = network.meta.stationCount;
      el.statLines.textContent = network.meta.lineCount;
      el.statWait.textContent = network.meta.transferWait;
      el.mapHint.textContent = "滚轮缩放 · 拖拽平移 · 点击站点填入高亮字段";
      renderLegend();
      el.mapLoading.classList.add("hidden");
      state.viewReady = false;
      resizeCanvas();
      fitMap();

      // 用第一条演示路线填好起终点，并立即查询一次
      setEndpointValue("from", DEMOS[0].from);
      setEndpointValue("to", DEMOS[0].to);
      state.demoIndex = 0;
      setActiveField("to");
      await runQuery({ focus: true });
    } catch (error) {
      state.networkLoading = false;
      el.mapLoading.innerHTML = '<span class="loading-error">线网加载失败 · 请确认 C++ 服务已启动</span>';
      renderError("无法读取城市线网数据。请确认本地 C++ 服务正在运行，然后重试。", "network");
    }
  }

  // 重新加载前把遮罩内容还原成“加载中”
  function resetMapLoading() {
    el.mapLoading.innerHTML = MAP_LOADING_HTML;
  }

  // ------------------------------------------------------------------
  // 搜索框 / 站点选择
  // ------------------------------------------------------------------

  // 按 id 取站名；找不到时返回兜底文案
  function stationName(id) {
    return state.stationById.get(id)?.name ?? "未知站点";
  }

  // 切换“当前接收地图点选的字段”，同步高亮样式与底部提示文案
  function setActiveField(field) {
    state.activeField = field;
    el.fieldFrom.classList.toggle("active", field === "from");
    el.fieldTo.classList.toggle("active", field === "to");
    el.formTip.textContent =
      `点击地图站点填入${field === "from" ? "起点" : "终点"}` +
      " · 自动对比三套方案";
  }

  // 写入起点/终点的值（id 为 null 表示清空），并同步输入框文本与 has-value 样式
  function setEndpointValue(field, id) {
    state[field] = id;
    const input = field === "from" ? el.fromInput : el.toInput;
    const fieldEl = field === "from" ? el.fieldFrom : el.fieldTo;
    if (id == null) {
      input.value = "";
      fieldEl.classList.remove("has-value");
    } else {
      input.value = stationName(id);
      fieldEl.classList.add("has-value");
    }
  }

  /**
   * 选中某个站点：拒绝与另一端重复；两端都齐了就自动查询
   * @param {"from"|"to"} field 要写入的字段
   * @param {number} id 站点 id
   * @param {boolean} [announce] 是否弹提示（地图点选时开启）
   */
  function chooseStation(field, id, { announce = false } = {}) {
    const other = field === "from" ? "to" : "from";
    // 不允许起点与终点相同：提示后把输入框恢复成原来的值
    if (state[other] === id) {
      toast("起点和终点不能是同一个站点", "error");
      const input = field === "from" ? el.fromInput : el.toInput;
      const fieldEl = field === "from" ? el.fieldFrom : el.fieldTo;
      input.value = state[field] == null ? "" : stationName(state[field]);
      fieldEl.classList.toggle("has-value", state[field] != null);
      closeCombos();
      return;
    }
    setEndpointValue(field, id);
    closeCombos();
    if (field === "from") {
      setActiveField("to");
    } else {
      setActiveField("to");
    }
    if (state.from != null && state.to != null) {
      if (announce) toast(`已选择 ${stationName(id)}`);
      runQuery({ focus: true });
    } else {
      state.results = {};
      state.activeMode = "best";
      renderEmpty("再选择另一个站点", "起点和终点都选好后，系统会自动计算三套换乘方案。");
      draw();
    }
  }

  // 清空某一端：重置结果，聚焦输入框并展开候选列表
  function clearEndpoint(field) {
    setEndpointValue(field, null);
    state.results = {};
    state.activeMode = "best";
    setActiveField(field);
    renderEmpty("选择起点和终点", "可以搜索站名，也可以直接点击地图上的站点。");
    draw();
    const input = field === "from" ? el.fromInput : el.toInput;
    input.focus();
    openCombo(field);
  }

  // 交换两端站点（直接改 DOM 值，因为 state 已先行互换），两端都有效时重新查询
  function swapEndpoints() {
    const from = state.from;
    const to = state.to;
    state.from = to;
    state.to = from;
    const fromValue = from == null ? "" : stationName(from);
    const toValue = to == null ? "" : stationName(to);
    el.fromInput.value = toValue;
    el.toInput.value = fromValue;
    el.fieldFrom.classList.toggle("has-value", to != null);
    el.fieldTo.classList.toggle("has-value", from != null);
    closeCombos();
    if (state.from != null && state.to != null) {
      runQuery({ focus: true });
    } else {
      state.results = {};
      renderEmpty("选择起点和终点", "可以搜索站名，也可以直接点击地图上的站点。");
      draw();
    }
  }

  // 套用第 index 条演示路线（循环取模）；initial 时不再弹 toast
  function applyDemo(index, { initial = false } = {}) {
    const demo = DEMOS[index % DEMOS.length];
    state.demoIndex = index % DEMOS.length;
    closeCombos();
    setEndpointValue("from", demo.from);
    setEndpointValue("to", demo.to);
    setActiveField("to");
    if (!initial) {
      toast(`演示路线：${stationName(demo.from)} → ${stationName(demo.to)}`);
    }
    runQuery({ focus: true });
  }

  // 展开候选下拉：切换当前字段，并以空关键字渲染全量站点
  function openCombo(field) {
    if (state.openField === field) return;
    closeCombos(field);
    setActiveField(field);
    state.openField = field;
    const fieldEl = field === "from" ? el.fieldFrom : el.fieldTo;
    fieldEl.classList.add("dropdown-open");
    renderCombo(field, "");
  }

  // 关闭下拉；传 except 可保留指定字段的下拉不关
  function closeCombos(except = null) {
    if (state.openField && state.openField !== except) {
      const current =
        state.openField === "from" ? el.fieldFrom : el.fieldTo;
      current.classList.remove("dropdown-open");
      state.openField = null;
    }
    if (!except) {
      el.fieldFrom.classList.remove("dropdown-open");
      el.fieldTo.classList.remove("dropdown-open");
      state.openField = null;
    }
  }

  /**
   * 渲染候选站点列表：有关键字则过滤（前缀命中优先 + 中文排序）
   * 已选中项带 selected 高亮，其余默认高亮第一项，方便直接回车选中
   */
  function renderCombo(field, query = "") {
    const dropdown = field === "from" ? el.fromDropdown : el.toDropdown;
    const q = query.trim();
    let list = state.stations;
    if (q) {
      // 先筛包含关键字，再按“前缀命中优先 + 中文拼音”排序
      list = list.filter((s) => s.name.includes(q));
      list = [...list].sort((a, b) => {
        const aStarts = a.name.startsWith(q) ? 0 : 1;
        const bStarts = b.name.startsWith(q) ? 0 : 1;
        return aStarts - bStarts || a.name.localeCompare(b.name, "zh-CN");
      });
    }

    dropdown.innerHTML = "";
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "option-empty";
      empty.textContent = "没有找到匹配站点";
      dropdown.appendChild(empty);
      return;
    }

    // 用 DocumentFragment 批量插入，减少多次重排
    const fragment = document.createDocumentFragment();
    let highlightIndex = 0;
    list.forEach((station, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "combo-option";
      button.dataset.id = station.id;
      button.setAttribute("role", "option");
      if (state[field] === station.id) {
        button.classList.add("selected", "hl");
        highlightIndex = index;
      }

      const idx = document.createElement("span");
      idx.className = "option-index";
      idx.textContent = String(station.id + 1).padStart(2, "0");

      const name = document.createElement("span");
      name.className = "option-name";
      name.textContent = station.name;

      const lines = document.createElement("span");
      lines.className = "option-lines";
      station.lines.forEach((lineId) => {
        const dot = document.createElement("i");
        dot.className = "option-line";
        dot.style.background = state.lineById.get(lineId)?.color || "#64748b";
        lines.appendChild(dot);
      });

      button.append(idx, name, lines);
      button.addEventListener("click", () => chooseStation(field, station.id));
      fragment.appendChild(button);
    });
    dropdown.appendChild(fragment);
    if (state[field] == null) {
      dropdown.querySelector(".combo-option")?.classList.add("hl");
    }
    state.highlight[field] = highlightIndex;
    const selected = dropdown.querySelector(".combo-option.hl");
    if (selected && state[field] != null) selected.scrollIntoView({ block: "nearest" });
  }

  // 取当前下拉里的全部选项按钮（用于上下键切换）
  function highlightedOptions(field) {
    const dropdown = field === "from" ? el.fromDropdown : el.toDropdown;
    return [...dropdown.querySelectorAll(".combo-option")];
  }

  // 上下键移动高亮：到边界循环回绕，并保证高亮项滚入可视区
  function moveHighlight(field, delta) {
    const options = highlightedOptions(field);
    if (!options.length) return;
    const current = options.findIndex((opt) => opt.classList.contains("hl"));
    let next = current < 0 ? 0 : current + delta;
    next = (next + options.length) % options.length;
    options.forEach((opt, i) => opt.classList.toggle("hl", i === next));
    state.highlight[field] = next;
    options[next].scrollIntoView({ block: "nearest" });
  }

  // 输入框键盘操作：↑↓ 移动高亮、Enter 选中或查询、Esc 关闭并清空未选中的临时输入
  function handleComboKey(event, field) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (state.openField !== field) openCombo(field);
      moveHighlight(field, event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (state.openField === field) {
        const options = highlightedOptions(field);
        const highlighted = options.find((opt) => opt.classList.contains("hl"));
        if (highlighted) {
          chooseStation(field, Number(highlighted.dataset.id));
        } else if (options[0]) {
          chooseStation(field, Number(options[0].dataset.id));
        }
      } else {
        runQuery({ focus: true });
      }
      return;
    }
    if (event.key === "Escape") {
      const input = event.currentTarget;
      if (state[field] == null) input.value = "";
      closeCombos();
      input.blur();
    }
  }

  // 输入时：一改动就作废旧值（必须重新从下拉选取），随后按关键字重渲染候选
  function onInput(field) {
    const input = field === "from" ? el.fromInput : el.toInput;
    const fieldEl = field === "from" ? el.fieldFrom : el.fieldTo;
    if (state[field] != null) {
      state[field] = null;
      fieldEl.classList.remove("has-value");
      state.results = {};
      state.activeMode = "best";
      renderEmpty("正在选择站点", "从下拉列表中选择一个站点，或点击地图。");
      draw();
    }
    openCombo(field);
    renderCombo(field, input.value);
    const options = highlightedOptions(field);
    options.forEach((opt, i) => opt.classList.toggle("hl", i === 0));
  }

  // ------------------------------------------------------------------
  // 查询
  // ------------------------------------------------------------------

  /**
   * 并发请求三种方案的路线（/api/route?mode=...）
   * 用 querySeq 做令牌：响应回来时若已被新请求覆盖，直接丢弃，避免结果错乱
   */
  async function runQuery({ focus = true } = {}) {
    if (state.from == null || state.to == null) {
      const missing = state.from == null ? "from" : "to";
      toast("请先选择起点和终点", "error");
      setActiveField(missing);
      const input = missing === "from" ? el.fromInput : el.toInput;
      input.focus();
      openCombo(missing);
      return;
    }
    if (state.from === state.to) {
      toast("起点和终点不能相同", "error");
      return;
    }

    // 本次请求的令牌，用于丢弃过期响应
    const token = ++state.querySeq;
    setBusy(true);
    closeCombos();
    hideTooltip();

    try {
      const requests = MODE_KEYS.map(async (mode) => {
        const url =
          `/api/route?from=${state.from}&to=${state.to}&mode=${encodeURIComponent(mode)}`;
        const response = await fetch(url, { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return [mode, await response.json()];
      });
      // 三种方案并发请求，全部返回后统一渲染
      const payloads = await Promise.all(requests);
      if (token !== state.querySeq) return;

      const results = {};
      let anyOk = false;
      let lastMessage = "";
      for (const [mode, data] of payloads) {
        results[mode] = data;
        if (data.ok) anyOk = true;
        else lastMessage = data.message || "未找到可行路线";
      }
      state.results = results;

      if (!anyOk) {
        state.activeMode = null;
        renderError(lastMessage || "两个站点之间暂无可达路线", "query");
        draw();
        return;
      }

      // 当前选中的方案不可达时，按 综合最优 → 最快 → 最少换乘 的顺序回退
      if (!state.results[state.activeMode]?.ok) {
        state.activeMode = state.results.best?.ok
          ? "best"
          : state.results.fastest?.ok
            ? "fastest"
            : "least";
      }
      renderResults();
      if (focus) focusRoute(state.results[state.activeMode]);
      draw();
    } catch (error) {
      if (token !== state.querySeq) return;
      state.results = {};
      renderError("路线计算请求失败，请确认本地服务仍在运行。", "query");
      draw();
    } finally {
      if (token === state.querySeq) setBusy(false);
    }
  }

  // 查询中锁定两个按钮并显示转圈，防止重复提交
  function setBusy(busy) {
    el.queryBtn.classList.toggle("loading", busy);
    el.queryBtn.disabled = busy;
    el.demoBtn.disabled = busy;
  }

  // 切换到另一套方案：重渲染结果，并让地图聚焦到新路线
  function switchMode(mode) {
    if (!state.results[mode]?.ok) return;
    state.activeMode = mode;
    renderResults();
    focusRoute(state.results[mode]);
    draw();
  }

  // 当前选中的方案；不可达或未查询时返回 null
  function activeResult() {
    const result = state.results[state.activeMode];
    return result?.ok ? result : null;
  }

  // ------------------------------------------------------------------
  // 结果渲染
  // ------------------------------------------------------------------

  /**
   * 渲染三张方案对比卡 + 概览（总时长 / 徽章 / 时间构成）+ 逐段行程与换乘提示
   * 所有动态文本都过 escapeHtml，避免站名或错误信息注入 HTML
   */
  function renderResults() {
    const result = activeResult();
    if (!result) {
      renderEmpty("选择起点和终点", "可以搜索站名，也可以直接点击地图上的站点。");
      return;
    }

    // 三张对比卡：不可达的方案置灰置 disabled，当前选中方案加 active
    const cards = MODES.map((mode) => {
      const item = state.results[mode.key];
      const ok = Boolean(item?.ok);
      const active = state.activeMode === mode.key;
      return `
        <button type="button"
          class="mode-card${active ? " active" : ""}"
          data-mode="${mode.key}"
          style="--mode:${mode.color}"
          aria-pressed="${active}"
          ${ok ? "" : "disabled"}>
          <span class="mode-topline">
            <i class="mode-dot"></i>${mode.label}
            ${mode.recommend ? '<span class="mode-recommend">推荐</span>' : ""}
          </span>
          <span class="mode-value">${ok ? item.totalMinutes : "—"}<small>${ok ? "分" : ""}</small></span>
          <span class="mode-meta">${ok ? (item.transfers ? `换乘 ${item.transfers} 次` : "全程直达") : "不可达"}</span>
        </button>`;
    }).join("");

    const mode = MODE_MAP[state.activeMode];
    const wait = result.transferWait ?? state.network?.meta?.transferWait ?? 4;
    const waitTotal = result.transfers * wait;
    const rideStops = Math.max(0, result.stationPath.length - 1);

    const transferPill = result.transfers
      ? `<span class="pill transfer-pill">换乘 ${result.transfers} 次</span>`
      : '<span class="pill direct">全程直达</span>';
    const breakdown = result.transfers
      ? `乘车 ${result.rideMinutes} 分钟 + 换乘候车 ${waitTotal} 分钟`
      : `全程乘车 ${result.rideMinutes} 分钟，无需换乘`;

    let journey = `
      <div class="end-row">
        <span class="end-dot from"></span>
        <div>
          <div class="end-name">${escapeHtml(stationName(state.from))}</div>
          <div class="end-sub">起点</div>
        </div>
      </div>`;

    result.legs.forEach((leg, index) => {
      const line = state.lineById.get(leg.lineId);
      const color = line?.color || "#64748b";
      const lineName = line?.name || "公交";
      const first = leg.stations[0];
      const last = leg.stations[leg.stations.length - 1];
      // 站点多于 6 个时默认折叠，用“展开途经站点”按钮展开
      const collapsible = leg.stations.length > 6;
      const stops = leg.stations
        .map(
          (stationId, i) =>
            `<span class="stop-item${i === 0 ? " boarding" : ""}">${escapeHtml(
              stationName(stationId),
            )}</span>`,
        )
        .join('<span class="stop-arrow">→</span>');
      journey += `
        <div class="leg-card" style="--lc:${color}">
          <div class="leg-head">
            <span class="line-badge">${escapeHtml(lineName)}</span>
            <span class="leg-count">乘 ${leg.stopCount} 站</span>
            <span class="leg-minutes">${leg.minutes} 分钟</span>
          </div>
          <div class="leg-path">${escapeHtml(stationName(first))} → ${escapeHtml(stationName(last))}</div>
          <div class="stop-list${collapsible ? "" : " expanded"}">${stops}</div>
          ${
            collapsible
              ? `<button type="button" class="stop-toggle">展开途经站点（${leg.stations.length} 站）</button>`
              : ""
          }
        </div>`;
      if (index < result.legs.length - 1) {
        const nextLine = state.lineById.get(result.legs[index + 1].lineId);
        journey += `
          <div class="transfer-row">
            <span class="transfer-icon">⇄</span>
            <span><b>${escapeHtml(stationName(last))}</b> 换乘 ${escapeHtml(
              nextLine?.name || "下一线路",
            )} · 候车约 ${wait} 分钟</span>
          </div>`;
      }
    });

    journey += `
      <div class="end-row">
        <span class="end-dot to"></span>
        <div>
          <div class="end-name">${escapeHtml(stationName(state.to))}</div>
          <div class="end-sub">终点</div>
        </div>
      </div>`;

    // 概览（总时长 / 徽章 / 时间构成 / 方案说明）+ 逐段行程，一次性写入结果区
    el.results.innerHTML = `
      <div class="compare-head"><span>方案对比</span><span>点击卡片切换</span></div>
      <div class="compare">${cards}</div>
      <div class="route-overview" style="--mode:${mode.color}">
        <div class="summary-row">
          <div class="summary-time"><b>${result.totalMinutes}</b><span>分钟</span></div>
          <div class="summary-badges">
            ${transferPill}
            <span class="pill">乘车 ${rideStops} 站</span>
            <span class="pill">${Number(result.distanceKm).toFixed(1)} km</span>
          </div>
        </div>
        <p class="breakdown">${breakdown}</p>
        <div class="mode-note">${escapeHtml(mode.note)}</div>
      </div>
      <div class="journey">${journey}</div>
      <div class="result-foot">
        状态 = (线路, 站序) · 状态图上的 Dijkstra · 换乘等待 ${wait} 分钟/次
      </div>`;
  }

  // 空状态：未选择站点 / 正在选择时的引导面板
  function renderEmpty(title, text) {
    el.results.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="6" cy="6" r="2.4"/><circle cx="18" cy="18" r="2.4"/>
            <path d="M8.2 7.2L15.8 16.8M18 7V5M18 5H16M18 5L16.8 6.2"/>
            <path d="M4 9V15" stroke-dasharray="1.5 3"/>
          </svg>
        </div>
        <h2>${escapeHtml(title)}</h2>
        <p>${escapeHtml(text)}</p>
        <div class="empty-chips">
          <span class="empty-chip">100 个站点</span>
          <span class="empty-chip">17 条线路</span>
          <span class="empty-chip">3 种策略</span>
        </div>
      </div>`;
  }

  // 错误状态：retryTarget 决定“重新尝试”按钮是重连线网还是重跑查询
  function renderError(message, retryTarget) {
    el.results.innerHTML = `
      <div class="error-state">
        <div class="empty-icon" style="color:#fb7185;border-color:rgba(251,113,133,.18)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
            <circle cx="12" cy="12" r="9"/><path d="M12 7.5V13M12 16.5V16.6"/>
          </svg>
        </div>
        <p>${escapeHtml(message)}</p>
        <button type="button" class="retry-btn" data-action="${retryTarget === "network" ? "retry-network" : "retry-query"}">
          重新尝试
        </button>
      </div>`;
  }

  // 地图图例：逐条线路生成色条，末尾追加“换乘站”说明
  function renderLegend() {
    const title = document.createElement("span");
    title.className = "legend-title";
    title.textContent = "线路";
    el.mapLegend.innerHTML = "";
    el.mapLegend.appendChild(title);
    state.lines.forEach((line) => {
      const item = document.createElement("span");
      item.className = "legend-item";
      item.title = `${line.name} · 约 ${line.speed} km/h`;
      const dot = document.createElement("i");
      dot.className = "legend-dot";
      dot.style.setProperty("--c", line.color);
      const name = document.createElement("span");
      name.textContent = line.name;
      item.append(dot, name);
      el.mapLegend.appendChild(item);
    });
    const hub = document.createElement("span");
    hub.className = "legend-item legend-hub";
    hub.title = "空心圆点：可以在此换乘其他线路";
    const hubDot = document.createElement("i");
    hubDot.className = "hub-dot";
    const hubLabel = document.createElement("span");
    hubLabel.textContent = "换乘站";
    hub.append(hubDot, hubLabel);
    el.mapLegend.appendChild(hub);
  }

  // ------------------------------------------------------------------
  // 地图基础
  // ------------------------------------------------------------------

  // 优先用 ResizeObserver 跟随容器尺寸；不支持时退化为 window resize
  function setupCanvas() {
    if (!window.ResizeObserver) {
      window.addEventListener("resize", resizeCanvas);
      resizeCanvas();
      return;
    }
    const observer = new ResizeObserver(resizeCanvas);
    observer.observe(el.mapShell);
  }

  // 同步画布像素尺寸（考虑 devicePixelRatio，最高按 2 倍渲染保证清晰）
  function resizeCanvas() {
    const width = el.mapShell.clientWidth;
    const height = el.mapShell.clientHeight;
    if (!width || !height) return;
    const previousWidth = state.width;
    const previousHeight = state.height;
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = width;
    state.height = height;

    state.canvas.width = Math.round(width * state.dpr);
    state.canvas.height = Math.round(height * state.dpr);
    state.canvas.style.width = `${width}px`;
    state.canvas.style.height = `${height}px`;

    // 尺寸变化时按中心补偿平移，避免地图“跳一下”
    if (state.viewReady && previousWidth && previousHeight) {
      state.view.x += (width - previousWidth) / 2;
      state.view.y += (height - previousHeight) / 2;
    }
    if (state.network && !state.viewReady) fitMap();
    draw(performance.now());
  }

  // 全览：按所有站点的包围盒算缩放与平移，四周预留工具条 / 图例的空间
  function fitMap() {
    if (!state.stations.length || !state.width || !state.height) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const station of state.stations) {
      minX = Math.min(minX, station.x);
      maxX = Math.max(maxX, station.x);
      minY = Math.min(minY, station.y);
      maxY = Math.max(maxY, station.y);
    }
    const padL = 68;
    const padR = 68;
    const padT = 82;
    const padB = 88;
    const availableW = Math.max(120, state.width - padL - padR);
    const availableH = Math.max(120, state.height - padT - padB);
    const boxW = Math.max(1, maxX - minX);
    const boxH = Math.max(1, maxY - minY);
    const scale = Math.min(availableW / boxW, availableH / boxH);

    state.fitScale = scale;
    state.view.scale = scale;
    state.view.x = padL + (availableW - boxW * scale) / 2 - minX * scale;
    state.view.y = padT + (availableH - boxH * scale) / 2 - minY * scale;
    state.viewReady = true;
    state.viewAnim = null;
    state.hoverStation = null;
    hideTooltip();
  }

  // 聚焦路线：按路线站点包围盒缩放平移，同时保留城市线网作为背景
  function focusRoute(result) {
    if (!result?.ok || !state.stations.length) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const id of result.stationPath) {
      const station = state.stationById.get(id);
      if (!station) continue;
      minX = Math.min(minX, station.x);
      maxX = Math.max(maxX, station.x);
      minY = Math.min(minY, station.y);
      maxY = Math.max(maxY, station.y);
    }
    if (!Number.isFinite(minX)) return;

    const padL = 76;
    const padR = 76;
    const padT = 100;
    const padB = 92;
    const boxW = Math.max(70, maxX - minX);
    const boxH = Math.max(70, maxY - minY);
    const availableW = Math.max(120, state.width - padL - padR);
    const availableH = Math.max(120, state.height - padT - padB);
    let scale = Math.min(availableW / boxW, availableH / boxH);
    // 不把路线放得过大，保留城市线网作为背景，方便讲解“绕路 / 换乘”
    const maxScale = Math.max(1.9, state.fitScale * 1.15);
    scale = clamp(scale, state.fitScale, maxScale);

    const targetX = padL + (availableW - boxW * scale) / 2 - minX * scale;
    const targetY = padT + (availableH - boxH * scale) / 2 - minY * scale;

    animateViewTo({ x: targetX, y: targetY, scale }, 480);
    state.routeAnimStart = performance.now();
    state.hoverStation = null;
    hideTooltip();
  }

  // 视图动画：只记下起止值与时长，由渲染循环逐帧插值
  function animateViewTo(target, duration = 480) {
    state.viewAnim = {
      from: { ...state.view },
      to: target,
      start: performance.now(),
      duration,
    };
  }

  // 每帧推进视图动画：三次缓出，结束后收敛到精确目标值
  function updateViewAnimation(now) {
    const animation = state.viewAnim;
    if (!animation) return;
    let t = (now - animation.start) / animation.duration;
    if (t >= 1) {
      state.view = { ...animation.to };
      state.viewAnim = null;
      return;
    }
    t = clamp(t, 0, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    state.view.x = lerp(animation.from.x, animation.to.x, eased);
    state.view.y = lerp(animation.from.y, animation.to.y, eased);
    state.view.scale = lerp(animation.from.scale, animation.to.scale, eased);
  }

  // 以 (cx, cy) 为锚点缩放，保持锚点下的地图位置不动
  function zoomAt(factor, cx, cy) {
    if (!state.stations.length) return;
    state.viewAnim = null;
    const oldScale = state.view.scale;
    const min = Math.max(0.28, state.fitScale * 0.65);
    const nextScale = clamp(oldScale * factor, min, 3.6);
    state.view.x = cx - ((cx - state.view.x) / oldScale) * nextScale;
    state.view.y = cy - ((cy - state.view.y) / oldScale) * nextScale;
    state.view.scale = nextScale;
    state.hoverStation = null;
    hideTooltip();
  }

  // 世界坐标 → 屏幕坐标（先缩放再平移）
  function project(station) {
    return {
      x: station.x * state.view.scale + state.view.x,
      y: station.y * state.view.scale + state.view.y,
    };
  }

  // 命中测试：返回 15px 半径内最近的站点，没命中返回 null
  function stationAt(x, y) {
    let nearest = null;
    let bestDistance = 15 * 15;
    for (const station of state.stations) {
      const point = project(station);
      const dx = point.x - x;
      const dy = point.y - y;
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) {
        bestDistance = distance;
        nearest = station;
      }
    }
    return nearest;
  }

  // ------------------------------------------------------------------
  // Canvas 绘制
  // ------------------------------------------------------------------

  // 每帧绘制顺序：底图线网 → 底图站点 → 高亮路线 → 站名 → 起终点标记 → 悬停圈
  function draw(now) {
    if (!state.ctx) return;
    const ctx = state.ctx;
    // 用 dpr 做初始变换，后续均以 CSS 像素坐标绘制
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.clearRect(0, 0, state.width, state.height);
    if (!state.network) return;

    const result = activeResult();
    drawBaseLines(ctx, result);
    drawBaseStations(ctx, result);
    if (result) {
      drawActiveRoute(ctx, result, now);
    }
    drawLabels(ctx, result);
    if (result) {
      drawEndpointMarkers(ctx, result, now);
    }
    drawHover(ctx);
  }

  // 底图线路：快线额外加发光；有路线结果时整体压暗，突出高亮路线
  function drawBaseLines(ctx, result) {
    const hasRoute = Boolean(result);
    for (const line of state.lines) {
      const isExpress = line.name.includes("快线");
      ctx.beginPath();
      line.stops.forEach((stationId, index) => {
        const station = state.stationById.get(stationId);
        if (!station) return;
        const point = project(station);
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = line.color;
      ctx.globalAlpha = hasRoute ? (isExpress ? 0.36 : 0.27) : isExpress ? 0.56 : 0.44;
      ctx.lineWidth = isExpress ? 2.7 : 2.3;
      if (isExpress) {
        ctx.save();
        ctx.shadowColor = line.color;
        ctx.shadowBlur = 7;
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  // 底图站点：普通站实心小点，换乘站（多条线路经过）为空心描边圆
  function drawBaseStations(ctx, result) {
    const routeStations = new Set(result?.stationPath || []);
    for (const station of state.stations) {
      const point = project(station);
      if (
        point.x < -20 ||
        point.y < -20 ||
        point.x > state.width + 20 ||
        point.y > state.height + 20
      ) {
        continue;
      }
      const hub = station.lines.length > 1;
      const onRoute = routeStations.has(station.id);
      if (onRoute) {
        ctx.globalAlpha = 0.95;
      } else {
        ctx.globalAlpha = result ? 0.5 : 0.8;
      }
      ctx.beginPath();
      ctx.arc(point.x, point.y, hub ? 2.8 : 1.9, 0, Math.PI * 2);
      if (hub) {
        ctx.fillStyle = "#081321";
        ctx.fill();
        ctx.strokeStyle = "rgba(203, 219, 238, 0.72)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else {
        ctx.fillStyle = "rgba(170, 190, 213, 0.75)";
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // 高亮当前方案路线：外发光底 → 实线主线 → 流动虚线表示行车方向
  function drawActiveRoute(ctx, result, now) {
    result.legs.forEach((leg, legIndex) => {
      const line = state.lineById.get(leg.lineId);
      const color = line?.color || "#7dd3fc";
      const points = leg.stations
        .map((id) => state.stationById.get(id))
        .filter(Boolean)
        .map(project);
      if (points.length < 2) return;

      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      ctx.beginPath();
      points.forEach((point, i) => {
        if (i === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.strokeStyle = hexToRgba(color, 0.2);
      ctx.lineWidth = 15;
      ctx.shadowColor = color;
      ctx.shadowBlur = 22;
      ctx.stroke();

      ctx.beginPath();
      points.forEach((point, i) => {
        if (i === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.shadowBlur = 0;
      ctx.strokeStyle = color;
      ctx.lineWidth = 4.2;
      ctx.stroke();

      ctx.beginPath();
      points.forEach((point, i) => {
        if (i === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.strokeStyle = "rgba(255,255,255,0.48)";
      ctx.lineWidth = 1.1;
      ctx.setLineDash([2.5, 10]);
      ctx.lineDashOffset = -((now / 38 + legIndex * 5) % 12.5);
      ctx.stroke();
      ctx.restore();
    });

    // 路线上的站点
    const uniqueStations = [];
    const seen = new Set();
    for (const id of result.stationPath) {
      if (!seen.has(id)) {
        seen.add(id);
        uniqueStations.push(state.stationById.get(id));
      }
    }
    for (const station of uniqueStations) {
      if (!station) continue;
      const point = project(station);
      ctx.beginPath();
      ctx.arc(point.x, point.y, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(248, 253, 255, 0.96)";
      ctx.fill();
      ctx.strokeStyle = "rgba(5, 13, 24, 0.8)";
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }

    // 换乘点
    for (let i = 0; i < result.legs.length - 1; i += 1) {
      const leg = result.legs[i];
      const next = state.lineById.get(result.legs[i + 1].lineId);
      const station = state.stationById.get(leg.stations[leg.stations.length - 1]);
      if (!station) continue;
      const point = project(station);
      ctx.save();
      ctx.shadowColor = next?.color || "#fbbf24";
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 5.3, 0, Math.PI * 2);
      ctx.fillStyle = "#071321";
      ctx.fill();
      ctx.strokeStyle = next?.color || "#fbbf24";
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(point.x, point.y, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = "#f8fdff";
      ctx.fill();
      ctx.restore();
    }

    drawMovingBus(ctx, result, now);
  }

  // 沿路线匀速移动的“当前车辆”光点：按路径总长插值，7.6 秒跑完一圈
  function drawMovingBus(ctx, result, now) {
    const segments = [];
    for (const leg of result.legs) {
      const line = state.lineById.get(leg.lineId);
      const color = line?.color || "#7dd3fc";
      for (let i = 0; i + 1 < leg.stations.length; i += 1) {
        const a = state.stationById.get(leg.stations[i]);
        const b = state.stationById.get(leg.stations[i + 1]);
        if (!a || !b) continue;
        segments.push({ a: project(a), b: project(b), color });
      }
    }
    if (!segments.length) return;
    const lengths = segments.map((seg) => Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y));
    const total = lengths.reduce((sum, value) => sum + value, 0);
    if (total <= 0) return;

    const progress = ((now - state.routeAnimStart) / 7600) % 1;
    let target = progress * total;
    let active = segments[segments.length - 1];
    let point = active.b;
    for (let i = 0; i < segments.length; i += 1) {
      if (target <= lengths[i]) {
        const t = lengths[i] ? target / lengths[i] : 0;
        active = segments[i];
        point = {
          x: lerp(active.a.x, active.b.x, t),
          y: lerp(active.a.y, active.b.y, t),
        };
        break;
      }
      target -= lengths[i];
    }

    ctx.save();
    ctx.beginPath();
    ctx.arc(point.x, point.y, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = hexToRgba(active.color, 0.14);
    ctx.fill();
    ctx.shadowColor = active.color;
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = hexToRgba(active.color, 0.95);
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 站名标注：按优先级（换乘站 > 路线站 > 换乘枢纽 > 普通站）依次尝试排布，
   * 与已放置标签或上下工具条冲突时直接跳过，避免文字重叠
   */
  function drawLabels(ctx, result) {
    if (!state.stations.length) return;
    if (!state.labels) return;

    const routeStations = new Set(result?.stationPath || []);
    const transferStations = new Set();
    if (result) {
      for (let i = 0; i < result.legs.length - 1; i += 1) {
        const leg = result.legs[i];
        transferStations.add(leg.stations[leg.stations.length - 1]);
      }
    }

    const candidates = state.stations
      .filter((station) => station.id !== state.from && station.id !== state.to)
      .map((station) => {
        let priority = 3;
        if (transferStations.has(station.id)) priority = 0;
        else if (routeStations.has(station.id)) priority = 1;
        else if (station.lines.length > 1) priority = 2;
        return { station, priority };
      })
      .sort((a, b) => a.priority - b.priority || a.station.id - b.station.id);

    const boxes = [];
    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const { station, priority } of candidates) {
      const point = project(station);
      if (
        point.x < 0 ||
        point.y < 0 ||
        point.x > state.width ||
        point.y > state.height
      ) {
        continue;
      }
      ctx.font =
        priority <= 1
          ? '600 10px "Segoe UI", "Microsoft YaHei", sans-serif'
          : '10px "Segoe UI", "Microsoft YaHei", sans-serif';
      const text = station.name;
      const width = ctx.measureText(text).width;
      let x = point.x + 6;
      if (x + width > state.width - 8) x = point.x - 6 - width;
      const box = { x: x - 2, y: point.y - 7.5, w: width + 4, h: 14 };
      if (
        box.y < 58 ||
        box.y + box.h > state.height - 56 ||
        boxes.some(
          (other) =>
            box.x < other.x + other.w &&
            box.x + box.w > other.x &&
            box.y < other.y + other.h &&
            box.y + box.h > other.y,
        )
      ) {
        continue;
      }
      boxes.push(box);

      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(3, 8, 16, 0.9)";
      ctx.strokeText(text, x, point.y + 0.5);
      if (priority === 0) ctx.fillStyle = "rgba(242, 249, 255, 0.96)";
      else if (priority === 1) ctx.fillStyle = "rgba(213, 230, 246, 0.86)";
      else if (priority === 2) ctx.fillStyle = "rgba(163, 184, 208, 0.66)";
      else ctx.fillStyle = "rgba(137, 158, 183, 0.52)";
      ctx.fillText(text, x, point.y + 0.5);
    }
    ctx.restore();
  }

  // 起终点标记：取路线首尾站点
  function drawEndpointMarkers(ctx, result, now) {
    const start = state.stationById.get(result.stationPath[0]);
    const end = state.stationById.get(result.stationPath[result.stationPath.length - 1]);
    if (start) drawEndpoint(ctx, start, true, now);
    if (end) drawEndpoint(ctx, end, false, now);
  }

  // 起 / 终点：双层扩散光圈 + “起/终”字标 + 带站名的气泡标签
  function drawEndpoint(ctx, station, isStart, now) {
    const point = project(station);
    const color = isStart ? "#34D399" : "#FB7185";
    const pulse = (now / 1600) % 1;
    for (let i = 0; i < 2; i += 1) {
      const t = (pulse + i * 0.5) % 1;
      ctx.beginPath();
      ctx.arc(point.x, point.y, 12 + t * 18, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(color, 0.32 * (1 - t));
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 11, 0, Math.PI * 2);
    ctx.fillStyle = "#071321";
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.font = '600 9px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.fillText(isStart ? "起" : "终", point.x, point.y + 0.5);
    ctx.restore();

    const label = `${isStart ? "起点" : "终点"} · ${station.name}`;
    ctx.save();
    ctx.font = '600 10px "Segoe UI", "Microsoft YaHei", sans-serif';
    const textWidth = ctx.measureText(label).width;
    const boxW = textWidth + 16;
    const boxH = 22;
    let boxX = point.x - boxW / 2;
    let boxY = point.y - 44;
    if (boxY < 66) boxY = point.y + 32;
    // 避开顶部工具条和底部图例，保证放大后标签也完整可见
    boxX = clamp(boxX, 8, state.width - boxW - 8);
    boxY = clamp(boxY, 64, state.height - 72 - boxH);
    roundedRect(ctx, boxX, boxY, boxW, boxH, 7);
    ctx.fillStyle = "rgba(6, 15, 27, 0.94)";
    ctx.fill();
    ctx.strokeStyle = hexToRgba(color, 0.45);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#eef7ff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, boxX + boxW / 2, boxY + boxH / 2 + 0.5);
    ctx.restore();
  }

  // 鼠标悬停在站点上时的强调圈
  function drawHover(ctx) {
    if (!state.hoverStation) return;
    const station = state.hoverStation;
    const point = project(station);
    ctx.save();
    ctx.beginPath();
    ctx.arc(point.x, point.y, 8, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(point.x, point.y, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // 交互
  // ------------------------------------------------------------------

  // 统一绑定所有交互：表单输入与快捷键、按钮、结果区事件委托、画布手势、弹窗
  function bindEvents() {
    el.fromInput.addEventListener("focus", () => openCombo("from"));
    el.toInput.addEventListener("focus", () => openCombo("to"));
    el.fromInput.addEventListener("input", () => onInput("from"));
    el.toInput.addEventListener("input", () => onInput("to"));
    el.fromInput.addEventListener("keydown", (event) => handleComboKey(event, "from"));
    el.toInput.addEventListener("keydown", (event) => handleComboKey(event, "to"));
    // 点击字段任意处（不含内部按钮）时，把它设为接收地图点选的字段
    [el.fieldFrom, el.fieldTo].forEach((fieldEl) => {
      fieldEl.addEventListener("pointerdown", (event) => {
        if (event.target.closest("button")) return;
        setActiveField(fieldEl === el.fieldFrom ? "from" : "to");
      });
    });

    // 清空按钮：阻止事件冒泡，避免触发字段的 pointerdown 逻辑
    document.querySelectorAll(".clear-input").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        clearEndpoint(button.dataset.clear);
      });
    });

    el.swapBtn.addEventListener("click", swapEndpoints);
    el.queryBtn.addEventListener("click", () => runQuery({ focus: true }));
    el.demoBtn.addEventListener("click", () => {
      applyDemo(state.demoIndex + 1);
    });

    // 结果区用事件委托：切换方案 / 展开途经站点 / 重试，避免每张卡片单独绑定
    el.results.addEventListener("click", (event) => {
      const modeCard = event.target.closest(".mode-card");
      if (modeCard && !modeCard.disabled) {
        switchMode(modeCard.dataset.mode);
        return;
      }
      const toggle = event.target.closest(".stop-toggle");
      if (toggle) {
        const card = toggle.closest(".leg-card");
        const list = card?.querySelector(".stop-list");
        if (list) {
          const expanded = list.classList.toggle("expanded");
          const count = list.querySelectorAll(".stop-item").length;
          toggle.textContent = expanded
            ? "收起途经站点"
            : `展开途经站点（${count} 站）`;
        }
        return;
      }
      const action = event.target.closest("[data-action]");
      if (action) {
        if (action.dataset.action === "retry-network") {
          loadNetwork();
        } else {
          runQuery({ focus: true });
        }
      }
    });

    el.canvas.addEventListener("pointerdown", onPointerDown);
    el.canvas.addEventListener("pointermove", onPointerMove);
    el.canvas.addEventListener("pointerup", onPointerUp);
    el.canvas.addEventListener("pointercancel", onPointerUp);
    el.canvas.addEventListener("pointerleave", () => {
      if (!state.pointer) {
        state.hoverStation = null;
        hideTooltip();
        state.canvas.style.cursor = "grab";
      }
    });
    el.canvas.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const rect = el.canvas.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;
        // 指数缩放：滚轮幅度越大缩放越快，手感比线性更自然
        const factor = Math.exp(-event.deltaY * 0.0015);
        zoomAt(factor, x, y);
      },
      { passive: false },
    );

    // 地图右上角控制按钮：放大 / 缩小 / 全览 / 站名开关
    el.mapControls.addEventListener("click", (event) => {
      const button = event.target.closest("[data-map]");
      if (!button) return;
      const action = button.dataset.map;
      if (action === "zoom-in") {
        zoomAt(1.28, state.width / 2, state.height / 2);
      } else if (action === "zoom-out") {
        zoomAt(1 / 1.28, state.width / 2, state.height / 2);
      } else if (action === "fit") {
        fitMap();
        draw(performance.now());
      } else if (action === "labels") {
        state.labels = !state.labels;
        button.classList.toggle("on", state.labels);
        draw(performance.now());
      }
    });

    // 点击空白处关闭下拉；若只输入未选中，关闭时清空输入框保持与状态一致
    document.addEventListener("pointerdown", (event) => {
      if (!event.target.closest(".field")) {
        const openField = state.openField;
        if (openField && state[openField] == null) {
          // 在下拉框里输入了内容但没选中，关闭时恢复为空，避免输入框与状态不一致
          if (openField === "from") el.fromInput.value = "";
          if (openField === "to") el.toInput.value = "";
        }
        closeCombos();
      }
    });

    // 全局快捷键：Esc 关闭下拉/弹窗；“/” 快速聚焦起点输入
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeCombos();
        if (!el.aboutModal.hidden) closeAbout();
      }
      if (event.key === "/" && document.activeElement?.tagName !== "INPUT") {
        event.preventDefault();
        el.fromInput.focus();
      }
    });

    el.aboutBtn.addEventListener("click", openAbout);
    el.closeAbout.addEventListener("click", closeAbout);
    el.aboutModal.addEventListener("pointerdown", (event) => {
      if (event.target === el.aboutModal) closeAbout();
    });

    window.addEventListener("resize", resizeCanvas);
  }

  // 按下：记录起点并捕获指针，准备区分“拖拽平移”与“点击选站”
  function onPointerDown(event) {
    if (!state.network) return;
    state.viewAnim = null;
    const rect = el.canvas.getBoundingClientRect();
    state.pointer = {
      down: true,
      moved: false,
      startX: event.clientX - rect.left,
      startY: event.clientY - rect.top,
      lastX: event.clientX,
      lastY: event.clientY,
    };
    el.canvas.setPointerCapture?.(event.pointerId);
    el.canvas.classList.add("grabbing");
    hideTooltip();
  }

  // 移动：按住时平移视图（位移超过 3px 才判为拖拽），否则做站点悬停检测
  function onPointerMove(event) {
    const rect = el.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    if (state.pointer?.down) {
      const dx = event.clientX - state.pointer.lastX;
      const dy = event.clientY - state.pointer.lastY;
      if (
        Math.abs(event.clientX - rect.left - state.pointer.startX) > 3 ||
        Math.abs(event.clientY - rect.top - state.pointer.startY) > 3
      ) {
        state.pointer.moved = true;
      }
      if (state.pointer.moved) {
        state.view.x += dx;
        state.view.y += dy;
        state.pointer.lastX = event.clientX;
        state.pointer.lastY = event.clientY;
        state.hoverStation = null;
        el.stationTooltip.classList.remove("show");
        state.canvas.style.cursor = "grabbing";
      }
      return;
    }

    if (!state.network) return;
    const station = stationAt(x, y);
    if (station !== state.hoverStation) {
      state.hoverStation = station;
      if (station) {
        showTooltip(station, x, y);
        state.canvas.style.cursor = "pointer";
      } else {
        hideTooltip();
        state.canvas.style.cursor = "grab";
      }
    } else if (station) {
      positionTooltip(x, y);
    }
  }

  // 抬起：未发生拖拽则视为点击，把站点填入当前高亮字段
  function onPointerUp(event) {
    if (!state.pointer || !state.pointer.down) return;
    const wasMoved = state.pointer.moved;
    const rect = el.canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    state.pointer = null;
    el.canvas.classList.remove("grabbing");
    state.canvas.style.cursor = "grab";

    if (!wasMoved) {
      const station = stationAt(x, y);
      if (station) {
        chooseStation(state.activeField, station.id);
      }
    }
    hideTooltip();
  }

  // 站点悬浮卡：站名 + 经过的线路标签 + 操作提示
  function showTooltip(station, x, y) {
    const lines = station.lines
      .map((id) => state.lineById.get(id))
      .filter(Boolean)
      .map(
        (line) =>
          `<span class="tooltip-line" style="--c:${line.color}">${escapeHtml(line.name)}</span>`,
      )
      .join("");
    el.stationTooltip.innerHTML = `
      <div class="tooltip-name">${escapeHtml(station.name)}</div>
      <div class="tooltip-meta">${station.lines.length} 条线路经过 · 点击填入${state.activeField === "from" ? "起点" : "终点"}</div>
      <div class="tooltip-lines">${lines}</div>`;
    el.stationTooltip.classList.add("show");
    positionTooltip(x, y);
  }

  // 悬浮卡定位：默认在鼠标右下方，越界时翻转到另一侧
  function positionTooltip(x, y) {
    const tooltip = el.stationTooltip;
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    let left = x + 16;
    let top = y + 14;
    if (left + width > state.width - 10) left = x - width - 14;
    if (top + height > state.height - 10) top = y - height - 14;
    tooltip.style.left = `${Math.max(10, left)}px`;
    tooltip.style.top = `${Math.max(10, top)}px`;
  }

  // 隐藏悬浮卡（仅移除 show 类，保留内容）
  function hideTooltip() {
    el.stationTooltip.classList.remove("show");
  }

  // ------------------------------------------------------------------
  // 动画循环 / 工具
  // ------------------------------------------------------------------

  // 渲染循环：推进视图动画 → 重绘 → 请求下一帧（路线上的流动光点依赖它持续动画）
  function loop(now) {
    state.now = now;
    updateViewAnimation(now);
    draw(now);
    requestAnimationFrame(loop);
  }

  // 轻提示：2.8 秒后自动消失，新提示会重置计时器
  function toast(message, type = "info") {
    el.toast.textContent = message;
    el.toast.classList.toggle("error", type === "error");
    el.toast.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.toast.classList.remove("show");
    }, 2800);
  }

  // 打开原理弹窗，并把焦点移到关闭按钮，方便键盘操作
  function openAbout() {
    el.aboutModal.hidden = false;
    el.closeAbout.focus();
  }

  // 关闭原理弹窗，并把焦点还给打开它的按钮
  function closeAbout() {
    el.aboutModal.hidden = true;
    el.aboutBtn.focus();
  }

  // 在 Canvas 上构造圆角矩形路径（供起终点气泡标签使用）
  function roundedRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + width, y, x + width, y + height, radius);
    ctx.arcTo(x + width, y + height, x, y + height, radius);
    ctx.arcTo(x, y + height, x, y, radius);
    ctx.arcTo(x, y, x + width, y, radius);
    ctx.closePath();
  }

  // HTML 转义：所有拼进 innerHTML 的动态文本都必须先过这里
  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  // #rgb 或 #rrggbb 转 rgba(...)，解析失败时回退为浅蓝色
  function hexToRgba(hex, alpha) {
    const value = String(hex).replace("#", "");
    const normalized =
      value.length === 3
        ? value
            .split("")
            .map((char) => char + char)
            .join("")
        : value;
    const number = Number.parseInt(normalized, 16);
    if (Number.isNaN(number)) return `rgba(125, 211, 252, ${alpha})`;
    const r = (number >> 16) & 255;
    const g = (number >> 8) & 255;
    const b = number & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  // 把数值限制在 [min, max] 区间
  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  // 线性插值（视图动画与车辆位置计算共用）
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  // 脚本位于 body 末尾，通常 DOM 已就绪可直接启动；仍在加载则等 DOMContentLoaded
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
