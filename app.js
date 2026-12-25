import * as webllm from "./vendor/web-llm.js";
import * as pdfjsLib from "./vendor/pdf.min.mjs";
import {
  STYLES as BUILTIN, DETAIL, EMR_TOKENS, MAX_INSTR_TOKENS, instrTokens, chunkBudgetChars, splitIntoChunks, groupToFit,
  finalMessages, mapMessages, squashMessages, renderMarkdown,
  countWords, slugify, titleFromMarkdown, cleanSubtitles, unsupportedNumbers
} from "./lib.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.mjs", import.meta.url).href;

const $ = (id) => document.getElementById(id);
const el = {
  input: $("input"), file: $("file"), clearBtn: $("clearBtn"), stats: $("stats"),
  styles: $("styles"), styleHint: $("styleHint"), custom: $("custom"), detail: $("detail"), lang: $("lang"),
  model: $("model"), modelHint: $("modelHint"), progressWrap: $("progressWrap"), bar: $("bar"),
  progressMsg: $("progressMsg"), loadBtn: $("loadBtn"), removeBtn: $("removeBtn"), storage: $("storage"),
  goBtn: $("goBtn"), stopBtn: $("stopBtn"), copyBtn: $("copyBtn"), dlBtn: $("dlBtn"), saveBtn: $("saveBtn"),
  runStatus: $("runStatus"), output: $("output"), work: $("work"), workBody: $("workBody"),
  saved: $("saved"), draftWarn: $("draftWarn"), check: $("check"), instrLabel: $("instrLabel"), instrInfo: $("instrInfo"), keepType: $("keepType"), typeName: $("typeName"), delType: $("delType"), wipeBtn: $("wipeBtn"), banner: $("banner"), netPill: $("netPill"), gpuPill: $("gpuPill")
};

/* ---------- Models (base names; the quantisation is picked to suit the GPU) ---------- */
const MODELS = [
  { base: "Qwen2.5-0.5B-Instruct", name: "Tiny — Qwen 2.5 · 0.5B", size: "≈0.4 GB", note: "Fastest and runs almost anywhere, but notes are rough." },
  { base: "Qwen2.5-1.5B-Instruct", name: "Light — Qwen 2.5 · 1.5B", size: "≈1 GB", note: "Good speed; fine for clean, simple text." },
  { base: "Qwen2.5-3B-Instruct", name: "Balanced — Qwen 2.5 · 3B (general notes)", size: "≈2 GB", note: "Best all-round choice for notes on a normal laptop." },
  { base: "Llama-3.2-3B-Instruct", name: "Balanced — Llama 3.2 · 3B", size: "≈2 GB", note: "Natural writing style; a good second opinion." },
  { base: "Phi-3.5-mini-instruct", name: "Strong — Phi 3.5 mini · 3.8B", size: "≈2.3 GB", note: "Good reasoning for its size; needs about 4 GB of graphics memory." },
  { base: "Llama-3.1-8B-Instruct", name: "Best for clinical notes — Llama 3.1 · 8B", size: "≈4.5 GB", note: "Recommended for EMR notes. Needs about 5–6 GB of graphics memory (a recent laptop GPU or Apple Silicon Mac with 16 GB)." },
  { base: "Qwen2.5-7B-Instruct", name: "Best for clinical notes — Qwen 2.5 · 7B", size: "≈4.3 GB", note: "Strong instruction-following and structure. Needs about 5–6 GB of graphics memory." }
];
const IS_PHONE = /iPhone|iPad|Android/i.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const DEFAULT_MODEL = IS_PHONE ? "Qwen2.5-1.5B-Instruct" : "Qwen2.5-3B-Instruct";

