const API = "https://api.shxgjqaq.com/stock-strategies";
const PERIODS = [
  ["3m", "三个月回测截图"],
  ["6m", "六个月回测截图"],
  ["1y", "一年回测截图"],
  ["3y", "三年回测截图"],
];
const $ = (selector) => document.querySelector(selector);

const form = $("#strategyForm");
const entryPanel = $("#entryPanel");
const newButton = $("#newStrategy");
const cancelButton = $("#cancelStrategy");
const publishButton = $("#publishStrategy");
const formStatus = $("#formStatus");
const uploadGrid = $("#uploadGrid");
const list = $("#strategyList");
const listStatus = $("#listStatus");
const refreshButton = $("#refreshStrategies");
const moreButton = $("#loadMore");
const dialog = $("#imageDialog");
const fullImage = $("#fullImage");

const slots = new Map();
let strategies = [];
let nextCursor = null;
let loading = false;
let saving = false;
let documentVersion = 0;
let strategySectionsVersion = 0;
const EDITOR_FIELDS = [
  ["overview", "#strategyContent", "策略内容", "记录策略的核心逻辑、适用场景和持股周期…"],
  ["selection", "#selectionContent", "选股条件", "记录股票范围、筛选指标、排除条件…"],
  ["buy", "#buyContent", "买入信号", "记录买入触发条件、确认规则和执行时机…"],
  ["sell", "#sellContent", "卖出机制", "记录止盈、止损、持股期限及退出规则…"],
];
const editors = new Map(EDITOR_FIELDS.map(([key, selector, label, placeholder]) => [
  key, StockDocumentEditor.create($(selector), { label, placeholder, limit: 20000, onChange: updateControls }),
]));

function editorBusy() {
  return [...editors.values()].some((item) => item.isBusy());
}

function readStrategyDraft() {
  const values = Object.fromEntries([...editors].map(([key, item]) => [key, item.value()]));
  const filled = Object.entries(values).filter(([, item]) => item.content || item.imageCount);
  const sections = Object.fromEntries(filled.filter(([key]) => key !== "overview")
    .map(([key, item]) => [key, { blocks: item.blocks }]));
  return {
    overview: values.overview, sections,
    totalText: filled.reduce((sum, [, item]) => sum + item.textLength, 0),
    totalImages: filled.reduce((sum, [, item]) => sum + item.imageCount, 0),
    hasContent: filled.length > 0,
    valid: filled.every(([, item]) => item.valid),
  };
}

for (const [period, labelText] of PERIODS) {
  const wrapper = document.createElement("div");
  wrapper.className = "upload-slot";
  const label = document.createElement("label");
  label.htmlFor = "file-" + period;
  label.textContent = labelText;
  const input = document.createElement("input");
  input.id = label.htmlFor;
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp";
  const preview = document.createElement("img");
  preview.className = "upload-preview";
  preview.alt = labelText + "预览";
  preview.hidden = true;
  const status = document.createElement("p");
  status.className = "file-status";
  status.textContent = "未选择";
  status.setAttribute("role", "status");
  const remove = document.createElement("button");
  remove.className = "secondary remove-image";
  remove.type = "button";
  remove.textContent = "移除";
  remove.hidden = true;
  wrapper.append(label, input, preview, status, remove);
  uploadGrid.append(wrapper);
  const slot = { period, labelText, input, preview, status, remove, version: 0, pending: false, data: null };
  slots.set(period, slot);
  input.addEventListener("change", () => selectImage(slot));
  remove.addEventListener("click", () => clearSlot(slot));
}

newButton.addEventListener("click", () => {
  entryPanel.hidden = false;
  entryPanel.scrollIntoView({ block: "start", behavior: "smooth" });
  $("#strategyName").focus({ preventScroll: true });
});
cancelButton.addEventListener("click", () => {
  if (saving || editorBusy()) return;
  const draft = readStrategyDraft();
  const dirty = $("#strategyName").value || draft.hasContent ||
    [...slots.values()].some((slot) => slot.pending || slot.data);
  if (dirty && !window.confirm("放弃本次未保存的策略吗？")) return;
  resetForm();
  entryPanel.hidden = true;
  newButton.focus();
});
form.addEventListener("submit", saveStrategy);
refreshButton.addEventListener("click", () => loadStrategies());
moreButton.addEventListener("click", () => loadStrategies(true));
$("#closeImage").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => fullImage.removeAttribute("src"));
loadStrategies();

