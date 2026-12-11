// Summary statistics at the bottom of the home screen.
// Every status/type is named in text next to its bar, so nothing relies on colour alone,
// and the type × status table gives the exact numbers.
window.Summary = (() => {
  const C = window.APP_CONFIG;
  const OTHER = "Other status";
  const NO_LGA = "LGA not recorded";

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);
  const color = (s) => (s === OTHER ? "#9ca3af" : FacilityMap.statusColor(s));
  const statusOf = (r) => (C.licenseStatusColors[r.licenseStatus] ? r.licenseStatus : OTHER);

  function countBy(records, key) {
    const m = new Map();
    for (const r of records) m.set(key(r), (m.get(key(r)) || 0) + 1);
    return m;
  }

  // Horizontal bar rows: [label html, count, colour]
  function hbars(rows, total) {
    const max = Math.max(1, ...rows.map((r) => r[1]));
    return rows.map(([label, n, c, tip]) => `
      <div class="hbar" data-tip="${esc(tip)}">
        <span class="hbar-label">${label}</span>
        <span class="hbar-track"><span class="hbar-fill" style="width:${(n / max) * 100}%;background:${c}"></span></span>
        <span class="hbar-value">${n}<small>${pct(n, total)}%</small></span>
      </div>`).join("");
  }

  function render(el, records, { caption }) {
    const total = records.length;
    const statuses = [...C.licenseStatuses];
    if (records.some((r) => statusOf(r) === OTHER)) statuses.push(OTHER);
    const byStatus = countBy(records, statusOf);
    const byType = countBy(records, (r) => r.facilityType);
    const n = (s) => byStatus.get(s) || 0;

    el.querySelector("#sumCaption").textContent = caption;
    el.querySelector("#sumBody").hidden = total === 0;
    el.querySelector("#sumEmpty").hidden = total > 0;
    if (!total) return;

    // Headline tiles
    const tile = (label, value, sub, c) => `
      <div class="tile">${c ? `<i style="background:${c}"></i>` : ""}<span class="tile-label">${label}</span>
        <strong>${value}</strong>${sub ? `<small>${sub}</small>` : ""}</div>`;
    el.querySelector("#sumTiles").innerHTML =
      tile("Facilities", total) +
      tile("Licensed (Valid)", n("Licensed (Valid)"), `${pct(n("Licensed (Valid)"), total)}% of total`, color("Licensed (Valid)")) +
      tile("Illegal", n("Illegal Facility"), `${pct(n("Illegal Facility"), total)}% of total`, color("Illegal Facility")) +
      tile("Abandoned", n("Abandoned"), `${pct(n("Abandoned"), total)}% of total`, color("Abandoned"));

    // By license status (colour = status, same as the map)
    el.querySelector("#sumStatus").innerHTML = hbars(statuses.map((s) => [
      `${FacilityMap.symbol(null, null, 12, { shape: "circle", color: color(s) })}${esc(s)}`,
      n(s), color(s), `${s}: ${n(s)} of ${total} (${pct(n(s), total)}%)`,
    ]), total);

    // By facility type (one series → one neutral colour; shape icon as on the map)
    el.querySelector("#sumType").innerHTML = hbars(C.facilityTypes.map((t) => [
      `${FacilityMap.symbol(t, null, 12, { color: "#6b7280" })}${esc(t)}`,
      byType.get(t) || 0, "#0b6b3a", `${t}: ${byType.get(t) || 0} of ${total} (${pct(byType.get(t) || 0, total)}%)`,
    ]), total);

    // By LGA: stacked by status, sorted by total
    const lgas = new Map();
    for (const r of records) {
      const k = r.lga || NO_LGA;
      if (!lgas.has(k)) lgas.set(k, new Map());
      const m = lgas.get(k);
      m.set(statusOf(r), (m.get(statusOf(r)) || 0) + 1);
    }
    const lgaRows = [...lgas.entries()]
      .map(([lga, m]) => [lga, m, [...m.values()].reduce((a, b) => a + b, 0)])
      .sort((a, b) => (a[0] === NO_LGA) - (b[0] === NO_LGA) || b[2] - a[2] || a[0].localeCompare(b[0]));
    const maxLga = Math.max(1, ...lgaRows.map((r) => r[2]));
    el.querySelector("#sumLgaLegend").innerHTML = statuses.map((s) =>
      `<span class="legend-item">${FacilityMap.symbol(null, null, 12, { shape: "circle", color: color(s) })}${esc(s)}</span>`).join("");
    el.querySelector("#sumLga").innerHTML = lgaRows.map(([lga, m, t]) => `
      <div class="lga-row">
        <span class="lga-name">${esc(lga)}</span>
        <span class="lga-track"><span class="lga-stack" style="width:${(t / maxLga) * 100}%">
          ${statuses.filter((s) => m.get(s)).map((s) => `<span class="seg" style="flex:${m.get(s)};background:${color(s)}"
            data-tip="${esc(`${lga} · ${s}: ${m.get(s)} of ${t} (${pct(m.get(s), t)}%)`)}"></span>`).join("")}
        </span></span>
        <span class="lga-total">${t}</span>
      </div>`).join("");

    // Facility type × license status table (exact numbers)
    const cell = (t, s) => records.filter((r) => r.facilityType === t && statusOf(r) === s).length;
    el.querySelector("#sumMatrix").innerHTML = `
      <thead><tr><th scope="col">Facility type</th>${statuses.map((s) => `<th scope="col">${esc(s)}</th>`).join("")}<th scope="col">Total</th></tr></thead>
      <tbody>${C.facilityTypes.map((t) => `<tr><th scope="row">${esc(t)}</th>${statuses.map((s) => {
        const v = cell(t, s); return `<td class="${v ? "" : "zero"}">${v}</td>`; }).join("")}<td class="tot">${byType.get(t) || 0}</td></tr>`).join("")}</tbody>
      <tfoot><tr><th scope="row">Total</th>${statuses.map((s) => `<td>${n(s)}</td>`).join("")}<td class="tot">${total}</td></tr></tfoot>`;
  }

  // One shared tooltip for bars and segments: hover on desktop, tap on phones.
  function initTooltip(root) {
    const tip = document.createElement("div");
    tip.className = "chart-tip";
    tip.hidden = true;
    document.body.appendChild(tip);
    const show = (target, x, y) => {
      tip.textContent = target.dataset.tip;
      tip.hidden = false;
      const w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.min(Math.max(8, x - w / 2), innerWidth - w - 8) + "px";
      tip.style.top = Math.max(8, y - h - 12) + "px";
    };
    root.addEventListener("pointermove", (e) => {
      const t = e.target.closest("[data-tip]");
      if (t && e.pointerType === "mouse") show(t, e.clientX, e.clientY); else if (e.pointerType === "mouse") tip.hidden = true;
    });
    root.addEventListener("pointerleave", () => { tip.hidden = true; });
    root.addEventListener("click", (e) => {
      const t = e.target.closest("[data-tip]");
      if (t) show(t, e.clientX, e.clientY); else tip.hidden = true;
    });
    addEventListener("scroll", () => { tip.hidden = true; }, { passive: true });
  }

  return { render, initTooltip };
})();