/* Note types you create yourself: {id: {base, label, text}}. Instructions are remembered per note type. */
const readJson = (k) => { try { return JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch { return {}; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { setBanner("Could not save: browser storage is full or blocked."); return false; } };
const MINE = "ona.mytypes.v1", INSTR = "ona.instructions.v1";
let mine = readJson(MINE), instr = readJson(INSTR);
let STYLES = {};
function mergeStyles() {
  STYLES = { ...BUILTIN };
  for (const [id, t] of Object.entries(mine)) if (BUILTIN[t.base]) STYLES[id] = { ...BUILTIN[t.base], base: t.base, label: t.label, mine: true };
}
mergeStyles();
const baseOf = (k) => STYLES[k].base || k;
const instructions = () => el.custom.value.trim();
const isEmr = (k) => STYLES[k] && STYLES[k].group === "emr";

let hasF16 = false;
let engine = null;
let loadedId = null;
let busy = false;
let stopRequested = false;
let currentMd = "";
let currentTitle = "";

const modelId = (base) => `${base}-${hasF16 ? "q4f16_1" : "q4f32_1"}-MLC`;
const selectedModel = () => MODELS.find((m) => m.base === el.model.value) || MODELS[2];

/* ---------- Small helpers ---------- */
function setBanner(html) { if (html) { el.banner.innerHTML = html; el.banner.hidden = false; } else el.banner.hidden = true; }
function status(msg) { el.runStatus.textContent = msg || ""; }
function fmtBytes(n) { return n > 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.round(n / 1e6) + " MB"; }

function updateNet() {
  const on = navigator.onLine;
  el.netPill.textContent = on ? "Online" : "Offline mode";
  el.netPill.className = "pill " + (on ? "" : "ok");
}
window.addEventListener("online", updateNet);
window.addEventListener("offline", updateNet);

async function refreshStorage() {
  try {
    const est = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    el.storage.textContent = `Browser storage in use: ${fmtBytes(est.usage || 0)}${persisted ? " · protected from auto-cleanup" : ""}`;
  } catch { el.storage.textContent = ""; }
}

/* ---------- Step 1: material ---------- */
function updateStats() {
  const text = el.input.value;
  if (!text.trim()) { el.stats.textContent = ""; return; }
  const words = countWords(text);
  const parts = splitIntoChunks(text.trim(), chunkBudgetChars(text.trim(), Math.max(outputTokens(), 900), instrTokens(instructions()))).length;
  el.stats.textContent = `${words.toLocaleString()} words · ${text.length.toLocaleString()} characters · will be read in ${parts} part${parts === 1 ? "" : "s"}`;
}
el.input.addEventListener("input", updateStats);
el.clearBtn.addEventListener("click", () => { el.input.value = ""; updateStats(); });

async function readPdf(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    let s = "";
    for (const it of content.items) { s += it.str; s += it.hasEOL ? "\n" : " "; }
    pages.push(s.replace(/[ \t]+\n/g, "\n").replace(/ {2,}/g, " ").trim());
    status(`Reading PDF “${file.name}”: page ${p} of ${pdf.numPages}`);
  }
  return pages.join("\n\n");
}

async function readFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf") || file.type === "application/pdf") return readPdf(file);
  const raw = await file.text();
  if (/\.(html?|xhtml)$/.test(name)) {
    const doc = new DOMParser().parseFromString(raw, "text/html");
    doc.querySelectorAll("script,style,noscript").forEach((n) => n.remove());
    return (doc.body ? doc.body.innerText || doc.body.textContent : raw).replace(/\n{3,}/g, "\n\n");
  }
  if (/\.(srt|vtt)$/.test(name)) return cleanSubtitles(raw);
  return raw;
}

el.file.addEventListener("change", async () => {
  const files = [...el.file.files];
  el.file.value = "";
  if (!files.length) return;
  const parts = [];
  for (const f of files) {
    try {
      const t = (await readFile(f)).trim();
      if (!t) { parts.push(`=== ${f.name} ===\n(No readable text found. If this is a scanned PDF, it needs OCR first.)`); continue; }
      parts.push(files.length > 1 || el.input.value.trim() ? `=== ${f.name} ===\n${t}` : t);
    } catch (err) {
      parts.push(`=== ${f.name} ===\n(Could not read this file: ${err.message})`);
    }
  }
  el.input.value = [el.input.value.trim(), ...parts].filter(Boolean).join("\n\n");
  status("");
  updateStats();
});

