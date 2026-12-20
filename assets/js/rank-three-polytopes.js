(() => {
  "use strict";

  const root = document.getElementById("lp-polytopes");
  const get = name => root.querySelector("#lp-" + name);
  const clusters = get("clusters");
  const type = get("type");
  const filters = Array.from(root.querySelectorAll("[data-count]"));
  let catalogue, matches, current;

  // Each entry is a representative from proof/catalogue.json in
  // RankThreeLPAClassification. The graph6 labels index the points.
  // Faces wind outwards around the circle-packing realisation.
  function prepare(item) {
    const vertices = item.points.length;
    // Index the two incident facets of each edge for hidden-line drawing.
    const edges = new Map();
    item.counts = { vertices, facets: item.faces.length };
    for (const face of item.faces) {
      const n = face.length;
      item.counts[n] = (item.counts[n] || 0) + 1;
      for (let i = 0; i < n; i++) {
        const a = face[i], b = face[(i + 1) % n];
        const key = Math.min(a, b) * vertices + Math.max(a, b);
        if (edges.has(key)) edges.get(key).push(face);
        else edges.set(key, [a, b, face]);
      }
    }
    item.edges = Array.from(edges.values());
    item.counts.edges = item.edges.length;
    return item;
  }

  function numbers(items, key) {
    return [...new Set(items.map(item => item.counts[key] || 0))].sort((a, b) => a - b);
  }

  function applyFilters(preferred = current) {
    const active = filters.filter(input => input.value !== "");
    // Ignore a selector's own constraint when computing its alternatives.
    function eligible(except) {
      return catalogue.filter(item => active.every(input => input === except ||
        (item.counts[input.dataset.count] || 0) === Number(input.value)));
    }
    for (const input of filters) {
      const value = input.value;
      const values = numbers(eligible(input), input.dataset.count);
      input.replaceChildren(new Option("Any", ""), ...values.map(n => new Option(n, n)));
      input.value = value;
    }
    matches = eligible();
    get("toggle").querySelector("span").textContent = active.length ? "Filters (" + active.length + ")" : "Filters";
    get("clear").disabled = !active.length;
    clusters.replaceChildren(...numbers(matches, "vertices").map(n => new Option(n, n)));
    select(matches.includes(preferred) ? preferred : matches[0]);
  }

  function select(item) {
    const { vertices, edges, facets } = item.counts;
    const index = matches.indexOf(item);
    const group = matches.filter(t => t.counts.vertices === vertices);
    clusters.value = vertices;
    type.replaceChildren(...group.map((t, i) =>
      new Option(t.id + (group.length > 1 ? " \u00b7 " + (i + 1) + "/" + group.length : ""), t.id)
    ));
    type.value = item.id;
    get("position").textContent = (index + 1) + " / " + matches.length;
    get("prev").disabled = index === 0;
    get("next").disabled = index === matches.length - 1;
    if (current === item) return;
    current = item;
    get("counts").textContent = vertices + " vertices, " + edges + " edges, " + facets + " facets";
    get("graph").value = item.graph6;
    get("graph").scrollLeft = 0;
    get("seed").replaceChildren(...item.seed.map(polynomial));
    canvas.setAttribute("aria-label", item.id + ", " + get("counts").textContent +
      ". Drag or use arrow keys to rotate. Press Home to reset.");
    reset();
  }

  function polynomial(expression, i) {
    const row = document.createElement("div");
    const variable = document.createElement("var");
    variable.textContent = "xyz"[i];
    row.append("(", variable, ", ");
    for (const token of expression.match(/\^\d+|\d+|[xyz]|\+/g)) {
      if (token === "+") row.append(" + ");
      else if (/^\d/.test(token)) row.append(token);
      else {
        const exponent = token.startsWith("^");
        const term = document.createElement(exponent ? "sup" : "var");
        term.textContent = exponent ? token.slice(1) : token;
        row.append(term);
      }
    }
    row.append(")");
    return row;
  }

  // Primitive polynomials over ZZ, using the same polynomial generators as
  // the Sage replay. An unused coefficient bypasses symbolic conversion.
  function sageCode() {
    const rows = current.seed.map((f, i) => "xyz"[i] + ": " + f);
    return 'x, y, z, u = polygens(ZZ, "x,y,z,u")\nS = LPASeed({' +
      rows.join(", ") + "}, coefficients=(u,))";
  }

  function copyButton(button, value) {
    const label = button.textContent;
    let timer;
    button.addEventListener("click", async () => {
      const text = value();
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Clipboard access may be unavailable on a local HTTP preview.
        const field = document.createElement("textarea");
        field.value = text;
        field.style.cssText = "position:fixed;top:0;left:0;opacity:0";
        document.body.append(field);
        field.select();
        let copied = false;
        try { copied = document.execCommand("copy"); } catch {}
        field.remove();
        button.focus({ preventScroll: true });
        if (!copied) {
          window.prompt("Copy to clipboard", text);
          return;
        }
      }
      button.textContent = get("feedback").textContent = "Copied";
      clearTimeout(timer);
      timer = setTimeout(() => {
        button.textContent = label;
        get("feedback").textContent = "";
      }, 1500);
    });
  }

  get("toggle").onclick = event => {
    const panel = get("filters");
    panel.hidden = !panel.hidden;
    event.currentTarget.setAttribute("aria-expanded", String(!panel.hidden));
  };
  get("clear").onclick = () => {
    for (const input of filters) input.value = "";
    applyFilters();
  };
  for (const input of filters) input.onchange = () => applyFilters();
  clusters.onchange = () => select(matches.find(t => t.counts.vertices === Number(clusters.value)));
  type.onchange = () => select(matches.find(t => t.id === type.value));
  get("prev").onclick = () => select(matches[matches.indexOf(current) - 1]);
  get("next").onclick = () => select(matches[matches.indexOf(current) + 1]);
  get("graph").onclick = event => event.target.select();
  copyButton(get("copy-graph"), () => current.graph6);
  copyButton(get("copy-seed"), sageCode);

  const canvas = get("solid");
  const ctx = canvas.getContext("2d");
  const colours = { 3: 207, 4: 190, 5: 38, 6: 155, 8: 256 };
  let points, radius, zoom, drag, frame;

  function reset() {
    points = current.points;
    radius = Math.max(...points.map(p => Math.hypot(...p)));
    zoom = 1;
    magnify(1);
  }

  function rotate(yaw, pitch) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const a = Math.cos(pitch), b = Math.sin(pitch);
    points = points.map(([x, y, z]) => {
      const depth = z * c - x * s;
      return [x * c + z * s, y * a - depth * b, y * b + depth * a];
    });
    redraw();
  }

  function redraw() {
    if (points && !frame) frame = requestAnimationFrame(draw);
  }

  function draw() {
    frame = null;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const scale = zoom * 0.445 * Math.min(width, height) / radius;
    const xy = points.map(([x, y]) => [scale * x, -scale * y]);
    const xs = xy.map(p => p[0]), ys = xy.map(p => p[1]);
    ctx.translate((width - Math.min(...xs) - Math.max(...xs)) / 2,
                  (height - Math.min(...ys) - Math.max(...ys)) / 2);
    const ink = "#1c303c";
    const front = new Set();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = 1.45;
    ctx.strokeStyle = ink;

    // Orthographic projection of a convex solid. The outward normal gives
    // both face visibility and the amount of light from the upper left.
    for (const face of current.faces) {
      let nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < face.length; i++) {
        const [x, y, z] = points[face[i]];
        const [u, v, w] = points[face[(i + 1) % face.length]];
        nx += y * w - z * v;
        ny += z * u - x * w;
        nz += x * v - y * u;
      }
      if (nz <= 0) continue;
      front.add(face);
      const light = (-0.48 * nx + 0.72 * ny + 0.5 * nz) / Math.hypot(nx, ny, nz);
      const hue = colours[face.length];
      ctx.fillStyle = "hsl(" + hue + ", 48%, " + (70 + 22 * light) + "%)";
      ctx.beginPath();
      for (const i of face) ctx.lineTo(...xy[i]);
      ctx.closePath();
      ctx.fill();
    }

    const visible = new Set();
    const outline = new Path2D(), hidden = new Path2D();
    for (const [u, v, left, right] of current.edges) {
      const path = front.has(left) || front.has(right) ? outline : hidden;
      if (path === outline) visible.add(u).add(v);
      path.moveTo(...xy[u]);
      path.lineTo(...xy[v]);
    }
    if (get("hidden").checked) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      ctx.stroke(hidden);
      ctx.restore();
    }
    ctx.stroke(outline);
    ctx.fillStyle = ink;
    for (const i of visible) {
      ctx.beginPath();
      ctx.arc(...xy[i], points.length > 40 ? 2.15 : 2.75, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  function magnify(factor) {
    zoom = Math.min(3, Math.max(0.5, zoom * factor));
    get("in").disabled = zoom >= 3;
    get("out").disabled = zoom <= 0.5;
    redraw();
  }

  canvas.onpointerdown = event => {
    if (event.button !== 0 || drag) return;
    canvas.setPointerCapture(event.pointerId);
    drag = event;
  };
  canvas.onpointermove = event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const step = Math.PI / Math.min(canvas.clientWidth, canvas.clientHeight);
    rotate((event.clientX - drag.clientX) * step, (event.clientY - drag.clientY) * step);
    drag = event;
  };
  canvas.onlostpointercapture = () => { drag = null; };
  canvas.onkeydown = event => {
    switch (event.key) {
      case "ArrowLeft": rotate(-0.15, 0); break;
      case "ArrowRight": rotate(0.15, 0); break;
      case "ArrowUp": rotate(0, -0.15); break;
      case "ArrowDown": rotate(0, 0.15); break;
      case "+": magnify(1.2); break;
      case "-": magnify(1 / 1.2); break;
      case "Home": reset(); break;
      default: return;
    }
    event.preventDefault();
  };
  get("in").onclick = () => magnify(1.2);
  get("out").onclick = () => magnify(1 / 1.2);
  get("reset").onclick = reset;
  get("hidden").onchange = redraw;
  new ResizeObserver(redraw).observe(canvas);

  fetch(root.dataset.catalogue)
    .then(response => {
      if (!response.ok) throw new Error(response.statusText);
      return response.json();
    })
    .then(data => {
      catalogue = data.map(prepare);
      get("browser").hidden = false;
      // Appendix B links identify a type, independently of its position in the list.
      const id = new URLSearchParams(window.location.search).get("polytope");
      const initial = catalogue.find(item => item.id === id);
      applyFilters(initial);
      get("loading").hidden = true;
      // The fragment may have been reached while only the loading line was visible.
      if (initial) root.scrollIntoView();
    })
    .catch(error => {
      get("loading").textContent = "Could not load the polytope catalogue.";
      console.error(error);
    });
})();
