const API = "https://api.shxgjqaq.com/stock-strategies";
const PERIODS = [
  ["3m", "三个月回测截图"],
  ["6m", "六个月回测截图"],
  ["1y", "一年回测截图"],
  ["3y", "三年回测截图"],
];
const KIND_LABELS = { optimization: "策略优化", note: "普通笔记" };
const STRATEGY_ID = new URLSearchParams(window.location.search).get("id") || "";
const VALID_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(STRATEGY_ID);
const DETAIL_API = API + "/" + encodeURIComponent(STRATEGY_ID);
const LOG_API = DETAIL_API + "/logs";
const $ = (selector) => document.querySelector(selector);
const dialog = $("#imageDialog");
const fullImage = $("#fullImage");
const form = $("#logForm");
const saveButton = $("#saveLog");
const refreshButton = $("#refreshLogs");
const moreButton = $("#moreLogs");
const logsStatus = $("#logsStatus");
const formStatus = $("#logFormStatus");
const logList = $("#logList");

let strategy = null;
let documentVersion = 0;
let logs = [];
let nextCursor = null;
// Only advance this cursor after a server read. Publishing may return a later id
// than another visitor's unseen entry, so a write must not advance it.
let liveCursor = 0;
let loadingDetail = false;
let loadingLogs = false;
let saving = false;
let loadedLogs = false;
let refreshTimer = null;
const editor = StockDocumentEditor.create($("#logContent"), {
  label: "记录内容", placeholder: "记录策略调整、回测变化、交易心得或待验证的想法…",
  limit: 10000, onChange: updateControls,
});

$("#retryDetail").addEventListener("click", loadDetail);
$("#closeImage").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => fullImage.removeAttribute("src"));
refreshButton.addEventListener("click", () => syncLogs(true));
moreButton.addEventListener("click", loadOlderLogs);
form.addEventListener("submit", saveLog);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && strategy) syncLogs(false);
});
window.addEventListener("pagehide", () => window.clearInterval(refreshTimer));
window.addEventListener("pageshow", (event) => {
  if (event.persisted && strategy) {
    startAutoRefresh();
    syncLogs(false);
  }
});
loadDetail();

function formatDate(value) {
  return new Date(value).toLocaleString("zh-CN", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error || "云端服务暂时不可用，请稍后重试。");
  return body;
}

function setDetailStatus(message, kind = "") {
  const status = $("#detailStatus");
  status.textContent = message;
  status.className = "panel detail-status " + kind;
  status.hidden = !message;
}

function startAutoRefresh() {
  window.clearInterval(refreshTimer);
  refreshTimer = window.setInterval(() => {
    if (document.visibilityState === "visible") syncLogs(false);
  }, 30000);
}

async function loadDetail() {
  if (loadingDetail) return;
  if (!VALID_ID) {
    setDetailStatus("策略地址无效，请返回策略库重新选择。", "error");
    return;
  }
  loadingDetail = true;
  $("#retryDetail").hidden = true;
  setDetailStatus("正在读取策略详情…");
  try {
    const data = await apiRequest(DETAIL_API);
    if (data.strategy?.id !== STRATEGY_ID) throw new Error("未能读取策略详情。");
    strategy = data.strategy;
    documentVersion = data.documentVersion;
    renderDetail();
    $("#detailWorkspace").hidden = false;
    setDetailStatus("");
    startAutoRefresh();
    await syncLogs(true);
  } catch (error) {
    setDetailStatus(error.message || "策略加载失败。", "error");
    $("#retryDetail").hidden = false;
  } finally {
    loadingDetail = false;
  }
}

function openDocumentImage(url, label) {
  $("#imageTitle").textContent = label;
  fullImage.src = url;
  fullImage.alt = label;
  dialog.showModal();
}

function renderDetail() {
  document.title = strategy.name + " · A股策略库";
  $("#detailName").textContent = strategy.name;
  $("#detailMeta").textContent = "创建于 " + formatDate(strategy.created_at);
  StockDocumentEditor.render($("#detailContent"), strategy, DETAIL_API, openDocumentImage);
  for (const [key, selector] of [["selection", "#detailSelection"], ["buy", "#detailBuy"], ["sell", "#detailSell"]]) {
    const container = $(selector);
    const section = strategy.sections?.[key];
    container.classList.toggle("empty-module", !section);
    if (section) StockDocumentEditor.render(container, section, DETAIL_API, openDocumentImage);
    else container.textContent = "暂无单独记录";
  }
  const screenshots = $("#detailScreenshots");
  screenshots.replaceChildren();
  for (const [period, labelText] of PERIODS) {
    if (!strategy.periods.includes(period)) continue;
    const url = DETAIL_API + "/images/" + period;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "screenshot";
    const image = document.createElement("img");
    image.src = url;
    image.alt = labelText;
    image.loading = "lazy";
    const label = document.createElement("span");
    label.textContent = labelText + " · 点击查看";
    button.append(image, label);
    button.addEventListener("click", () => {
      $("#imageTitle").textContent = strategy.name + " · " + labelText;
      fullImage.alt = labelText;
      fullImage.src = url;
      dialog.showModal();
    });
    screenshots.append(button);
  }
  if (!screenshots.children.length) screenshots.textContent = "暂无回测截图。";
}

function mergeLogs(incoming) {
  const byId = new Map(logs.map((log) => [log.id, log]));
  for (const log of incoming) byId.set(log.id, log);
  const changed = byId.size !== logs.length || incoming.some((log) => !logs.some((old) => old.id === log.id &&
    old.content === log.content && old.kind === log.kind && JSON.stringify(old.blocks) === JSON.stringify(log.blocks)));
  logs = [...byId.values()].sort((a, b) => b.id - a.id);
  return changed;
}