/* ---------- Step 2: style ---------- */
function buildStyles(pick) {
  mergeStyles();
  el.styles.innerHTML = "";
  const groups = { mine: "My note types", emr: "Clinical / EMR notes", general: "General notes" };
  let first = true;
  for (const [gk, gname] of Object.entries(groups)) {
    const items = Object.entries(STYLES).filter(([, v]) => (v.mine ? "mine" : v.group) === gk);
    if (!items.length) continue;
    const h = document.createElement("div"); h.className = "grp"; h.textContent = gname; el.styles.appendChild(h);
    for (const [key, s] of items) {
      const lab = document.createElement("label");
      lab.className = "chip";
      lab.innerHTML = `<input type="radio" name="style" value="${key}" ${(pick ? key === pick : first) ? "checked" : ""}><span></span>`;
      lab.querySelector("span").textContent = s.label;
      el.styles.appendChild(lab); first = false;
    }
  }
  syncStyle();
}
el.styles.addEventListener("change", syncStyle);
const currentStyle = () => (document.querySelector('input[name="style"]:checked') || {}).value || "summary";
// Room to reserve for the answer, so the source and the notes both fit in the model's window.
function outputTokens() {
  const k = currentStyle();
  return isEmr(k) ? EMR_TOKENS : STYLES[k].needsInstr ? 1200 : DETAIL[el.detail.value].tokens;
}
el.detail.addEventListener("change", updateStats);
function syncStyle() {
  const k = currentStyle();
  el.styleHint.textContent = STYLES[k].hint;
  const s = STYLES[k];
  if (s.mine) el.styleHint.textContent = `Your own version of “${BUILTIN[s.base].label}”.`;
  el.custom.value = (s.mine ? mine[k].text : instr[k]) || "";
  el.instrLabel.textContent = s.needsInstr ? "Your instructions" : "Your instructions (optional)";
  el.detail.disabled = !!s.needsInstr || isEmr(k);
  el.delType.hidden = !s.mine;
  showInstrInfo();
  el.draftWarn.hidden = !isEmr(k);
  updateStats();
}

function showInstrInfo() {
  const n = instrTokens(instructions());
  el.instrInfo.textContent = n > MAX_INSTR_TOKENS
    ? "Too long for the model to follow. Please shorten it."
    : n ? "Remembered for this note type on this device." : "";
}
el.custom.addEventListener("input", () => {
  const k = currentStyle();
  if (STYLES[k].mine) { mine[k].text = el.custom.value; writeJson(MINE, mine); }
  else { instr[k] = el.custom.value; writeJson(INSTR, instr); }
  showInstrInfo(); updateStats();
});
el.keepType.addEventListener("click", () => {
  const label = el.typeName.value.trim().slice(0, 40), text = instructions();
  if (!text) { setBanner("Write your instructions first, then save them as a note type."); return; }
  if (!label) { setBanner("Give your note type a name first."); el.typeName.focus(); return; }
  const k = currentStyle(), id = "my" + Date.now();
  mine[id] = { base: baseOf(k), label, text };
  if (!writeJson(MINE, mine)) { delete mine[id]; return; }
  el.typeName.value = ""; setBanner(""); buildStyles(id); status(`Saved “${label}” as a note type.`);
});
el.delType.addEventListener("click", () => {
  const k = currentStyle();
  if (!STYLES[k].mine || !confirm(`Delete your note type “${STYLES[k].label}”?`)) return;
  const back = baseOf(k);
  delete mine[k]; writeJson(MINE, mine); buildStyles(back);
});

/* ---------- Step 3: model ---------- */
async function buildModelMenu() {
  const prev = el.model.value || DEFAULT_MODEL;
  el.model.innerHTML = "";
  for (const m of MODELS) {
    let cached = false;
    try { cached = await webllm.hasModelInCache(modelId(m.base)); } catch { /* ignore */ }
    const o = document.createElement("option");
    o.value = m.base;
    o.textContent = `${m.name} · ${m.size}${cached ? " · ✓ downloaded" : ""}`;
    o.dataset.cached = cached ? "1" : "";
    el.model.appendChild(o);
  }
  el.model.value = MODELS.some((m) => m.base === prev) ? prev : DEFAULT_MODEL;
  syncModelUi();
}
function syncModelUi() {
  const m = selectedModel();
  const cached = el.model.selectedOptions[0]?.dataset.cached === "1";
  const loaded = engine && loadedId === modelId(m.base);
  el.modelHint.textContent = m.note + (cached ? " Already stored on this device, so it works offline." : ` First use downloads ${m.size} once (needs internet), then it is stored.`);
  el.removeBtn.hidden = !cached;
  el.loadBtn.textContent = loaded ? "Model is loaded ✓" : cached ? "Load model" : `Download ${m.size} & load`;
  el.loadBtn.disabled = busy || loaded;
}
el.model.addEventListener("change", syncModelUi);