function setFormStatus(message, kind = "") {
  formStatus.textContent = message;
  formStatus.className = kind;
}

function updateControls() {
  publishButton.disabled = saving || loading || editorBusy() || [...slots.values()].some((slot) => slot.pending);
  publishButton.textContent = saving ? "正在保存…" : "保存策略";
  cancelButton.disabled = saving || editorBusy();
  $("#strategyName").disabled = saving;
  editors.forEach((item) => item.setDisabled(saving));
  const draft = readStrategyDraft();
  const total = $("#moduleTotal");
  total.textContent = "正文合计：" + draft.totalText + " / 20000 字 · " + draft.totalImages + " / 8 图";
  total.classList.toggle("error", draft.totalText > 20000 || draft.totalImages > 8);
  slots.forEach((slot) => {
    slot.input.disabled = saving;
    slot.remove.disabled = saving;
  });
  refreshButton.disabled = loading || saving;
  moreButton.disabled = loading || saving;
}

function clearSlot(slot) {
  slot.version++;
  slot.pending = false;
  slot.data = null;
  slot.preview.hidden = true;
  slot.preview.removeAttribute("src");
  slot.input.value = "";
  slot.status.textContent = "未选择";
  slot.remove.hidden = true;
  updateControls();
}

function resetForm() {
  form.reset();
  editors.forEach((item) => item.clear());
  slots.forEach(clearSlot);
  setFormStatus("");
}

async function selectImage(slot) {
  const file = slot.input.files?.[0];
  if (!file) return;
  const version = ++slot.version;
  slot.pending = true;
  slot.data = null;
  slot.preview.hidden = true;
  slot.preview.removeAttribute("src");
  slot.remove.hidden = false;
  slot.status.textContent = "正在处理截图…";
  setFormStatus("");
  updateControls();
  try {
    const dataUrl = await StockDocumentEditor.prepareImage(file);
    if (slot.version !== version) return;
    slot.data = dataUrl.split(",")[1];
    slot.preview.src = dataUrl;
    slot.preview.hidden = false;
    slot.status.textContent = "已选择 · " + Math.ceil(slot.data.length * 3 / 4 / 1024) + " KB";
  } catch (error) {
    if (slot.version !== version) return;
    slot.input.value = "";
    slot.remove.hidden = true;
    slot.status.textContent = "选择失败";
    setFormStatus(slot.labelText + "：" + (error.message || "无法处理图片。"), "error");
  } finally {
    if (slot.version === version) {
      slot.pending = false;
      updateControls();
    }
  }
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(body?.error || "云端策略服务暂时不可用，请稍后重试。");
  }
  return body;
}

async function saveStrategy(event) {
  event.preventDefault();
  if (saving || loading || editorBusy() || [...slots.values()].some((slot) => slot.pending)) return;
  const name = $("#strategyName").value.trim();
  const draft = readStrategyDraft();
  const images = [...slots.values()].filter((slot) => slot.data)
    .map((slot) => ({ period: slot.period, base64: slot.data }));
  if (!name || !draft.overview.valid) {
    setFormStatus("请填写策略名称和策略内容。", "error");
    return;
  }
  if (!draft.valid || draft.totalText > 20000 || draft.totalImages > 8) {
    setFormStatus("四个正文模块合计最多20000字、8张正文图片。", "error");
    return;
  }
  if (Object.keys(draft.sections).length && strategySectionsVersion !== 1) {
    setFormStatus("策略模块服务尚未就绪，请刷新列表后重试，草稿会保留。", "error");
    return;
  }
  if (draft.totalImages && documentVersion !== 1) {
    setFormStatus("图文服务尚未就绪，请刷新列表后重新保存。草稿会保留。", "error");
    return;
  }
  if (!images.length) {
    setFormStatus("请至少上传一种周期的回测截图。", "error");
    slots.values().next().value.input.focus();
    return;
  }
  saving = true;
  updateControls();
  setFormStatus("正在将策略和截图保存到云端…");
  try {
    const { strategy } = await apiRequest(API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name, content: draft.overview.content || "（图片内容）",
        blocks: draft.overview.blocks, sections: draft.sections, images,
      }),
    });
    if (!strategy?.id) throw new Error("服务器未确认保存，请刷新策略列表检查。");
    resetForm();
    entryPanel.hidden = true;
    // Immediately display the confirmed server record, even if the next refresh fails.
    strategies = [strategy, ...strategies.filter((item) => item.id !== strategy.id)];
    renderStrategies();
    listStatus.textContent = "策略已保存到云端。";
    listStatus.className = "";
    $("#libraryTitle").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    setFormStatus(error.message || "保存失败，请重试。", "error");
  } finally {
    saving = false;
    updateControls();
  }
}

