// Isolate a chart's own rendered Pareto vertices without changing AA's model selection, and name the ones AA leaves
// faded and unnamed (models on the line that are not in the selection).
// Runs in the page world because AA's label groups are keyed by React, not marked in the DOM.
(() => {
  if (window.__aaPlusPareto) return;
  window.__aaPlusPareto = true;
  const bound = new WeakSet();
  let chartStates = new WeakMap();
  const known = new Set();
  let path = location.pathname, queued = false;
  const fiberKey = (el) => { for (const k in el) if (k.startsWith('__reactFiber$')) return el[k]?.key; return null; };
  const style = document.createElement('style');
  style.textContent = `
    [data-aap-pareto-hidden]{display:none!important}
    .aap-pareto-toggle{display:inline-flex;align-items:center;gap:6px;cursor:pointer;white-space:nowrap}
    .aap-pareto-toggle input{appearance:none;-webkit-appearance:none;position:relative;flex:none;width:30px;height:18px;margin:0;border:1px solid #9ca3af;border-radius:999px;background:#e5e7eb;cursor:pointer;transition:background .15s,border-color .15s}
    .aap-pareto-toggle input::before{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;box-shadow:0 1px 2px #0003;transition:transform .15s}
    .aap-pareto-toggle input:checked{border-color:#6d28d9;background:#6d28d9}
    .aap-pareto-toggle input:checked::before{transform:translateX(12px)}
    .aap-pareto-toggle input:focus-visible{outline:2px solid currentColor;outline-offset:2px}
    @media(prefers-reduced-motion:reduce){.aap-pareto-toggle input,.aap-pareto-toggle input::before{transition:none}}
  `;
  function clear(box) {
    box.removeAttribute('data-aap-pareto-active');
    box.querySelectorAll('[data-aap-pareto-hidden]').forEach(el => el.removeAttribute('data-aap-pareto-hidden'));
  }
  const COMMAND = /([ML])\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*[, ]\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/gi;
  /** The chart's one dotted Pareto path, its vertices and every point drawn; null when the geometry is not what we know. */
  function frontier(box) {
    const svg = box.querySelector('.recharts-surface');
    const paths = [...(svg?.querySelectorAll('path[stroke-dasharray]') ?? [])].filter(p => /^0\.1[ ,]+6$/.test(p.getAttribute('stroke-dasharray')) && p.closest('g[clip-path]'));
    const circles = [...(svg?.querySelectorAll('circle[data-chart-item-id]') ?? [])];
    if (paths.length !== 1 || !circles.length) return null;
    const d = paths[0].getAttribute('d') ?? '', commands = [...d.matchAll(COMMAND)];
    if (commands.length < 1 || d.replace(COMMAND, '').trim()) return null;
    const points = commands.map(m => [Number(m[2]), Number(m[3])]);
    return { svg, path: paths[0], circles, points, on: (x, y) => points.some(([px, py]) => Math.abs(px - x) < 1e-6 && Math.abs(py - y) < 1e-6) };
  }
  const nativeLabels = (svg) => [...svg.querySelectorAll('g[aria-hidden="true"][pointer-events="none"] > g')];
  /** AA's transparent hit rectangle, and the component above it that holds the drawn data and the hovered datum. */
  const hitOf = (svg) => [...svg.querySelectorAll('rect')].find(el => {
    const props = Object.entries(el).find(([k]) => k.startsWith('__reactProps$'))?.[1];
    return typeof props?.onMouseMove === 'function' && typeof props?.onMouseLeave === 'function';
  });
  function ownerOf(hit) {
    let f = hit && Object.entries(hit).find(([k]) => k.startsWith('__reactFiber$'))?.[1];
    while (f && !(Number.isFinite(f.memoizedProps?.maxRadiusPx) && Array.isArray(f.memoizedProps?.data))) f = f.return;
    return f;
  }
  function syncUnsafe(box, enabled) {
    clear(box);
    if (!enabled) return;
    const line = frontier(box);
    if (!line) return;
    const { svg, circles } = line;
    const ids = new Set(), keep = new Set();
    for (const c of circles) {
      const id = c.getAttribute('data-chart-item-id'), x = Number(c.getAttribute('cx')), y = Number(c.getAttribute('cy'));
      if (!id || !Number.isFinite(x) || !Number.isFinite(y)) return;
      ids.add(id);
      if (line.on(x, y)) keep.add(id);
    }
    const labels = nativeLabels(svg).map(el => [el, fiberKey(el)]);
    if (!keep.size || labels.some(([, id]) => !id || !ids.has(id))) return;
    for (const c of circles) if (!keep.has(c.getAttribute('data-chart-item-id'))) c.closest('.recharts-scatter-symbol')?.setAttribute('data-aap-pareto-hidden', '');
    for (const [el, id] of labels) if (!keep.has(id)) el.setAttribute('data-aap-pareto-hidden', '');
    // Release charts may draw additional model-to-model connectors in this same clipped layer.
    for (const p of line.path.parentElement.querySelectorAll('path')) if (p !== line.path) p.setAttribute('data-aap-pareto-hidden', '');
    // AA's transparent hit rectangle finds the nearest datum, including hidden circles.
    // Gate its native handler only when that nearest datum is hidden; retain frontier hover/click.
    const hit = hitOf(svg), f = ownerOf(hit);
    if (!hit || !f) { clear(box); return; }
    hit.__aaPlusParetoHit = { box, svg, circles, radius: f.memoizedProps.maxRadiusPx, keep };
    const hitProps = () => Object.entries(hit).find(([k]) => k.startsWith('__reactProps$'))?.[1];
    if (f.memoizedProps.activeDatum && !keep.has(String(f.memoizedProps.activeDatum.id))) hitProps()?.onMouseLeave?.();
    if (!bound.has(hit)) {
      bound.add(hit);
      const gate = e => {
        const current = hit.__aaPlusParetoHit;
        if (!current?.box.hasAttribute('data-aap-pareto-active')) return;
        const matrix = current.svg.getScreenCTM();
        if (!matrix) return;
        let nearest = null, distance = current.radius ** 2;
        for (const c of current.circles) {
          const pt = new DOMPoint(Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))).matrixTransform(matrix);
          const d = (pt.x-e.clientX)**2 + (pt.y-e.clientY)**2;
          if (d < distance) { distance = d; nearest = c; }
        }
        const owner = ownerOf(hit);
        const active = owner?.memoizedProps?.activeDatum;
        if (!nearest?.closest('[data-aap-pareto-hidden]') && !(e.type === 'click' && active && !current.keep.has(String(active.id)))) return;
        const props = Object.entries(hit).find(([k]) => k.startsWith('__reactProps$'))?.[1];
        props?.onMouseLeave?.();
        e.stopPropagation();
      };
      hit.addEventListener('mousemove', gate, true);
      hit.addEventListener('click', gate, true);
    }
    box.setAttribute('data-aap-pareto-active', '');
  }
  /* ---------------- names on the line ---------------- */
  const NS = 'http://www.w3.org/2000/svg';
  const drawn = new WeakMap();   // svg -> { key, layer, items: [{ id, circle, group, box }] }
  const shift = (el, layer) => { const m = el.getCTM(), o = layer.getCTM(); return [(m?.e ?? 0) - (o?.e ?? 0), (m?.f ?? 0) - (o?.f ?? 0)]; };
  const boxOf = (text, layer) => { const b = text.getBBox(), [dx, dy] = shift(text, layer); return [b.x + dx, b.y + dy, b.x + dx + b.width, b.y + dy + b.height]; };
  const dimmed = (g) => { const o = Number(g.getAttribute('opacity') ?? 1); return o < 1 ? o : null; };
  function unname(svg) {
    const was = drawn.get(svg);
    svg.querySelectorAll('.aap-pareto-names').forEach(el => el.remove());
    was?.items.forEach(i => i.circle.style.removeProperty('opacity'));
    drawn.delete(svg);
  }
  function names(box) {
    const svg = box.querySelector('.recharts-surface'), line = frontier(box);
    if (!svg) return;
    if (!line) return unname(svg);
    const native = nativeLabels(svg), dim = native.map(dimmed).find(o => o != null) ?? null, shape = JSON.stringify([line.points, line.circles.length, box.hasAttribute('data-aap-pareto-active')]);
    const key = shape + JSON.stringify(native.map(g => { const t = g.querySelector('text'); return [t?.getAttribute('x'), t?.getAttribute('y'), t?.getAttribute('fill')]; }));
    let now = drawn.get(svg);
    // While a point is hovered AA adds and moves labels of its own: keep the layout and only follow the fading.
    if (!now?.layer.isConnected || (dim == null ? now.key !== key : now.shape !== shape)) { unname(svg); now = { ...layout(line, native), key, shape }; drawn.set(svg, now); }
    const named = dim == null ? null : new Set(native.map(fiberKey)), lit = dim == null ? [] : native.filter(g => dimmed(g) == null).map(g => g.querySelector('text')).filter(Boolean).map(t => boxOf(t, now.layer));
    for (const i of now.items) {
      const hide = dim != null && (named.has(i.id) || lit.some(b => b[0] < i.box[2] && b[2] > i.box[0] && b[1] < i.box[3] && b[3] > i.box[1]));
      i.group.setAttribute('opacity', hide ? 0 : dim ?? 1);
      if (dim == null) i.circle.style.setProperty('opacity', '1'); else i.circle.style.removeProperty('opacity');
    }
  }
  /** Draw a name for every point on the line that has none, each at the clearest spot near its point. */
  function layout({ svg, circles, points, on }, native) {
    const layer = document.createElementNS(NS, 'g'), items = [], named = new Set(native.map(fiberKey));
    layer.setAttribute('class', 'aap-pareto-names'); layer.setAttribute('aria-hidden', 'true'); layer.style.pointerEvents = 'none'; svg.append(layer);
    const data = new Map((ownerOf(hitOf(svg))?.memoizedProps.data ?? []).map(d => [String(d.id), d])), rect = svg.querySelector('clipPath rect'), num = (k, or) => Number(rect?.getAttribute(k) ?? or);
    const left = num('x', 0), top = num('y', 0), right = left + num('width', svg.clientWidth), bottom = top + num('height', svg.clientHeight);
    const todo = circles.map(c => ({ c, x: Number(c.getAttribute('cx')), y: Number(c.getAttribute('cy')) })).filter(({ c, x, y }) => x >= left - 1 && x <= right + 1 && on(x, y) && !named.has(c.dataset.chartItemId)).sort((a, b) => a.x - b.x);
    // AA's own label is the pattern, so light and dark both match.
    const model = native.map(g => g.querySelector('text')).find(Boolean), lead = native.map(g => g.querySelector('line')).find(Boolean);
    const look = Object.fromEntries(Object.entries({ 'font-size': 11, 'font-weight': 400, fill: 'rgba(0, 0, 0, 0.75)', 'dominant-baseline': 'hanging', stroke: 'white', 'stroke-width': 3, 'stroke-linejoin': 'round', 'paint-order': 'stroke' }).map(([k, v]) => [k, model?.getAttribute(k) ?? v]));
    const leads = [];
    const visible = el => !el.closest('[data-aap-pareto-hidden]');
    // What a name must not cover: AA's own names, every dot, and the names placed before it. The line itself costs a little.
    const boxes = native.filter(visible).map(g => g.querySelector('text')).filter(Boolean).map(t => boxOf(t, layer));
    const dots = circles.filter(visible).map(c => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy')), Number(c.getAttribute('r'))]);
    const over = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    const line = points.slice(1).flatMap(([x2, y2], i) => { const [x1, y1] = points[i], n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 5)); return Array.from({ length: n + 1 }, (_, k) => [x1 + (x2 - x1) * k / n, y1 + (y2 - y1) * k / n]); });
    const end = (x, y, tx, ty, w, h) => [Math.max(tx, Math.min(x, tx + w)), ty > y ? ty : ty + h];
    const leader = (x, y, ...t) => { const [ex, ey] = end(x, y, ...t), n = Math.max(2, Math.ceil(Math.hypot(ex - x, ey - y) / 4)); return Array.from({ length: n }, (_, k) => [x + (ex - x) * k / n, y + (ey - y) * k / n]); };
    // On the release charts AA names each model once, on one of its efforts: the others then only need their effort.
    const written = new Set(native.filter(visible).map(g => g.querySelector('text')?.textContent.trim()));
    for (const { c, x, y } of todo) {
      const d = data.get(c.dataset.chartItemId), full = d?.tooltipLabel ?? d?.label; if (!full) continue;
      const [, model, effort] = String(full).match(/^(.*\S)\s*\(([^()]+)\)$/) ?? [], name = model && written.has(model) ? effort : full;
      const g = document.createElementNS(NS, 'g'), t = document.createElementNS(NS, 'text');
      for (const [k, v] of Object.entries(look)) t.setAttribute(k, v);
      t.textContent = name; g.append(t); layer.append(g);
      const { width: w, height: h } = t.getBBox();
      let best = null;
      const spots = [];
      for (const far of [9, 16, 26, 38, 52, 68]) spots.push([x + 8, y - h / 2, far - 9], [x - 8 - w, y - h / 2, far - 9], [x - w / 2, y - far - h, far], [x - w / 2, y + far, far], [x + 4, y - far - h, far], [x - 4 - w, y - far - h, far], [x + 4, y + far, far], [x - 4 - w, y + far, far]);
      for (const [tx, ty, far] of spots) {
        const b = [tx - 1, ty - 1, tx + w + 1, ty + h + 1];
        if (b[0] < left || b[2] > right || b[1] < top || b[3] > bottom) continue;
        const cost = boxes.reduce((a, o) => a + over(b, o) * 4, 0) + dots.reduce((a, [px, py, r]) => a + (px === x && py === y ? 0 : over(b, [px - r - 1, py - r - 1, px + r + 1, py + r + 1]) * 4), 0) + line.filter(([px, py]) => px > b[0] && px < b[2] && py > b[1] && py < b[3]).length * 45 + far * 1.2
          + leads.filter(([px, py]) => px > b[0] && px < b[2] && py > b[1] && py < b[3]).length * 120
          + (far > 14 ? leader(x, y, tx, ty, w, h).filter(([px, py]) => boxes.some(o => px > o[0] && px < o[2] && py > o[1] && py < o[3])).length * 120
            + dots.filter(([ox, oy, r]) => (ox !== x || oy !== y) && leader(x, y, tx, ty, w, h).some(([px, py]) => Math.hypot(px - ox, py - oy) < r + 2)).length * 3000 : 0);
        if (!best || cost < best.cost) best = { cost, tx, ty, b, far };
      }
      if (!best) { g.remove(); continue; }
      t.setAttribute('x', best.tx); t.setAttribute('y', best.ty); boxes.push(best.b); items.push({ id: c.dataset.chartItemId, circle: c, group: g, box: best.b });
      if (best.far > 14) {
        const l = document.createElementNS(NS, 'line'), [ex, ey] = end(x, y, best.tx, best.ty, w, h), a = Math.atan2(ey - y, ex - x), rad = Number(c.getAttribute('r')) + 1;
        for (const [k, v] of Object.entries({ x1: x + Math.cos(a) * rad, y1: y + Math.sin(a) * rad, x2: ex, y2: ey, stroke: lead?.getAttribute('stroke') ?? 'rgba(128, 128, 128, 0.5)', 'stroke-width': lead?.getAttribute('stroke-width') ?? 1 })) l.setAttribute(k, v);
        g.prepend(l); leads.push(...leader(x, y, best.tx, best.ty, w, h));
      }
    }
    return { layer, items };
  }
  function sync(box, enabled) {
    try { syncUnsafe(box, enabled); } catch (error) { clear(box); console.warn("AA Plus Pareto:", error); }
    try { names(box); } catch (error) { const svg = box.querySelector('.recharts-surface'); if (svg) unname(svg); console.warn("AA Plus Pareto names:", error); }
  }
  function chartFor(legend) {
    let box = legend;
    while (box && !box.querySelector(".recharts-surface")) {
      // Do not cross a chart heading into a neighboring, already mounted chart.
      if (box.querySelector("h3")) return null;
      box = box.parentElement;
    }
    if (box && (box.querySelectorAll("h3").length > 1 || [...box.querySelectorAll("span")].filter(el => el.textContent.trim() === "Pareto line").length !== 1)) return null;
    return box?.querySelectorAll(".recharts-surface").length === 1 ? box : null;
  }
  function render() {
    queued = false;
    if (path !== location.pathname) { for (const box of known) clear(box); known.clear(); chartStates = new WeakMap(); path = location.pathname; }
    if (!style.isConnected) document.head.append(style);
    const legends = [...document.querySelectorAll('span')].filter(el => el.textContent.trim() === 'Pareto line');
    const seen = new Set();
    legends.forEach((span) => {
      const legend = span.parentElement;
      const box = chartFor(legend);
      if (!box) return;
      seen.add(box); known.add(box);
      let label = legend.querySelector('.aap-pareto-toggle');
      if (!label) {
        label = document.createElement('label'); label.className = 'aap-pareto-toggle'; label.setAttribute('data-aaplus-ui', '');
        label.innerHTML = '<input type="checkbox" role="switch"> <span>Isolate Pareto Line</span>';
        legend.append(label);
        label.querySelector('input').addEventListener('change', e => { const current = chartFor(legend); if (!current) return; chartStates.set(current, e.target.checked); sync(current, e.target.checked); });
      }
      const input = label.querySelector('input'); if (!chartStates.has(box)) chartStates.set(box, false); input.checked = chartStates.get(box);
      sync(box, input.checked);
    });
    for (const box of known) if (!seen.has(box)) { clear(box); known.delete(box); }
  }
  function schedule() { if (!queued) { queued = true; requestAnimationFrame(render); } }
  function start() {
    schedule();
    new MutationObserver(mutations => {
      if (mutations.every(m => m.type === 'attributes' && /^data-aap-pareto-/.test(m.attributeName) || (m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest?.('.aap-pareto-toggle, .aap-pareto-names') || m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every(n => n.classList?.contains('aap-pareto-names')))) return;
      schedule();
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['d','cx','cy','transform','opacity','data-aap-pareto-hidden','data-aap-pareto-active'] });
    window.addEventListener('resize', schedule);
  }
  if (document.readyState === 'complete') start(); else window.addEventListener('load', () => setTimeout(start, 200), {once:true});
})();