async function ensureModel() {
  const id = modelId(selectedModel().base);
  if (engine && loadedId === id) return;
  if (engine) { try { await engine.unload(); } catch { /* ignore */ } engine = null; loadedId = null; }
  el.progressWrap.hidden = false; el.progressMsg.hidden = false; el.bar.style.width = "0%";
  el.progressMsg.textContent = "Starting…";
  try { await navigator.storage?.persist?.(); } catch { /* ignore */ }
  engine = await webllm.CreateMLCEngine(id, {
    initProgressCallback: (p) => {
      el.bar.style.width = Math.round((p.progress || 0) * 100) + "%";
      el.progressMsg.textContent = p.text || "";
    }
  });
  loadedId = id;
  el.progressMsg.textContent = "Model ready.";
  setTimeout(() => { if (!busy) { el.progressWrap.hidden = true; el.progressMsg.hidden = true; } }, 1500);
  await buildModelMenu();
  refreshStorage();
}

el.loadBtn.addEventListener("click", async () => {
  if (busy) return;
  busy = true; syncModelUi(); el.goBtn.disabled = true;
  try { await ensureModel(); } catch (err) { showError(err); }
  busy = false; el.goBtn.disabled = false; syncModelUi();
});

el.removeBtn.addEventListener("click", async () => {
  const m = selectedModel();
  if (!confirm(`Remove ${m.name} from this browser? You will need internet to download it again.`)) return;
  if (engine && loadedId === modelId(m.base)) { try { await engine.unload(); } catch { /* ignore */ } engine = null; loadedId = null; }
  try { await webllm.deleteModelAllInfoInCache(modelId(m.base)); } catch (e) { showError(e); }
  await buildModelMenu(); refreshStorage();
});

/* ---------- Running the AI ---------- */
function showError(err) {
  const msg = String(err && err.message ? err.message : err);
  let help = "";
  if (/memory|OOM|allocation|buffer|device lost|DeviceLost/i.test(msg)) help = " Your graphics memory may be too small for this model. Pick a smaller model and try again.";
  else if (/fetch|network|Failed to fetch|NetworkError|Load failed/i.test(msg)) help = " This model has not been downloaded yet and there is no internet. Connect once to download it.";
  else if (/WebGPU|adapter/i.test(msg)) help = " This browser or device does not support WebGPU. Use a current Chrome, Edge or Safari.";
  setBanner(`<b>Something went wrong.</b> ${msg.replace(/</g, "&lt;")}${help}`);
  status("");
}

let cutOff = false, anyCutOff = false;
async function ask(messages, maxTokens, onText) {
  await engine.resetChat();
  const stream = await engine.chat.completions.create({
    messages, stream: true, temperature: 0.2, top_p: 0.9, repetition_penalty: 1.05, max_tokens: maxTokens
  });
  let text = "";
  cutOff = false;
  for await (const chunk of stream) {
    const d = chunk.choices?.[0]?.delta?.content;
    if (chunk.choices?.[0]?.finish_reason === "length") { cutOff = true; anyCutOff = true; }
    if (d) { text += d; if (onText) onText(text); }
    if (stopRequested) { try { engine.interruptGenerate(); } catch { /* ignore */ } }
  }
  return text.trim();
}

let paintQueued = false;
function paintOutput(md) {
  currentMd = md;
  if (paintQueued) return;
  paintQueued = true;
  requestAnimationFrame(() => {
    paintQueued = false;
    el.output.className = "md";
    el.output.innerHTML = renderMarkdown(currentMd);
  });
}

function setBusy(on) {
  busy = on;
  el.goBtn.hidden = on; el.stopBtn.hidden = !on;
  el.goBtn.disabled = on;
  [el.loadBtn, el.model, el.removeBtn].forEach((b) => (b.disabled = on));
  if (!on) syncModelUi();
}