function setLogStatus(message, kind = "") {
  logsStatus.textContent = message;
  logsStatus.className = "field-hint " + kind;
}

function setFormStatus(message, kind = "") {
  formStatus.textContent = message;
  formStatus.className = kind;
}

function readyStatus() {
  setLogStatus((logs.length ? "已加载 " + logs.length + " 条记录" : "暂无记录") + " · 每30秒自动同步");
}

function updateControls() {
  refreshButton.disabled = loadingLogs || saving;
  moreButton.disabled = loadingLogs || saving;
  moreButton.hidden = !nextCursor;
  saveButton.disabled = saving || editor.isBusy();
  saveButton.textContent = saving ? "正在保存…" : "保存记录";
  editor.setDisabled(saving);
  form.querySelectorAll('input[name="logKind"]').forEach((input) => { input.disabled = saving; });
}

function renderLogs() {
  logList.replaceChildren();
  if (!logs.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "还没有记录。写下第一次策略优化或笔记吧。";
    logList.append(empty);
  }
  for (const log of logs) {
    const entry = document.createElement("article");
    entry.className = "panel log-entry" + (log.kind === "note" ? " note" : "");
    const header = document.createElement("header");
    header.className = "log-entry-header";
    const type = document.createElement("span");
    type.className = "log-kind";
    type.textContent = KIND_LABELS[log.kind] || "记录";
    const time = document.createElement("time");
    time.dateTime = log.created_at;
    time.textContent = formatDate(log.created_at);
    header.append(type, time);
    const text = document.createElement("div");
    text.className = "document-body log-body";
    StockDocumentEditor.render(text, log, DETAIL_API, openDocumentImage);
    entry.append(header, text);
    logList.append(entry);
  }
  updateControls();
}

async function syncLogs(showProgress = false) {
  if (!strategy || loadingLogs || saving) return;
  loadingLogs = true;
  updateControls();
  if (showProgress || !loadedLogs) setLogStatus("正在读取云端日志…");

  try {
    let changed = false;
    if (!liveCursor) {
      const data = await apiRequest(LOG_API);
      if (!Array.isArray(data.logs)) throw new Error("日志数据格式不正确。");
      changed = mergeLogs(data.logs);
      liveCursor = data.logs.length ? Math.max(...data.logs.map((log) => log.id)) : 0;
      nextCursor = data.nextCursor;
    } else {
      // Drain missed records in ascending id order while retaining older pages
      // already loaded by the visitor. Limit each sync cycle to five pages.
      for (let page = 0; page < 5; page++) {
        const data = await apiRequest(LOG_API + "?after=" + liveCursor);
        if (!Array.isArray(data.logs)) throw new Error("日志数据格式不正确。");
        changed = mergeLogs(data.logs) || changed;
        if (data.logs.length) liveCursor = Math.max(...data.logs.map((log) => log.id), liveCursor);
        if (!data.nextAfter || !data.logs.length) break;
      }
    }
    if (changed || !loadedLogs) renderLogs();
    loadedLogs = true;
    readyStatus();
  } catch (error) {
    // Do not discard records or the unfinished draft when a refresh fails.
    if (logs.length) renderLogs();
    setLogStatus((error.message || "同步失败。") + " 请点击刷新重试。", "error");
  } finally {
    loadingLogs = false;
    updateControls();
  }
}

async function loadOlderLogs() {
  if (loadingLogs || saving || !nextCursor) return;
  loadingLogs = true;
  updateControls();
  try {
    const data = await apiRequest(LOG_API + "?before=" + encodeURIComponent(nextCursor));
    if (!Array.isArray(data.logs)) throw new Error("日志数据格式不正确。");
    mergeLogs(data.logs);
    nextCursor = data.nextCursor;
    renderLogs();
    readyStatus();
  } catch (error) {
    setLogStatus((error.message || "加载失败。") + " 请重试。", "error");
  } finally {
    loadingLogs = false;
    updateControls();
  }
}

async function saveLog(event) {
  event.preventDefault();
  if (saving || !strategy || editor.isBusy()) return;
  const draft = editor.value();
  const kind = form.querySelector('input[name="logKind"]:checked')?.value;
  if (!draft.valid || !Object.hasOwn(KIND_LABELS, kind)) {
    setFormStatus("请填写内容并选择类别（最多10000字、8张图片）。", "error");
    return;
  }
  if (draft.imageCount && documentVersion !== 1) {
    setFormStatus("图文服务尚未就绪，请稍后重试。草稿会保留。", "error");
    // Check again without reloading the page or losing the draft.
    try { documentVersion = (await apiRequest(DETAIL_API)).documentVersion; } catch {}
    return;
  }
  saving = true;
  updateControls();
  setFormStatus("正在保存到云端…");
  try {
    const data = await apiRequest(LOG_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, content: draft.content || "（图片内容）", blocks: draft.blocks }),
    });
    if (!data.log?.id) throw new Error("服务器未确认保存，请刷新日志检查。");
    mergeLogs([data.log]);
    renderLogs();
    editor.clear();
    setFormStatus("记录已保存到云端。", "success");
    readyStatus();
  } catch (error) {
    setFormStatus(error.message || "保存失败，草稿仍在，请重试。", "error");
  } finally {
    saving = false;
    updateControls();
    syncLogs(false);
  }
}