async function loadStrategies(append = false) {
  if (loading || saving || (append && !nextCursor)) return;
  loading = true;
  updateControls();
  listStatus.textContent = "正在加载云端策略…";
  listStatus.className = "";
  try {
    const url = append ? API + "?before=" + encodeURIComponent(nextCursor) : API;
    const data = await apiRequest(url);
    documentVersion = data.documentVersion;
    strategySectionsVersion = data.strategySectionsVersion;
    if (!Array.isArray(data.strategies)) throw new Error("云端策略数据格式不正确。");
    const old = append ? strategies : [];
    strategies = [...old, ...data.strategies.filter((item) => !old.some((previous) => previous.id === item.id))];
    nextCursor = data.nextCursor;
    renderStrategies();
    listStatus.textContent = strategies.length ? "已加载 " + strategies.length + " 条策略" : "暂无策略";
  } catch (error) {
    listStatus.textContent = (error.message || "云端加载失败") + " 请点击刷新重试。";
    listStatus.className = "error";
  } finally {
    loading = false;
    updateControls();
  }
}

function renderStrategies() {
  list.replaceChildren();
  if (!strategies.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "还没有策略。点击「新建策略」保存第一张策略卡片。";
    list.append(empty);
  }
  for (const strategy of strategies) {
    const card = document.createElement("article");
    card.className = "panel strategy-card strategy-card-link";
    const detailUrl = "stock-strategy-detail.html?id=" + encodeURIComponent(strategy.id);
    card.addEventListener("click", (event) => {
      if (event.target.closest("button, a, input, textarea") || window.getSelection()?.toString()) return;
      window.location.href = detailUrl;
    });
    const heading = document.createElement("header");
    heading.className = "card-title";
    const title = document.createElement("h3");
    title.textContent = strategy.name;
    const date = document.createElement("time");
    date.dateTime = strategy.created_at;
    date.textContent = new Date(strategy.created_at).toLocaleString("zh-CN", {
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    heading.append(title, date);
    const content = document.createElement("p");
    content.className = "strategy-content";
    const inlineCount = strategy.blocks?.filter((block) => block.type === "image").length || 0;
    content.textContent = (strategy.content || "") + (inlineCount ? "\n📷 " + inlineCount + " 张正文图片，进入详情查看" : "");
    const screenshotTitle = document.createElement("h4");
    screenshotTitle.className = "card-screenshot-title";
    screenshotTitle.textContent = "回测截图";
    const screenshots = document.createElement("div");
    screenshots.className = "screenshots";
    for (const [period, labelText] of PERIODS) {
      if (!strategy.periods.includes(period)) continue;
      const imageUrl = API + "/" + encodeURIComponent(strategy.id) + "/images/" + period;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "screenshot";
      const image = document.createElement("img");
      image.src = imageUrl;
      image.alt = labelText;
      image.loading = "lazy";
      const label = document.createElement("span");
      label.textContent = labelText;
      button.append(image, label);
      button.addEventListener("click", () => {
        $("#imageTitle").textContent = strategy.name + " · " + labelText;
        fullImage.alt = labelText;
        fullImage.src = imageUrl;
        dialog.showModal();
      });
      screenshots.append(button);
    }
    const footer = document.createElement("footer");
    footer.className = "strategy-card-footer";
    const count = document.createElement("span");
    count.textContent = Number(strategy.log_count || 0) + " 条日志 / 笔记";
    const detail = document.createElement("a");
    detail.className = "detail-link";
    detail.href = detailUrl;
    detail.textContent = "查看详情 →";
    detail.setAttribute("aria-label", "查看 " + strategy.name + " 的详情、日志和笔记");
    footer.append(count, detail);
    card.append(heading, content, screenshotTitle, screenshots, footer);
    list.append(card);
  }
  moreButton.hidden = !nextCursor;
}