function showCheck(out, source, finalCut, partCut) {
  const msgs = [];
  if (finalCut) msgs.push("These notes were cut off because the model ran out of room. The end is missing.");
  else if (partCut) msgs.push("Notes on at least one part of the source were cut off, so details may be missing.");
  const odd = unsupportedNumbers(out, source);
  if (odd.length) msgs.push(`Numbers in the notes that are not in your source: ${odd.slice(0, 30).join(", ")}. Check each one.`);
  el.check.textContent = msgs.join(" ");
  el.check.hidden = !msgs.length;
}

async function makeNotes() {
  const text = el.input.value.trim();
  setBanner("");
  if (!text) { setBanner("Paste some text or load a file first."); return; }
  const style = currentStyle(), detail = el.detail.value, lang = el.lang.value, custom = el.custom.value.trim();
  if (STYLES[style].needsInstr && !custom) { setBanner("Type your instructions in the box under the note types."); return; }
  if (instrTokens(custom) > MAX_INSTR_TOKENS) { setBanner("Your instructions are too long for the model to follow. Please shorten them."); return; }

  stopRequested = false; anyCutOff = false;
  el.check.hidden = true;
  setBusy(true);
  el.work.hidden = true; el.workBody.innerHTML = "";
  el.copyBtn.disabled = el.dlBtn.disabled = el.saveBtn.disabled = true;
  currentMd = ""; el.output.className = "md empty"; el.output.textContent = "Working…";

  try {
    status("Loading the model…");
    await ensureModel();

    const finalTokens = outputTokens();
    const budget = chunkBudgetChars(text, Math.max(finalTokens, 900), instrTokens(custom));
    const chunks = splitIntoChunks(text, budget);
    const clinical = isEmr(style);
    let material = text, fromNotes = false;

    if (chunks.length > 1) {
      // Long material: read each part, then merge the notes (map → reduce).
      let notes = [];
      el.work.hidden = false;
      for (let i = 0; i < chunks.length; i++) {
        if (stopRequested) throw new Error("Stopped.");
        status(`Reading part ${i + 1} of ${chunks.length}…`);
        const n = await ask(mapMessages({ chunk: chunks[i], i: i + 1, n: chunks.length, lang, clinical, custom }), 900);
        notes.push(n);
        el.workBody.innerHTML = renderMarkdown(notes.map((x, k) => `**Part ${k + 1}**\n\n${x}`).join("\n\n---\n\n"));
      }
      let guard = 0;
      while (notes.join("\n\n").length > budget && guard++ < 10) {
        const groups = groupToFit(notes, budget);
        if (groups.length === notes.length) break;       // nothing could be merged
        const merged = [];
        for (let g = 0; g < groups.length; g++) {
          if (stopRequested) throw new Error("Stopped.");
          status(`Condensing notes (round ${guard}, group ${g + 1} of ${groups.length})…`);
          merged.push(groups[g].length === 1 ? groups[g][0] : await ask(squashMessages({ notes: groups[g].join("\n\n"), lang, clinical }), 800));
        }
        notes = merged;
      }
      material = notes.join("\n\n"); fromNotes = true;
    }

    status("Writing your notes…");
    const out = await ask(finalMessages({ style: baseOf(style), detail, lang, custom, material, fromNotes }), finalTokens, paintOutput);
    paintOutput(out);
    await new Promise((r) => requestAnimationFrame(r));
    showCheck(out, text, cutOff, anyCutOff);
    currentTitle = titleFromMarkdown(out, text.slice(0, 50));
    el.copyBtn.disabled = el.dlBtn.disabled = el.saveBtn.disabled = !out;
    status(stopRequested ? "Stopped. What was written so far is shown." : `Done. ${countWords(out).toLocaleString()} words of notes.${clinical ? " Draft: review before signing." : ""}`);
  } catch (err) {
    if (String(err.message) === "Stopped.") {
      status("Stopped.");
      if (currentMd) { el.copyBtn.disabled = el.dlBtn.disabled = el.saveBtn.disabled = false; } else { el.output.className = "md empty"; el.output.textContent = "Stopped before any notes were written."; }
    } else {
      el.output.className = "md empty"; el.output.textContent = "Your notes will appear here.";
      showError(err);
    }
  } finally {
    setBusy(false);
  }
}

