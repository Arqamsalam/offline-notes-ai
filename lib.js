// lib.js — pure helpers (no DOM, no AI) so they can be tested on their own.

export const CTX = 4096; // context window (tokens) the prebuilt models are compiled with

/* ---------- Chunking: cut long text into pieces the model can read ---------- */

export function isMostlyNonLatin(text) {
  const sample = text.slice(0, 20000);
  let letters = 0, nonLatin = 0;
  for (const ch of sample) {
    if (/\p{L}/u.test(ch)) {
      letters++;
      if (!/\p{Script=Latin}/u.test(ch)) nonLatin++;
    }
  }
  return letters > 0 && nonLatin / letters > 0.3;
}

// Urdu / Arabic etc. use many more tokens per character than English.
export function charsPerToken(text) {
  if (isMostlyNonLatin(text)) return 1.5;
  const digits = (text.slice(0, 20000).match(/\d/g) || []).length / Math.min(text.length || 1, 20000);
  return digits > 0.04 ? 2.4 : 3.2; // labs and vitals use more tokens per character
}

export const MAX_INSTR_TOKENS = 900;
export const instrTokens = (t) => (t ? Math.ceil(t.length / charsPerToken(t)) : 0);

export function chunkBudgetChars(text, outTokens = 900, extraTokens = 0) {
  const usable = Math.max(600, CTX - outTokens - 500 - extraTokens); // 500 ≈ instructions overhead
  return Math.floor(usable * charsPerToken(text));
}

