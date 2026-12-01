/* Vishwas Sandalwood Farms: map assistant.
   Type plain instructions such as "make 75/1-5 red and mark it sold" or "change plot 79-24 number to 24A".
   Clear commands are understood right here, instantly. Anything else goes to Claude (online version only),
   which works the map through the same page functions. */
(function () {
  "use strict";
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let A = null, sample = null, turns = [], busy = null;

  // ---------- UI ----------
  const fab = document.createElement("button");
  fab.id = "chatFab"; fab.type = "button"; fab.setAttribute("aria-label", "Open the map assistant");
  fab.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v10H8l-4 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="9" cy="10" r="1.2" fill="currentColor"/><circle cx="12" cy="10" r="1.2" fill="currentColor"/><circle cx="15" cy="10" r="1.2" fill="currentColor"/></svg><span>Assistant</span>`;
  const panel = document.createElement("section");
  panel.id = "chat"; panel.hidden = true; panel.setAttribute("aria-label", "Map assistant");
  panel.innerHTML = `<header><div><b>Map assistant</b><small id="chMode">Understands plot, colour, status and number commands</small></div><button class="x" id="chClose" aria-label="Close assistant">×</button></header>
    <div class="ch-log" id="chLog" aria-live="polite"></div>
    <div class="ch-chips" id="chChips">
      <button type="button">Make 75/1-5 red and mark it sold</button><button type="button">Change plot 79-24 number to 24A</button>
      <button type="button">Show plot 78/3-33</button><button type="button">Colour all of 78/1 light green</button><button type="button">How many plots are sold?</button>
    </div>
    <form id="chForm"><input id="chIn" autocomplete="off" placeholder="e.g. 75/1-12 booked, colour orange" aria-label="Message the assistant"><button class="solid" id="chSend">Send</button></form>`;
  document.body.append(fab, panel);
  const log = panel.querySelector("#chLog");
  const say = (who, html) => { const d = document.createElement("div"); d.className = "msg " + who; d.innerHTML = html; log.append(d); log.scrollTop = log.scrollHeight; return d; };
  fab.onclick = () => { panel.hidden = false; fab.hidden = true; if (!log.children.length) greet(); setTimeout(() => $("#chIn").focus(), 50); };
  panel.querySelector("#chClose").onclick = () => { panel.hidden = true; fab.hidden = false; busy?.abort(); };
  panel.querySelector("#chChips").onclick = e => { const b = e.target.closest("button"); if (b) { $("#chIn").value = b.textContent; $("#chForm").requestSubmit(); } };
  function greet() {
    const s = window.VSF_SESSION;
    say("bot", `Hi${s ? " " + esc(s.username) : ""}! Tell me what to change, for example <i>“75/1-5 red, sold”</i> or <i>“plot 12 in 78/3 number 12A”</i>.` +
      (A && !A.canEdit() ? `<br><small>You have view access: I can find and show plots, but changes need Editor access from the developer.</small>` : ""));
  }
  const show = () => { fab.hidden = !(document.querySelector("#view-map.on") && window.VSF_SESSION); };
  window.addEventListener("vsf:unlocked", () => setTimeout(show, 2500));
  document.addEventListener("click", e => { if (e.target.closest("#tabs,[data-view]")) setTimeout(() => { show(); if (fab.hidden) panel.hidden = true; }, 50); });
  window.addEventListener("vsf:api", () => { A = window.VSF_API; });
  A = window.VSF_API || null;
  (async () => { try { if (window.claude && window.claude.use) { sample = await window.claude.use("sample"); const lim = sample && await sample.limits().catch(() => null); if (!lim || !lim.tools) sample = null; } } catch (_) { sample = null; }
    $("#chMode").textContent = sample ? "Understands plain language · powered by Claude" : "Understands plot, colour, status and number commands"; })();

  // ---------- local understanding ----------
  const BLOCKS = ["74/1", "75/1", "75/2", "78/1", "78/3", "78/4", "79/1", "79"];
  const STATUS_WORDS = [
    [/sold\s*back|buy\s*back|bought\s*back/i, "Sold Back"], [/re-?sale/i, "Resale"], [/agreement/i, "Agreement Done"], [/regist/i, "Registered"],
    [/\bon\s*hold\b|\bhold\b|reserved?/i, "On Hold"], [/cancel/i, "Cancelled"], [/not\s*for\s*sale|blocked/i, "Not for Sale"],
    [/\bbooked\b|\bbook\b|\bbooking\b|token|advance/i, "Booked"], [/\bsold\b/i, "Sold"], [/available|vacant|\bfree\b|unsold/i, "Available"],
  ];
  const COLOUR_ALIASES = { sandalwood: "#c8a27a", sandal: "#c8a27a", skyblue: "skyblue", "light green": "lightgreen", "dark green": "darkgreen", "light blue": "lightblue", "dark blue": "darkblue",
    "light pink": "lightpink", "dark red": "darkred", "light yellow": "#fde68a", "light orange": "#fdba74", "light purple": "#d8b4fe", "light grey": "lightgrey", "light gray": "lightgray", "dark grey": "dimgray", "dark gray": "dimgray", "sky blue": "skyblue", grey: "gray", maroon: "maroon", gold: "gold" };
  const STOP = new Set(["plot", "plots", "make", "mark", "set", "it", "as", "the", "a", "and", "to", "colour", "color", "change", "number", "status", "in", "of", "block", "survey", "all", "show", "find", "with", "please", "is", "be", "tan", "snow", "linen"]);

  function findColour(text) {
    const t = text.toLowerCase();
    const hex = t.match(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b/); if (hex) return hex[0];
    for (const k of Object.keys(COLOUR_ALIASES).sort((a, b) => b.length - a.length)) if (new RegExp("\\b" + k + "\\b").test(t)) return COLOUR_ALIASES[k];
    const words = t.replace(/[^a-z\s]/g, " ").split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
    for (const w of words) if (A.colour(w)) return w;
    return null;
  }
  function plotRefs(text) {
    const out = [], t = text.replace(/[–—]/g, "-");
    const add = (block, no) => {
      block = block === "79/3" || block === "79/4" ? "79" : block;
      const hit = A.plots.find(p => p.kind === "plot" && p.block === block && (String(p.no) === String(no) || A.labelOf(p.id) === String(no)));
      out.push(hit ? { id: hit.id } : { miss: `${block}-${no}` });
    };
    let m; const re1 = /\b(7[4-9]\/\d|79)\s*(?:-|:|\s)\s*(?:plot\s*(?:no\.?)?\s*)?(\d{1,3}[a-z]?)\b/gi;
    while ((m = re1.exec(t))) add(m[1], m[2]);
    const re2 = /\bplot\s*(?:no\.?|number)?\s*(\d{1,3}[a-z]?)\s*(?:in|of|at|from|,)?\s*(?:block|survey)?\s*(7[4-9]\/\d|79)\b/gi;
    while ((m = re2.exec(t))) add(m[2], m[1]);
    if (!out.length) { const bare = t.match(/\bplot\s*(?:no\.?|number)?\s*(\d{1,3})\b/i); if (bare) { const hits = A.plots.filter(p => p.kind === "plot" && String(p.no) === bare[1]); out.push(hits.length === 1 ? { id: hits[0].id } : { ambiguous: bare[1], blocks: hits.map(p => p.block) }); } }
    const seen = new Set(); return out.filter(r => { const k = r.id || r.miss || r.ambiguous; if (seen.has(k)) return false; seen.add(k); return true; });
  }
  function understand(text) {
    const t = text.trim(), lo = t.toLowerCase(), acts = [];
    if (/how many|count|summary|total/.test(lo) && !plotRefs(t).length) return { kind: "counts" };
    const refs = plotRefs(t);
    const numM = lo.match(/(?:number|no\.?|label|rename|renumber)\s*(?:to|as|=|:)?\s*([0-9]{1,3}[a-z]?(?:\/[0-9a-z]+)?)\s*$/i) || lo.match(/(?:number|label)\s+(?:to|as)\s+([0-9a-z/-]{1,12})/i);
    let status = null; for (const [re, s] of STATUS_WORDS) if (re.test(lo)) { status = s; break; }
    if (/not\s*set|clear\s*status|remove\s*status/.test(lo)) status = "";
    const clearCol = /(clear|remove|reset)\s*(the\s*)?(colou?r)/.test(lo);
    const colour = clearCol ? null : findColour(lo.replace(/sold\s*back|on\s*hold|not\s*for\s*sale/g, ""));
    const owner = t.match(/owner\s*(?:is|=|:|to)?\s*([A-Za-z][A-Za-z .']{1,40}?)(?=\s*(?:,|;|\band\b|amount|price|for\s*₹|$))/i);
    const amount = t.match(/(?:amount|price|sold\s*for|for)\s*(?:is|=|:|of)?\s*(₹?\s*[\d,]+(?:\.\d+)?\s*(?:lakh|lakhs|lac|cr|crore|k)?)/i);
    const blockOnly = !refs.length && lo.match(/\b(?:all\s*(?:of)?|whole|entire|block|survey)\s*(7[4-9]\/\d|79)\b/);
    const show = /\b(show|find|where|locate|zoom|go to|open)\b/.test(lo);
    if (blockOnly && colour) return { kind: "block", block: blockOnly[1] === "79/3" || blockOnly[1] === "79/4" ? "79" : blockOnly[1], colour };
    if (!refs.length) return null;
    if (colour) acts.push(["colour", colour]); if (clearCol) acts.push(["clearColour"]);
    if (status !== null) acts.push(["status", status]);
    if (numM && !/\b(7[4-9]\/\d)\b/.test(numM[1])) acts.push(["number", numM[1].toUpperCase()]);
    if (owner) acts.push(["owner", owner[1].trim()]); if (amount && !numM) acts.push(["amount", amount[1].replace(/\s+/g, " ").trim()]);
    if (!acts.length && !show && refs.length) return { kind: "show", refs };
    return { kind: show && !acts.length ? "show" : "do", refs, acts };
  }
  function runLocal(cmd) {
    if (cmd.kind === "counts") { const n = A.counts(); return Object.entries(n).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(k)}: <b>${v}</b>`).join(" · "); }
    if (cmd.kind === "block") { if (!A.canEdit()) return needEdit(); const n = A.colourBlock(cmd.block, cmd.colour); return `Coloured <b>${n}</b> plots in ${esc(cmd.block)} ${swatch(A.colour(cmd.colour))}.`; }
    const lines = [];
    for (const r of cmd.refs) {
      if (r.miss) { lines.push(`I couldn't find plot <b>${esc(r.miss)}</b>.`); continue; }
      if (r.ambiguous) { lines.push(`Plot ${esc(r.ambiguous)} exists in ${r.blocks.map(esc).join(", ") || "no block"}. Which block? e.g. “${esc((r.blocks[0] || "75/1") + "-" + r.ambiguous)}”.`); continue; }
      const p = A.get(r.id);
      if (cmd.kind === "show") { A.focus(r.id); lines.push(`Showing <b>${esc(p.pid)}</b>.`); continue; }
      if (!A.canEdit()) { lines.push(needEdit()); break; }
      const done = [];
      for (const [k, v] of cmd.acts) {
        try {
          if (k === "colour") done.push(`colour ${swatch(A.setColor(r.id, v))}`);
          if (k === "clearColour") { A.clearColor(r.id); done.push("colour cleared"); }
          if (k === "status") { const s = A.setStatus(r.id, v); done.push(s ? `status <b>${esc(s)}</b>` : "status cleared"); }
          if (k === "number") done.push(`number <b>${esc(A.setLabel(r.id, v))}</b>`);
          if (k === "owner") { A.setDetails(r.id, { owner: v }); done.push(`owner <b>${esc(v)}</b>`); }
          if (k === "amount") { A.setDetails(r.id, { amount: v }); done.push(`amount <b>${esc(v)}</b>`); }
        } catch (e) { done.push(`<span class="err">${esc(e.message)}</span>`); }
      }
      A.focus(r.id); lines.push(`<b>${esc(p.pid)}</b>: ${done.join(", ")}.`);
      if (cmd.acts.some(a => a[0] === "status") && !cmd.acts.some(a => a[0] === "colour")) lines.push(`<small>Switch “Colour by” to <i>Sale status</i> to see status colours.</small>`);
    }
    return lines.join("<br>");
  }
  const swatch = hex => `<i class="sw" style="background:${esc(hex)}"></i>${esc(hex)}`;
  const needEdit = () => `You have view access, so I can't change plots. Ask the developer for <b>Editor</b> access.`;

  // ---------- Claude (online version): plain language, any phrasing ----------
  const TOOLS = () => [
    { name: "find_plots", description: "Find parcels by plot id like '75/1-5' or '79-24', by owner or name on the map, or by block. Returns up to 20 matches with their ids and current details.",
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      execute: ({ query }) => { const q = String(query); const refs = plotRefs(q).filter(r => r.id).map(r => A.info(r.id)); return refs.length ? refs : A.find(q).map(p => A.info(p.id)); } },
    { name: "update_plot", description: "Change one parcel. plot_id is like '75/1-5'. Any of: colour (CSS name or #hex), status (one of the allowed statuses, or '' to clear), number (new plot number shown on the map, '' to restore the source number), owner, amount, notes. Returns the updated details.",
      inputSchema: { type: "object", properties: { plot_id: { type: "string" }, colour: { type: "string" }, status: { type: "string" }, number: { type: "string" }, owner: { type: "string" }, amount: { type: "string" }, notes: { type: "string" } }, required: ["plot_id"] },
      execute: (a) => { if (!A.canEdit()) throw new Error("This user has view-only access; changes need Editor access from the developer."); const p = A.get(String(a.plot_id)) || A.find(String(a.plot_id))[0]; if (!p) throw new Error("No plot " + a.plot_id);
        if (a.colour) A.setColor(p.id, String(a.colour)); if (a.status != null) A.setStatus(p.id, String(a.status)); if (a.number != null) A.setLabel(p.id, String(a.number));
        A.setDetails(p.id, { owner: a.owner, amount: a.amount, notes: a.notes }); A.focus(p.id); return A.info(p.id); } },
    { name: "colour_block", description: "Colour every plot in one block (74/1, 75/1, 75/2, 78/1, 78/3, 78/4, 79/1 or 79 for the 79 grid). Returns how many plots were coloured.",
      inputSchema: { type: "object", properties: { block: { type: "string" }, colour: { type: "string" } }, required: ["block", "colour"] },
      execute: ({ block, colour }) => { if (!A.canEdit()) throw new Error("View-only access."); return { coloured: A.colourBlock(String(block), String(colour)) }; } },
    { name: "show_plot", description: "Zoom the map to a parcel and open its details.", inputSchema: { type: "object", properties: { plot_id: { type: "string" } }, required: ["plot_id"] },
      execute: ({ plot_id }) => { const p = A.get(String(plot_id)) || A.find(String(plot_id))[0]; if (!p) throw new Error("No plot " + plot_id); A.focus(p.id); return "shown"; } },
    { name: "status_counts", description: "How many plots have each sale status.", execute: () => A.counts() },
  ];
  async function askClaude(text, bubble) {
    const rules = `You are the assistant on the Vishwas Sandalwood Farms digital land map. The person is ${A.canEdit() ? "an editor and may change plots" : "view-only and may NOT change plots"}.
Plot ids look like BLOCK-NUMBER: blocks ${BLOCKS.join(", ")} ("79" is the 79 grid, which spans surveys 79/3 and 79/4). Allowed statuses: ${A.statuses.join(", ")}.
Use the tools to act; never invent plots or values. If a request is ambiguous (e.g. a plot number without a block), ask one short question. Reply in 1–3 short sentences, in the language the person used.`;
    turns.push({ role: "user", content: text }); turns = turns.slice(-10);
    busy = new AbortController();
    const { text: out } = await sample([{ role: "user", content: rules }, ...turns], { tools: TOOLS(), modelTier: "quick", signal: busy.signal, onText: ({ text }) => { bubble.textContent = text; } });
    turns.push({ role: "assistant", content: out }); busy = null; return out;
  }

  // ---------- send ----------
  panel.querySelector("#chForm").addEventListener("submit", async e => {
    e.preventDefault(); const inp = $("#chIn"), text = inp.value.trim(); if (!text || !A) return;
    inp.value = ""; say("me", esc(text));
    const cmd = understand(text);
    if (cmd) { say("bot", runLocal(cmd)); return; }
    if (!sample) { say("bot", `I didn't catch that. Try a plot id with what to change, e.g. <i>“75/1-5 green”</i>, <i>“79-24 sold back”</i>, <i>“plot 12 in 78/3 number 12A”</i> or <i>“colour all of 75/2 orange”</i>.`); return; }
    const b = say("bot", "Thinking…"); $("#chSend").disabled = true;
    try { await askClaude(text, b); }
    catch (x) { b.textContent = x.text || ""; if (x.code !== "cancelled") b.insertAdjacentHTML("beforeend", `<br><small>${x.code === "not_granted" ? "Claude isn't allowed for this page. Plain commands still work." : x.code === "rate_limited" ? "Too many requests right now. Try again in a moment." : "That didn't work. Try a direct command like “75/1-5 red”."}</small>`); if (x.code === "not_granted" || x.code === "sampling_disabled") sample = null; }
    finally { $("#chSend").disabled = false; busy = null; }
  });
})();
