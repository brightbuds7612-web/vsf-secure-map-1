/* Vishwas Sandalwood Farms: amenity mini-renders.
   Each render is an isometric-style SVG illustration (viewBox 0 0 120 90), used inside amenity parcels
   on the map and as hero art on the Amenities page. Pure SVG, so it scales cleanly when zooming. */
(function () {
  "use strict";
  // --- tiny drawing kit ---
  const P = (pts, fill, extra = "") => `<polygon points="${pts.map(p => p.join(",")).join(" ")}" fill="${fill}" ${extra}/>`;
  const shade = (hex, k) => { const n = parseInt(hex.slice(1), 16); const f = v => Math.max(0, Math.min(255, Math.round(v * k))); return `rgb(${f(n >> 16)},${f(n >> 8 & 255)},${f(n & 255)})`; };
  // ground diamond
  const ground = (c = "#8cc265") => P([[60, 52], [116, 70], [60, 88], [4, 70]], c) + P([[60, 88], [116, 70], [116, 72], [60, 90], [4, 72], [4, 70]], shade(c, .7));
  // isometric box: x,y = front-bottom corner, w (to right), d (to left), h
  function box(x, y, w, d, h, c, roof) {
    const r = [x + w, y - w * .32], l = [x - d, y - d * .32], b = [x + w - d, y - (w + d) * .32];
    let s = P([[x, y], r, [r[0], r[1] - h], [x, y - h]], shade(c, .78)) +           // right face
            P([[x, y], l, [l[0], l[1] - h], [x, y - h]], c) +                       // left face
            P([[x, y - h], r.map((v, i) => i ? v - h : v), [b[0], b[1] - h], [l[0], l[1] - h]], shade(c, 1.12)); // top
    if (roof) { // pitched roof along the left face
      const rh = roof.h || h * .55, rc = roof.c || "#b4532a", ov = 2;
      const A = [x + ov * .6, y - h + 1], B = [l[0] - ov, l[1] - h + 1], C = [b[0] - ov, b[1] - h], D = [r[0] + ov, r[1] - h];
      const mid1 = [(x + r[0]) / 2, (y + r[1]) / 2 - h - rh], mid2 = [(l[0] + b[0]) / 2, (l[1] + b[1]) / 2 - h - rh];
      s += P([A, D, mid1], shade(rc, .75)) + P([A, B, mid2, mid1], rc) + P([D, C, mid2, mid1], shade(rc, .88));
    }
    return s;
  }
  const windows = (x, y, n, gap, c = "#cfe8ff", h = 6, w = 4) => Array.from({ length: n }, (_, i) => P([[x - i * gap, y + i * gap * .32], [x - i * gap - w, y + (i * gap + w) * .32], [x - i * gap - w, y + (i * gap + w) * .32 - h], [x - i * gap, y + i * gap * .32 - h]], c)).join("");
  const tree = (x, y, s = 1, c = "#2f7d32") => `<ellipse cx="${x}" cy="${y}" rx="${5 * s}" ry="${1.8 * s}" fill="rgba(0,0,0,.18)"/><rect x="${x - .8 * s}" y="${y - 7 * s}" width="${1.6 * s}" height="${7 * s}" fill="#6d4c2f"/><circle cx="${x}" cy="${y - 10 * s}" r="${5.2 * s}" fill="${c}"/><circle cx="${x - 2 * s}" cy="${y - 12 * s}" r="${2.6 * s}" fill="${shade(c, 1.25)}"/>`;
  const palm = (x, y, s = 1) => `<path d="M${x} ${y} q${-1 * s} ${-9 * s} ${1 * s} ${-16 * s}" stroke="#8a6a43" stroke-width="${1.4 * s}" fill="none"/>` + [-60, -20, 20, 60, 100, 140].map(a => `<path d="M${x + s} ${y - 16 * s} q${Math.cos(a * Math.PI / 180) * 5 * s} ${-3 * s} ${Math.cos(a * Math.PI / 180) * 9 * s} ${Math.sin(a * Math.PI / 180) * 4 * s + 3 * s}" stroke="#3b8f3a" stroke-width="${1.8 * s}" fill="none" stroke-linecap="round"/>`).join("");
  const person = (x, y, c = "#1e3a8a") => `<circle cx="${x}" cy="${y - 7}" r="1.4" fill="#8d5a3b"/><rect x="${x - 1.2}" y="${y - 5.6}" width="2.4" height="4" rx="1" fill="${c}"/><path d="M${x - .7} ${y - 1.6}v1.6M${x + .7} ${y - 1.6}v1.6" stroke="#333" stroke-width=".7"/>`;
  const fence = (x1, y1, x2, y2, n) => { let s = `<path d="M${x1} ${y1 - 2.5}L${x2} ${y2 - 2.5}M${x1} ${y1 - 1}L${x2} ${y2 - 1}" stroke="#9a7650" stroke-width=".6"/>`; for (let i = 0; i <= n; i++) { const x = x1 + (x2 - x1) * i / n, y = y1 + (y2 - y1) * i / n; s += `<path d="M${x} ${y}v-3.5" stroke="#7a5a37" stroke-width=".8"/>`; } return s; };
  // solid colours (no gradient ids): many renders share one page, and a shared id would resolve to a hidden copy
  const water = (pts) => P(pts, "#38bdf8") + P(pts.map(([x, y], i) => [x + (i % 2 ? -2 : 2) * (i < 2 ? 1 : -1), y + (i < 2 ? 1.2 : -1.2)]), "#7dd3fc", 'opacity=".55"');

  const DEFS = `<defs><linearGradient id="vsfWater" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7dd3fc"/><stop offset="1" stop-color="#0284c7"/></linearGradient>
    <linearGradient id="vsfSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e0f2fe"/><stop offset="1" stop-color="#fef9c3"/></linearGradient></defs>`;

  const ART = {
    clubhouse: () => ground() + box(62, 72, 34, 40, 18, "#f2ead8") + windows(58, 66, 6, 6.4) + windows(90, 63, 3, 0) +
      P([[66, 54], [98, 43.8], [98, 41], [66, 51.2]], "#b4532a") + box(62, 54, 30, 36, 3, "#8b3a1d") +
      P([[52, 75], [60, 72.4], [60, 64], [52, 66.6]], "#5b3a1f") + palm(22, 74, .9) + palm(104, 72, .8) + tree(14, 66, .7) +
      water([[78, 80], [100, 73], [108, 76], [86, 83]]) + person(70, 80) + person(74, 81, "#be123c"),
    pool: () => ground("#9bd27a") + P([[60, 56], [104, 70], [60, 84], [16, 70]], "#e7e5e4") + water([[60, 60], [96, 70], [60, 80], [24, 70]]) +
      `<path d="M40 70q6-2 12 0t12 0t12 0" stroke="#e0f2fe" stroke-width="1" fill="none" opacity=".8"/>` +
      box(26, 64, 4, 4, 2, "#fff") + palm(12, 70, .9) + palm(106, 68, .9) + person(70, 60, "#0f766e"),
    gym: () => ground() + box(60, 74, 34, 30, 22, "#dbeafe") + windows(56, 69, 4, 6.5, "#93c5fd", 12, 5) +
      `<g stroke="#111" stroke-width="2" stroke-linecap="round"><path d="M74 58l10-3"/><path d="M73 55v6M85 52v6"/></g>` + box(60, 52, 34, 30, 2.5, "#1e3a8a") + tree(16, 70, .8) + tree(104, 74, .7),
    kids: () => ground("#a3d977") + P([[30, 72], [44, 56], [46, 57], [34, 74]], "#facc15") + box(48, 66, 8, 8, 14, "#ef4444") + P([[40, 50], [48, 46], [56, 50], [48, 54]], "#2563eb") +
      `<path d="M72 74v-18M92 68v-18M72 56L92 50" stroke="#64748b" stroke-width="1.6"/><path d="M78 54v10M86 52v10" stroke="#475569" stroke-width=".6"/><rect x="76" y="64" width="4" height="1.5" fill="#f97316"/><rect x="84" y="62" width="4" height="1.5" fill="#22c55e"/>` +
      `<ellipse cx="60" cy="80" rx="8" ry="3" fill="#fde68a"/>` + person(58, 80, "#db2777") + tree(104, 76, .7),
    temple: () => ground("#b7d98a") + box(60, 76, 26, 26, 6, "#e7d3a7") + box(60, 70, 18, 18, 14, "#f5e6c4") +
      `<path d="M52 52 L60 28 L68 52Z" fill="#d97706"/><path d="M60 28v-6" stroke="#b45309" stroke-width="1"/><path d="M60 22l6 2-6 2z" fill="#dc2626"/>` +
      P([[56, 66], [60, 64.7], [60, 56], [56, 57.3]], "#7c2d12") + tree(18, 72, .8, "#3f7d20") + tree(102, 72, .8, "#3f7d20"),
    ayurveda: () => ground("#a7d58a") + box(60, 74, 30, 30, 12, "#fff7ed", { c: "#7c4a1e", h: 10 }) + windows(55, 70, 3, 7, "#fde68a", 6, 4) +
      `<g fill="#16a34a"><ellipse cx="18" cy="76" rx="6" ry="2.5"/><ellipse cx="100" cy="78" rx="7" ry="2.5"/></g>` + `<path d="M92 66c4-6 10-6 12 0" stroke="#15803d" stroke-width="2" fill="none"/>` +
      palm(104, 70, .7) + `<circle cx="28" cy="64" r="3" fill="#f59e0b"/><path d="M28 61v-4" stroke="#16a34a"/>`,
    garden: () => ground("#86c15d") + [[24, 68], [40, 76], [80, 76], [96, 68], [60, 62]].map(([x, y]) => tree(x, y, .9, ["#15803d", "#3f7d20", "#166534"][x % 3])).join("") +
      `<path d="M10 72Q60 60 112 74" stroke="#e5d3a8" stroke-width="3" fill="none"/>` + [30, 50, 70, 90].map(x => `<circle cx="${x}" cy="${80 - (x % 20) / 4}" r="1.6" fill="${x % 40 ? "#f43f5e" : "#facc15"}"/>`).join("") + `<rect x="56" y="70" width="10" height="1.6" fill="#8b5e34"/>`,
    pets: () => ground("#a3d977") + fence(10, 70, 60, 86, 8) + fence(60, 86, 112, 70, 8) + box(84, 66, 12, 10, 8, "#fbbf24", { c: "#b45309", h: 6 }) +
      `<g fill="#7c4a1e"><ellipse cx="46" cy="70" rx="6" ry="3"/><circle cx="52" cy="66" r="2.6"/><path d="M41 69l-3-3" stroke="#7c4a1e" stroke-width="1.2"/><rect x="42" y="71" width="1.2" height="4"/><rect x="49" y="71" width="1.2" height="4"/></g>` +
      `<g fill="#e5e7eb"><ellipse cx="66" cy="76" rx="4" ry="2.2"/><circle cx="70" cy="73.5" r="2"/></g>` + tree(22, 66, .8),
    birds: () => ground("#9bd27a") + `<path d="M28 76 Q60 20 92 76" stroke="#475569" stroke-width="1.4" fill="none"/><path d="M28 76 Q60 34 92 76M36 76 Q60 30 84 76M60 36v40" stroke="#94a3b8" stroke-width=".5" fill="none"/>` +
      tree(60, 74, 1.1, "#2f7d32") + [[44, 50, "#f59e0b"], [72, 52, "#0ea5e9"], [56, 44, "#ef4444"]].map(([x, y, c]) => `<ellipse cx="${x}" cy="${y}" rx="2.6" ry="1.6" fill="${c}"/><circle cx="${x + 2}" cy="${y - 1}" r="1.1" fill="${c}"/>`).join("") +
      `<path d="M14 40q3-3 6 0q3-3 6 0M94 34q2.5-2.5 5 0q2.5-2.5 5 0" stroke="#334155" stroke-width=".9" fill="none"/>`,
    cottage: () => ground("#93c86a") + box(58, 76, 26, 22, 12, "#fde7c7", { c: "#7c2d12", h: 11 }) + P([[50, 79], [56, 77], [56, 70], [50, 72]], "#6b3f1d") + windows(46, 72, 2, 9, "#fde68a", 5, 4) +
      `<rect x="76" y="58" width="3" height="7" fill="#57534e"/>` + palm(100, 76, .9) + tree(14, 72, .9) + `<path d="M58 86l10 3" stroke="#e7d3a8" stroke-width="3"/>` + water([[82, 82], [96, 78], [102, 80], [88, 84]]),
    poultry: () => ground("#b9d98f") + box(64, 74, 36, 18, 10, "#f5f5f4", { c: "#9a3412", h: 6 }) + `<g stroke="#a8a29e" stroke-width=".4">${Array.from({ length: 9 }, (_, i) => `<path d="M${64 + i * 4} ${74 - i * 1.28}v-9"/>`).join("")}</g>` +
      [[30, 80], [38, 84], [24, 74], [46, 78]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="2.6" ry="2" fill="#fff"/><circle cx="${x + 2}" cy="${y - 2}" r="1.2" fill="#fff"/><path d="M${x + 2} ${y - 3.4}l.6-1" stroke="#dc2626" stroke-width=".9"/>`).join("") + tree(104, 74, .7),
    yoga: () => ground("#9fd17a") + P([[60, 58], [100, 70], [60, 82], [20, 70]], "#d6b88a") + `<path d="M24 64 L60 40 L96 64" stroke="#7c4a1e" stroke-width="1.4" fill="none"/><path d="M24 64v8M96 64v8M60 40v4" stroke="#7c4a1e" stroke-width="1.4"/>` +
      P([[24, 64], [60, 40], [96, 64], [60, 52]], "rgba(146,64,14,.75)") + [[48, 72], [60, 76], [72, 72]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="5" ry="1.6" fill="#0ea5e9"/>` + person(x, y, "#f97316")).join(""),
    cafe: () => ground() + box(56, 74, 28, 24, 14, "#fef3c7") + P([[56, 60], [84, 51], [90, 54], [62, 63]], "#dc2626") + windows(50, 70, 3, 7, "#bae6fd", 7, 5) +
      [[86, 78], [98, 74]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="4" ry="1.6" fill="#78350f"/><path d="M${x} ${y}v-10" stroke="#555" stroke-width=".6"/><path d="M${x - 7} ${y - 9}L${x} ${y - 13}L${x + 7} ${y - 9}Z" fill="#facc15"/>`).join("") + tree(16, 72, .8),
    sports: () => ground("#86c15d") + P([[60, 56], [108, 71], [60, 86], [12, 71]], "#16a34a") + P([[60, 59], [102, 71], [60, 83], [18, 71]], "none", `stroke="#fff" stroke-width=".8"`) +
      `<path d="M39 64.5L81 77.5" stroke="#fff" stroke-width=".8"/><ellipse cx="60" cy="71" rx="7" ry="3" stroke="#fff" stroke-width=".8" fill="none"/><path d="M26 62v-8M94 80v-8" stroke="#e5e7eb" stroke-width="1.2"/>` + `<circle cx="66" cy="72" r="1.4" fill="#fff"/>` + person(54, 70, "#dc2626") + person(74, 76, "#1d4ed8"),
    track: () => ground("#93c86a") + `<ellipse cx="60" cy="71" rx="50" ry="15" fill="none" stroke="#c2410c" stroke-width="5"/><ellipse cx="60" cy="71" rx="50" ry="15" fill="none" stroke="#fed7aa" stroke-width=".5" stroke-dasharray="3 3"/>` + tree(60, 72, 1) + tree(44, 70, .7) + tree(76, 70, .7) + person(18, 72, "#7c3aed") + person(100, 74, "#0d9488"),
    tower: () => ground("#9bd27a") + `<path d="M50 80L56 34M70 80L64 34M52 66h16M53 52h14" stroke="#7c4a1e" stroke-width="2"/>` + box(60, 36, 8, 8, 2, "#92400e") + P([[48, 33], [60, 18], [72, 33]], "#b45309") + person(60, 34) + tree(22, 74, .9) + tree(98, 76, .9),
    campfire: () => ground("#7aa95a") + `<ellipse cx="60" cy="72" rx="16" ry="5" fill="#a8a29e"/><path d="M52 72l16-4M52 68l16 4" stroke="#78350f" stroke-width="2.2"/>` +
      `<path d="M60 70c-6-6 0-10-1-16c4 4 6 8 3 12c3-2 3-5 2-7c4 4 3 9-4 11z" fill="#f97316"/><path d="M60 70c-3-3 0-6 0-9c2 3 3 6 0 9z" fill="#fde047"/>` +
      [[38, 76], [82, 76], [60, 84]].map(([x, y]) => `<rect x="${x - 5}" y="${y - 2}" width="10" height="3" rx="1" fill="#7c4a1e"/>`).join("") + person(36, 74, "#0f766e") + person(84, 74, "#be123c"),
    organic: () => ground("#a16207") + Array.from({ length: 6 }, (_, i) => `<path d="M${16 + i * 8} ${70 + i * 2.6} L${60 + i * 8} ${56 + i * 2.6}" stroke="#4d7c0f" stroke-width="3" stroke-dasharray="2 1.5" stroke-linecap="round"/>`).join("") + box(96, 72, 10, 8, 9, "#fef3c7", { c: "#166534", h: 5 }),
    gazebo: () => ground("#93c86a") + `<ellipse cx="60" cy="74" rx="20" ry="7" fill="#e7e5e4"/>` + [[44, 72], [60, 78], [76, 72], [60, 68]].map(([x, y]) => `<path d="M${x} ${y}v-16" stroke="#f5f5f4" stroke-width="1.8"/>`).join("") +
      `<path d="M38 56L60 40L82 56L60 62Z" fill="#7c2d12"/><path d="M60 62L82 56L60 40" fill="#9a3412"/>` + tree(16, 72, .8) + tree(104, 72, .8) + `<path d="M40 84q20 6 40 0" stroke="#e7d3a8" stroke-width="3" fill="none"/>`,
    parking: () => ground("#9ca3af") + P([[60, 56], [108, 71], [60, 86], [12, 71]], "#4b5563") + Array.from({ length: 5 }, (_, i) => `<path d="M${30 + i * 12} ${70 - i * 3.8 + 8} l8 2.6" stroke="#fff" stroke-width=".7"/>`).join("") +
      [[38, 74, "#dc2626"], [62, 68, "#2563eb"]].map(([x, y, c]) => box(x, y, 9, 4, 3, c) + box(x - 1, y - 3, 5, 3, 2, shade(c, 1.2))).join("") + `<rect x="96" y="52" width="9" height="9" rx="1.5" fill="#2563eb"/><text x="100.5" y="59" font-size="7" fill="#fff" text-anchor="middle" font-family="Arial" font-weight="700">P</text>`,
    gate: () => ground("#a3d977") + box(36, 76, 6, 6, 26, "#d6d3d1") + box(84, 62, 6, 6, 26, "#d6d3d1") + P([[30, 50], [90, 31], [90, 36], [30, 55]], "#7c2d12") +
      `<text x="60" y="45" font-size="4.2" fill="#fde68a" text-anchor="middle" transform="rotate(-17.6 60 45)" font-family="Georgia">VISHWAS</text>` + `<path d="M42 73L84 60" stroke="#57534e" stroke-width="1.2" stroke-dasharray="1 1.4"/>` + box(104, 72, 7, 7, 9, "#fef3c7", { c: "#b45309", h: 4 }) + tree(14, 70, .8),
    water: () => ground("#9bd27a") + water([[60, 58], [104, 70], [60, 84], [16, 70]]) + `<path d="M30 70q10-3 20 0t20 0t20 0" stroke="#e0f2fe" stroke-width=".8" fill="none"/>` + `<g fill="#16a34a"><ellipse cx="38" cy="74" rx="3" ry="1.2"/><ellipse cx="78" cy="66" rx="3" ry="1.2"/></g><circle cx="78" cy="65.5" r="1" fill="#f472b6"/>` + tree(10, 70, .7) + tree(110, 72, .7),
    solar: () => ground("#a3d977") + Array.from({ length: 3 }, (_, r) => Array.from({ length: 3 }, (_, c) => { const x = 30 + c * 22 + r * 6, y = 64 - c * 7 + r * 8; return P([[x, y], [x + 16, y - 5], [x + 18, y - 1], [x + 2, y + 4]], "#1e3a8a", `stroke="#93c5fd" stroke-width=".4"`); }).join("")).join(""),
    rabbit: () => ground("#a3d977") + fence(10, 70, 60, 86, 8) + fence(60, 86, 112, 70, 8) + box(84, 66, 16, 10, 8, "#d6b88a", { c: "#7c4a1e", h: 5 }) + box(66, 60, 10, 8, 6, "#d6b88a", { c: "#7c4a1e", h: 4 }) +
      [[38, 72, "#f5f5f4"], [50, 78, "#a8a29e"], [30, 78, "#e7e5e4"], [60, 72, "#78716c"]].map(([x, y, c]) => `<ellipse cx="${x}" cy="${y}" rx="3.4" ry="2.4" fill="${c}"/><circle cx="${x + 3}" cy="${y - 2}" r="1.8" fill="${c}"/><ellipse cx="${x + 2.6}" cy="${y - 5.4}" rx=".7" ry="2.2" fill="${c}"/><ellipse cx="${x + 3.8}" cy="${y - 5.2}" rx=".7" ry="2.2" fill="${c}"/>`).join("") +
      `<g fill="#f97316"><path d="M44 82l3-1 .6 1.6z"/><path d="M24 74l3-1 .6 1.6z"/></g>` + tree(16, 66, .7),
    goshala: () => ground("#b9d98f") + box(70, 72, 38, 16, 9, "#e7e5e4", { c: "#92400e", h: 5 }) +
      [[30, 80, "#f5f5f4"], [44, 84, "#7c4a1e"]].map(([x, y, c]) => `<ellipse cx="${x}" cy="${y - 5}" rx="6" ry="3.4" fill="${c}"/><circle cx="${x + 6}" cy="${y - 7}" r="2.2" fill="${c}"/><path d="M${x - 4} ${y - 2}v3M${x + 3} ${y - 2}v3" stroke="${shade(c, .6)}" stroke-width="1.2"/>`).join("") + fence(8, 72, 34, 86, 5),
    sandalwood: () => ground("#7aa95a") + [[22, 70], [38, 76], [54, 82], [44, 64], [60, 70], [76, 76], [66, 58], [82, 64], [98, 70]].map(([x, y], i) => tree(x, y, .75, i % 2 ? "#2f6b2a" : "#3c7d32")).join(""),
    meditation: () => ground("#93c86a") + water([[60, 66], [92, 74], [60, 84], [28, 74]]) + `<circle cx="60" cy="60" r="6" fill="#fde68a" opacity=".7"/>` + person(60, 66, "#f97316") + tree(18, 70, .9, "#166534") + tree(102, 72, .9, "#166534"),
    amphitheatre: () => ground("#9bd27a") + [0, 1, 2, 3].map(i => `<path d="M${22 + i * 4} ${64 + i * 4}Q60 ${48 + i * 4} ${98 - i * 4} ${64 + i * 4}" stroke="#d6d3d1" stroke-width="3.2" fill="none"/>`).join("") + P([[48, 82], [72, 82], [76, 86], [44, 86]], "#a16207") + person(60, 84, "#dc2626"),
    generic: () => ground() + tree(40, 70) + tree(72, 74, 1.1) + tree(56, 62, .8),
  };

  // Which render each amenity name maps to (case-insensitive keyword match).
  const KEYS = [
    [/club/i, "clubhouse"], [/pool|swim/i, "pool"], [/gym|fitness/i, "gym"], [/kid|child|play/i, "kids"], [/temple|mandir/i, "temple"],
    [/ayur|therap|spa|wellness/i, "ayurveda"], [/pet/i, "pets"], [/bird|aviary/i, "birds"], [/cottage|villa|stay/i, "cottage"], [/poultry|hen|chicken/i, "poultry"],
    [/yoga/i, "yoga"], [/caf|restaur|food/i, "cafe"], [/sport|court|cricket|badminton|tennis/i, "sports"], [/walk|jog|track|cycle/i, "track"], [/tower|watch/i, "tower"],
    [/camp|fire|bonfire/i, "campfire"], [/rabbit|bunny/i, "rabbit"], [/organic|farm|veg|kitchen garden/i, "organic"], [/gazebo|pavilion/i, "gazebo"], [/park(ing)?\b.*car|parking/i, "parking"],
    [/gate|entry|entrance|security/i, "gate"], [/lake|pond|water/i, "water"], [/solar/i, "solar"], [/gosh|cow|cattle|dairy/i, "goshala"], [/sandal|nursery|plantation/i, "sandalwood"],
    [/medit|dhyan/i, "meditation"], [/amphi|theatre|stage/i, "amphitheatre"], [/garden|rock|park/i, "garden"],
  ];
  function typeOf(name) { for (const [re, k] of KEYS) if (re.test(name || "")) return k; return "generic"; }
  function svg(type, attrs = "") { const f = ART[type] || ART.generic; return `<svg viewBox="0 0 120 90" ${attrs}>${DEFS}${f()}</svg>`; }
  function inner(type) { const f = ART[type] || ART.generic; return f(); }

  window.VSF_ART = { svg, inner, typeOf, types: Object.keys(ART), DEFS };
})();