export function splitIntoChunks(text, maxChars) {
  const paras = text.replace(/\r\n/g, "\n").split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const pieces = [];
  for (const p of paras) {
    if (p.length <= maxChars) { pieces.push(p); continue; }
    const sentences = p.split(/(?<=[.!?۔؟\n])\s+/);
    let cur = "";
    for (const s of sentences) {
      if (s.length > maxChars) {
        if (cur) { pieces.push(cur); cur = ""; }
        for (let i = 0; i < s.length; i += maxChars) pieces.push(s.slice(i, i + maxChars));
        continue;
      }
      if (cur && (cur + " " + s).length > maxChars) { pieces.push(cur); cur = s; }
      else cur = cur ? cur + " " + s : s;
    }
    if (cur) pieces.push(cur);
  }
  const chunks = [];
  let cur = "";
  for (const p of pieces) {
    if (!cur) cur = p;
    else if ((cur + "\n\n" + p).length <= maxChars) cur += "\n\n" + p;
    else { chunks.push(cur); cur = p; }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

// Group short strings into batches that each fit under maxChars.
export function groupToFit(items, maxChars) {
  const groups = [];
  let cur = [], len = 0;
  for (const it of items) {
    if (cur.length && len + it.length + 2 > maxChars) { groups.push(cur); cur = []; len = 0; }
    cur.push(it); len += it.length + 2;
  }
  if (cur.length) groups.push(cur);
  return groups;
}

/* ---------- Note styles and prompts ---------- */

export const STYLES = {
  summary: {
    group: "general", label: "Key points",
    hint: "A short overview, then the main points as bullets.",
    instr: "a key-point summary: start with a 2–3 sentence overview, then list the main points as bullets"
  },
  study: {
    group: "general",     label: "Study notes",
    hint: "Headings, bullets and a key-terms list. Good for learning.",
    instr: "structured study notes: a title, then sections with clear headings and bullets under each, ending with a short **Key terms** list (term — meaning in plain words)"
  },
  cornell: {
    group: "general",     label: "Cornell notes",
    hint: "Cue questions, concise notes, and a closing summary.",
    instr: "Cornell-style notes with exactly three parts: '## Cue questions' (questions the notes answer), '## Notes' (concise bullets), and '## Summary' (about 3 sentences)"
  },
  simple: {
    group: "general",     label: "Explain simply",
    hint: "Plain-language version with an everyday analogy for each big idea.",
    instr: "an easy-to-understand explanation for a smart beginner. Simplify the wording without changing the meaning. Explain each hard idea in plain words, keep the technical term but define it the first time, and add one everyday analogy per major idea, labelled **Analogy:**. Never let an analogy change the facts"
  },
  cards: {
    group: "general",     label: "Flashcards",
    hint: "Question and answer pairs for revision.",
    instr: "flashcards for revision. Format every card exactly as two lines: '**Q:** the question' then '**A:** the answer', with a blank line between cards"
  },
  actions: {
    group: "general",     label: "Actions & decisions",
    hint: "Decisions made, tasks to do, and open questions.",
    instr: "meeting-style notes with three sections: '## Decisions', '## Action items' (a checklist using '- [ ]', with owner and date only if the text states them), and '## Open questions'. If a section has nothing in the text write 'None found'"
  },

  /* ---- Clinical / EMR note types ---- */
  progress: {
    group: "emr", label: "Progress note (hospitalist)",
    hint: "Daily inpatient note: Subjective, Objective, then a problem-based Assessment & Plan.",
    instr: "a hospitalist daily progress note with these headings in order: '## Interval events / Subjective', '## Objective' (vitals, exam, labs, imaging, micro, meds exactly as given), '## Assessment & Plan' (a one-line summary of the patient, then a numbered problem list; under each problem give the assessment and the plan using only what the text supports), and '## Disposition / Code status' (only if stated)"
  },
  hp: {
    group: "emr", label: "H&P (admission)",
    hint: "Chief complaint, HPI, PMH, meds, allergies, social/family, ROS, exam, data, A&P.",
    instr: "an admission History & Physical with these headings in order: Chief Complaint, HPI, Past Medical/Surgical History, Medications, Allergies, Family History, Social History, Review of Systems, Physical Exam, Data (labs/imaging/ECG), and Assessment & Plan as a numbered problem list"
  },
  discharge: {
    group: "emr", label: "Discharge summary",
    hint: "Diagnoses, hospital course by problem, discharge meds, follow-up, pending results.",
    instr: "a discharge summary with these headings in order: Admission and Discharge Dates, Principal Diagnosis, Secondary Diagnoses, Brief HPI, Hospital Course (by problem), Procedures, Discharge Condition, Discharge Medications (mark new, changed, stopped only if the text says so), Pending Results, Follow-up and Outpatient To-Dos, Patient Instructions"
  },
  consult: {
    group: "emr", label: "Consult note",
    hint: "Reason for consult, focused HPI and exam, impression and recommendations.",
    instr: "a consultation note with these headings in order: Reason for Consultation, HPI, Pertinent History/Medications, Exam, Data, Impression, Recommendations (numbered)"
  },
  soap: {
    group: "emr", label: "SOAP note",
    hint: "Classic Subjective / Objective / Assessment / Plan.",
    instr: "a SOAP note with the four headings: '## S — Subjective', '## O — Objective', '## A — Assessment', '## P — Plan'"
  },
  handoff: {
    group: "emr", label: "I-PASS handoff",
    hint: "Illness severity, Patient summary, Action list, Situation awareness, Synthesis.",
    instr: "an I-PASS handoff with these headings: Illness severity (stable / watcher / unstable, only if the text supports it, otherwise 'Not documented'), Patient summary, Action list (checklist with '- [ ]'), Situation awareness and contingency planning (if X then Y, only if supported), Synthesis by receiver (leave as a prompt for the receiver)"
  },
  customemr: {
    group: "emr", label: "My own EMR format", needsInstr: true,
    hint: "You describe the note. The clinical safety rules still apply.",
    instr: "a clinical note in exactly the format the physician describes in the instructions below"
  },
  patientinfo: {
    group: "emr", label: "Patient instructions",
    hint: "Plain-language instructions for the patient (about 6th-grade reading level).",
    instr: "plain-language instructions written directly to the patient at about a 6th-grade reading level: what happened, medicines, what to do at home, warning signs that need a call or the ER, and follow-up. Use short sentences and no jargon"
  },
  custom: {
    group: "general",     label: "My own instruction", needsInstr: true,
    hint: "Tell the AI exactly what you want.",
    instr: "notes in exactly the form described in the instructions below"
  }
};

export const EMR_TOKENS = 1600;
export const DETAIL = {
  brief:    { words: "Keep it short: roughly 120–200 words.", cards: 8,  tokens: 600 },
  standard: { words: "Aim for roughly 250–450 words.",        cards: 12, tokens: 1000 },
  detailed: { words: "Be thorough: roughly 500–800 words, covering every important point.", cards: 20, tokens: 1500 }
};

const LANG = {
  same: "Write the notes in the same language as the source text.",
  en: "Write the notes in English."
};

export function systemPrompt(lang = "same", clinical = false) {
  const med = clinical ? [
    "You are drafting a clinical note for a physician who will review and sign it.",
    "Use standard medical terminology and accepted abbreviations, and keep it concise and problem-oriented.",
    "Copy every vital sign, lab value, dose, date and unit EXACTLY as written. Never calculate, estimate or round them.",
    "Do NOT add diagnoses, exam findings, medications, allergies or plans that are not in the text. If a required section has no information, write 'Not documented'.",
    "If the text is ambiguous or contradictory, write '[verify: reason]' instead of choosing.",
    "Do not give treatment advice beyond what the text states."
  ] : [];
  return [
    "You are a careful note-taking assistant that works fully offline.",
    "Use ONLY the information in the text you are given. Never invent facts, numbers, names, doses or quotations.",
    "If something is unclear or missing in the text, say so briefly instead of guessing.",
    "Write clean Markdown. Do not add an introduction like 'Sure' or 'Here are'.",
    ...med,
    LANG[lang] || LANG.same
  ].join(" ");
}

function lengthLine(style, detail) {
  const d = DETAIL[detail] || DETAIL.standard;
  return style === "cards" ? `Make about ${d.cards} cards.` : d.words;
}

// The person's own writing instructions. They steer format and wording, never the facts.
function instrBlock(custom) {
  if (!custom) return "";
  return `\n\nThe reader's own instructions. Follow them for format, order, wording and length; where they differ from the format above, they win:\n<<<\n${custom}\n>>>\nThey never allow adding facts: if they ask for something the text does not contain, write 'Not documented'.\n`;
}

// Final pass: turn source text (or merged working notes) into the chosen style.
export function finalMessages({ style, detail, lang, custom, material, fromNotes }) {
  const s = STYLES[style] || STYLES.summary;
  const clinical = s.group === "emr";
  const what = `Turn the text into ${s.instr}.` + instrBlock(custom);
  const intro = fromNotes
    ? "Below are bullet notes taken from consecutive parts of ONE document. Treat them together as the document."
    : "Below is the source text.";
  const user = `${intro}\n\nTask: ${what}\n${s.needsInstr || clinical ? "" : lengthLine(style, detail) + "\n"}\n--- TEXT START ---\n${material}\n--- TEXT END ---`;
  return [{ role: "system", content: systemPrompt(lang, clinical) }, { role: "user", content: user }];
}

// Map pass: pull the facts out of one part of a long document.
export function mapMessages({ chunk, i, n, lang, clinical = false, custom = "" }) {
  const want = custom ? `\n\nThe finished notes will follow these instructions, so be sure to keep any facts they need (do not format the notes yet):\n<<<\n${custom}\n>>>` : "";
  const user = `This is part ${i} of ${n} of a longer document.\n\nTask: extract the important facts, definitions, numbers, names, arguments and conclusions from THIS part as concise bullet notes. Keep specifics, and copy numbers, units, doses and dates exactly. No introduction or conclusion.${want}\n\n--- TEXT START ---\n${chunk}\n--- TEXT END ---`;
  return [{ role: "system", content: systemPrompt(lang, clinical) }, { role: "user", content: user }];
}

// Squash step: merge several bullet-note batches into one shorter batch.
export function squashMessages({ notes, lang, clinical = false }) {
  const user = `Below are bullet notes from consecutive parts of ONE document.\n\nTask: merge them into a single, shorter set of bullet notes. Remove repetition but keep every specific fact, number and name. No introduction.\n\n--- NOTES START ---\n${notes}\n--- NOTES END ---`;
  return [{ role: "system", content: systemPrompt(lang, clinical) }, { role: "user", content: user }];
}

/* ---------- Tiny, safe Markdown renderer ---------- */

export function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function inline(s) {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, "$1<em>$2</em>");
}

export function renderMarkdown(md) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  const stack = [];   // open lists: {type, indent}
  let para = [];
  let table = [];

  const flushPara = () => { if (para.length) { out.push("<p>" + inline(para.join(" ")) + "</p>"); para = []; } };
  const closeTo = (indent) => {
    while (stack.length && stack[stack.length - 1].indent > indent) out.push("</li></" + stack.pop().type + ">");
  };
  const closeAll = () => closeTo(-1);
  const flushTable = () => {
    if (!table.length) return;
    const rows = table.map(r => r.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim()));
    const isSep = r => r.every(c => /^:?-{2,}:?$/.test(c));
    let html = "<table>";
    rows.forEach((r, idx) => {
      if (isSep(r)) return;
      const tag = idx === 0 ? "th" : "td";
      html += "<tr>" + r.map(c => `<${tag}>${inline(c)}</${tag}>`).join("") + "</tr>";
    });
    out.push(html + "</table>");
    table = [];
  };

  for (const raw of lines) {
    const line = raw.replace(/\t/g, "  ");
    if (/^\s*\|.*\|\s*$/.test(line)) { flushPara(); closeAll(); table.push(line); continue; }
    flushTable();
    if (!line.trim()) { flushPara(); continue; }

    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)$/))) {
      flushPara(); closeAll();
      const n = m[1].length + 1;
      out.push(`<h${n}>${inline(m[2])}</h${n}>`);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushPara(); closeAll(); out.push("<hr>"); continue; }
    if ((m = line.match(/^>\s?(.*)$/))) { flushPara(); closeAll(); out.push("<blockquote>" + inline(m[1]) + "</blockquote>"); continue; }

    if ((m = line.match(/^(\s*)([-*+•]|\d+[.)])\s+(.*)$/))) {
      flushPara();
      const indent = m[1].length;
      const type = /\d/.test(m[2]) ? "ol" : "ul";
      let text = m[3];
      let box = "";
      const cb = text.match(/^\[( |x|X)\]\s+(.*)$/);
      if (cb) { box = `<input type="checkbox" disabled${cb[1] !== " " ? " checked" : ""}> `; text = cb[2]; }
      closeTo(indent);
      let top = stack[stack.length - 1];
      if (top && top.indent === indent && top.type !== type) {
        out.push("</li></" + top.type + ">"); stack.pop(); top = stack[stack.length - 1];
      }
      if (!top || top.indent < indent) {
        const start = type === "ol" && parseInt(m[2], 10) > 1 ? ` start="${parseInt(m[2], 10)}"` : "";
        out.push(`<${type}${start}><li>${box}${inline(text)}`);
        stack.push({ type, indent });
      } else {
        out.push(`</li><li>${box}${inline(text)}`);
      }
      continue;
    }

    if (stack.length && /^\s+\S/.test(line)) { out.push(" " + inline(line.trim())); continue; } // list continuation
    closeAll();
    para.push(line.trim());
  }
  flushPara(); flushTable(); closeAll();
  return out.join("\n");
}

