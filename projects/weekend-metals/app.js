// Draws the two sets of charts on the Weekend Metals page from data.js.
// The figures come from the weekend-metals-discovery repository; nothing is computed here except the picture.
import data from "./data.js";

const NS = "http://www.w3.org/2000/svg";
const el = (name, attrs = {}, text) => {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
};
const pct = (x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}%`;

// One tooltip shared by every chart on the page.
const tip = document.createElement("div");
tip.className = "wm-tip";
tip.hidden = true;
document.body.append(tip);
function showTip(target, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const width = tip.offsetWidth;
  const left = Math.min(window.innerWidth - width - 8, Math.max(8, box.left + box.width / 2 - width / 2));
  tip.style.left = `${left + window.scrollX}px`;
  tip.style.top = `${box.top + window.scrollY - tip.offsetHeight - 8}px`;
}
const hideTip = () => { tip.hidden = true; };
function hover(node, html) {
  node.setAttribute("tabindex", "0");
  node.addEventListener("pointerenter", () => showTip(node, html));
  node.addEventListener("pointerleave", hideTip);
  node.addEventListener("focus", () => showTip(node, html));
  node.addEventListener("blur", hideTip);
}

// 1. Scatter: one panel per metal. Each dot is a weekend.
function scatter(metal) {
  const size = 240, pad = { l: 34, r: 8, t: 8, b: 30 }, lim = 5;
  const w = size - pad.l - pad.r, h = size - pad.t - pad.b;
  const x = (v) => pad.l + ((v + lim) / (2 * lim)) * w;
  const y = (v) => pad.t + ((lim - v) / (2 * lim)) * h;
  const svg = el("svg", { viewBox: `0 0 ${size} ${size}`, role: "img",
    "aria-label": `${metal.name}: COMEX reopening gap against the perp's weekend move, ${metal.weekends} weekends, R squared ${metal.r2}` });
  for (const v of [-4, -2, 0, 2, 4]) {
    svg.append(el("line", { x1: x(v), x2: x(v), y1: pad.t, y2: pad.t + h, class: v === 0 ? "wm-zero" : "wm-grid" }));
    svg.append(el("line", { x1: pad.l, x2: pad.l + w, y1: y(v), y2: y(v), class: v === 0 ? "wm-zero" : "wm-grid" }));
    svg.append(el("text", { x: x(v), y: size - 14, class: "wm-tick", "text-anchor": "middle" }, v === 0 ? "0" : `${v > 0 ? "+" : "−"}${Math.abs(v)}`));
    svg.append(el("text", { x: pad.l - 6, y: y(v) + 3, class: "wm-tick", "text-anchor": "end" }, v === 0 ? "0" : `${v > 0 ? "+" : "−"}${Math.abs(v)}`));
  }
  svg.append(el("line", { x1: x(-lim), y1: y(metal.intercept - metal.slope * lim), x2: x(lim), y2: y(metal.intercept + metal.slope * lim), class: "wm-fit" }));
  for (const [date, move, gap] of metal.points) {
    const dot = el("circle", { cx: x(move), cy: y(gap), r: 3.5, class: "wm-dot" });
    hover(dot, `<b>Reopened ${date}</b>Perp moved ${pct(move)} over the weekend<br>COMEX gapped ${pct(gap)}`);
    svg.append(dot);
  }
  const fig = document.createElement("figure");
  fig.className = "wm-panel";
  fig.innerHTML = `<figcaption><b>${metal.name}</b><span>R² ${metal.r2.toFixed(2)} · slope ${metal.slope.toFixed(2)} · ${metal.weekends} weekends</span></figcaption>`;
  fig.append(svg);
  return fig;
}

// 2. Timing: share of the gap explained, by hours before the reopen.
function timing(metal) {
  const W = 240, H = 170, pad = { l: 34, r: 12, t: 12, b: 30 }, top = 0.8;
  const t = metal.timing, n = t.hours.length;
  const w = W - pad.l - pad.r, h = H - pad.t - pad.b;
  const x = (i) => pad.l + (i / (n - 1)) * w;
  const y = (v) => pad.t + (1 - v / top) * h;
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": `${metal.name}: share of the gap explained rises from ${t.r2[n - 2]} one hour before the reopen to ${t.r2[n - 1]} at the reopen` });
  for (const v of [0, 0.2, 0.4, 0.6, 0.8]) {
    svg.append(el("line", { x1: pad.l, x2: pad.l + w, y1: y(v), y2: y(v), class: v === 0 ? "wm-zero" : "wm-grid" }));
    svg.append(el("text", { x: pad.l - 6, y: y(v) + 3, class: "wm-tick", "text-anchor": "end" }, `${Math.round(v * 100)}%`));
  }
  t.hours.forEach((hr, i) => svg.append(el("text", { x: x(i), y: H - 14, class: "wm-tick", "text-anchor": "middle" }, String(hr))));
  svg.append(el("polyline", { points: t.r2.map((v, i) => `${x(i)},${y(v)}`).join(" "), class: "wm-line" }));
  t.r2.forEach((v, i) => {
    const dot = el("circle", { cx: x(i), cy: y(v), r: 4, class: "wm-dot" });
    hover(dot, `<b>${metal.name}</b>${t.hours[i] === 0 ? "At the reopen" : `${t.hours[i]} hour${t.hours[i] === 1 ? "" : "s"} before`}: ${Math.round(v * 100)}% explained`);
    svg.append(dot);
  });
  for (const i of [n - 2, n - 1]) svg.append(el("text", { x: x(i) - 6, y: y(t.r2[i]) - 7, class: "wm-value", "text-anchor": "end" }, `${Math.round(t.r2[i] * 100)}%`));
  const fig = document.createElement("figure");
  fig.className = "wm-panel";
  fig.innerHTML = `<figcaption><b>${metal.name}</b><span>${t.weekends} weekends with hourly data</span></figcaption>`;
  fig.append(svg);
  return fig;
}

document.querySelector("#wm-scatter").replaceChildren(...data.metals.map(scatter));
document.querySelector("#wm-timing").replaceChildren(...data.metals.map(timing));
window.addEventListener("scroll", hideTip, { passive: true });