el.goBtn.addEventListener("click", makeNotes);
el.stopBtn.addEventListener("click", () => { stopRequested = true; try { engine?.interruptGenerate(); } catch { /* ignore */ } status("Stopping…"); });

/* ---------- Output actions & saved notes ---------- */
el.copyBtn.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(currentMd); status("Copied to clipboard."); }
  catch { const r = document.createRange(); r.selectNodeContents(el.output); const s = getSelection(); s.removeAllRanges(); s.addRange(r); status("Selected. Press Ctrl/Cmd+C to copy."); }
});
el.dlBtn.addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([currentMd], { type: "text/markdown" }));
  a.download = slugify(currentTitle) + ".md";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

const KEY = "ona.saved.v1";
const loadSaved = () => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
function storeSaved(list) { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 100))); } catch { setBanner("Could not save: browser storage is full or blocked."); } }

el.saveBtn.addEventListener("click", () => {
  const list = loadSaved();
  list.unshift({ id: Date.now(), title: currentTitle || "Notes", style: STYLES[currentStyle()].label, date: new Date().toLocaleString(), md: currentMd });
  storeSaved(list); renderSaved(); status("Saved on this device.");
});

function renderSaved() {
  const list = loadSaved();
  el.saved.innerHTML = "";
  el.wipeBtn.hidden = !list.length;
  if (!list.length) { el.saved.innerHTML = '<p class="empty-saved">Nothing saved yet. Press “Save” on a set of notes to keep it here.</p>'; return; }
  for (const n of list) {
    const row = document.createElement("div");
    row.className = "saved-item";
    const info = document.createElement("div");
    const b = document.createElement("b"); b.textContent = n.title;
    const s = document.createElement("small"); s.textContent = `${n.style} · ${n.date}`;
    info.append(b, s);
    const btns = document.createElement("div"); btns.className = "row tight";
    const open = document.createElement("button"); open.className = "btn ghost small"; open.textContent = "Open";
    open.onclick = () => { el.check.hidden = true; currentMd = n.md; currentTitle = n.title; el.output.className = "md"; el.output.innerHTML = renderMarkdown(n.md); el.copyBtn.disabled = el.dlBtn.disabled = el.saveBtn.disabled = false; el.work.hidden = true; status("Opened a saved note."); scrollTo({ top: 0, behavior: "smooth" }); };
    const del = document.createElement("button"); del.className = "btn ghost small danger"; del.textContent = "Delete";
    del.onclick = () => { storeSaved(loadSaved().filter((x) => x.id !== n.id)); renderSaved(); };
    btns.append(open, del);
    row.append(info, btns);
    el.saved.appendChild(row);
  }
}

el.wipeBtn.addEventListener("click", () => {
  if (!confirm("Erase every saved note from this browser? This cannot be undone.")) return;
  localStorage.removeItem(KEY); renderSaved(); status("Saved notes erased from this browser.");
});

/* ---------- Start-up ---------- */
async function init() {
  updateNet();
  buildStyles();
  renderSaved();
  updateStats();

  if (!("gpu" in navigator)) {
    el.gpuPill.textContent = "No WebGPU"; el.gpuPill.className = "pill warn";
    setBanner("<b>This browser can't run the AI.</b> It needs WebGPU. Use an up-to-date <b>Chrome or Edge</b> on a computer, Chrome on a recent Android phone, or Safari on iOS 26 or later.");
    el.goBtn.disabled = el.loadBtn.disabled = true;
  } else {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw new Error("no adapter");
      hasF16 = adapter.features.has("shader-f16");
      el.gpuPill.textContent = hasF16 ? "GPU ready" : "GPU ready (compat mode)"; el.gpuPill.className = "pill ok";
    } catch {
      el.gpuPill.textContent = "No GPU found"; el.gpuPill.className = "pill warn";
      setBanner("<b>No usable graphics adapter was found.</b> Try Chrome or Edge, update your graphics drivers, or enable hardware acceleration in browser settings.");
      el.goBtn.disabled = el.loadBtn.disabled = true;
    }
  }
  await buildModelMenu();
  refreshStorage();

  if ("serviceWorker" in navigator) {
    try { await navigator.serviceWorker.register("sw.js"); } catch { /* needs localhost or https */ }
  }
}
init();