/* ---------- Number check: figures in the notes that never appear in the source ---------- */

const numbersIn = (t) => t.replace(/(\d),(?=\d{3}\b)/g, "$1").match(/\d+(?:\.\d+)?/g) || [];

export function unsupportedNumbers(notes, source) {
  const have = new Set(numbersIn(source).map(Number));
  const body = notes.replace(/^\s*(?:[-*#>]+\s*)*(?:\*\*)?\d+[.)]\s+/gm, ""); // ignore list numbering
  return [...new Set(numbersIn(body).filter((n) => !have.has(Number(n))))];
}

/* ---------- Misc ---------- */

export function countWords(text) {
  return (text.match(/\S+/g) || []).length;
}

export function slugify(s) {
  const t = (s || "notes").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 50);
  return t || "notes";
}

export function titleFromMarkdown(md, fallback) {
  const m = md.match(/^\s*#{1,4}\s+(.+)$/m);
  return (m ? m[1] : fallback || "Notes").replace(/\*+/g, "").trim().slice(0, 80);
}

// Strip subtitle timing lines from .srt / .vtt files.
export function cleanSubtitles(text) {
  return text.split(/\r?\n/)
    .filter(l => !/^\d+$/.test(l.trim()) && !/-->/.test(l) && !/^WEBVTT/.test(l))
    .join("\n");
}
