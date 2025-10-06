const trafficInput = document.getElementById("traffic");
const serviceCountInput = document.getElementById("serviceCount");
const errorRateInput = document.getElementById("errorRate");
const tailInput = document.getElementById("tail");
const pauseBtn = document.getElementById("pause");
const spikeBtn = document.getElementById("spike");
const resetBtn = document.getElementById("reset");
const metricsEl = document.getElementById("metrics");

const mapCanvas = document.getElementById("serviceMap");
const mapCtx = mapCanvas.getContext("2d");
const traceCanvas = document.getElementById("traceView");
const traceCtx = traceCanvas.getContext("2d");
const timelineCanvas = document.getElementById("timeline");
const timelineCtx = timelineCanvas.getContext("2d");

let running = true;
let services = [];
let latestTrace = [];
let history = [];
let time = 0;
let spike = 0;

let reqTotal = 0;
let errTotal = 0;
let latencyTotal = 0;
let latencySamples = 0;

function updateLabels() {
  document.getElementById("trafficValue").textContent = `${trafficInput.value} req/s`;
  document.getElementById("serviceCountValue").textContent = serviceCountInput.value;
  document.getElementById("errorRateValue").textContent = `${Number(errorRateInput.value).toFixed(1)}%`;
  document.getElementById("tailValue").textContent = Number(tailInput.value).toFixed(1);
}

function resize(canvas, ctx) {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(rect.width * dpr);
  canvas.height = Math.floor(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function initServices() {
  const n = Number(serviceCountInput.value);
  services = Array.from({ length: n }, (_, i) => ({
    id: i,
    name: `svc-${i + 1}`,
    baseLatency: 8 + Math.random() * 35,
    calls: i === 0 ? [1, 2] : i < n - 2 ? [i + 1] : [],
    errorRate: 0.001 + Math.random() * 0.015,
    load: 0,
    errors: 0
  }));

  for (let i = 0; i < n; i += 1) {
    if (Math.random() < 0.35 && i + 2 < n) {
      services[i].calls.push(i + 2);
    }
  }

  reqTotal = 0;
  errTotal = 0;
  latencyTotal = 0;
  latencySamples = 0;
  history = [];
  latestTrace = [];
  time = 0;
  spike = 0;
}

function randomLatency(base) {
  const tail = Number(tailInput.value) + spike;
  const p = Math.random();
  if (p < 0.93) {
    return base * (0.6 + Math.random() * 0.8);
  }
  return base * tail * (1 + Math.random() * 1.8);
}

function simulateSpan(serviceId, depth = 0, start = 0) {
  const service = services[serviceId];
  const own = randomLatency(service.baseLatency);
  const spans = [];
  let cursor = start;
  let childMaxEnd = start;
  let hadError = false;

  for (const callee of service.calls) {
    if (depth > 3) break;
    if (Math.random() < 0.75) {
      const child = simulateSpan(callee, depth + 1, cursor + Math.random() * 3);
      spans.push(...child.spans);
      childMaxEnd = Math.max(childMaxEnd, child.end);
      hadError = hadError || child.error;
    }
  }

  const end = Math.max(start + own, childMaxEnd + own * 0.35);
  const errInjected = Math.random() < service.errorRate + Number(errorRateInput.value) / 1000;
  const error = hadError || errInjected;

  if (error) service.errors += 1;

  spans.push({
    serviceId,
    name: service.name,
    depth,
    start,
    end,
    duration: end - start,
    error
  });

  return { spans, end, error };
}

function tick(dt) {
  time += dt;
  spike *= 0.94;

  const reqPerSec = Number(trafficInput.value);
  const frameReq = Math.max(1, Math.floor(reqPerSec * dt));

  services.forEach((s) => {
    s.load *= 0.8;
  });

  let frameLatencies = [];
  let frameErrors = 0;

  for (let i = 0; i < frameReq; i += 1) {
    const trace = simulateSpan(0, 0, 0);
    const root = trace.spans.find((s) => s.depth === 0);

    reqTotal += 1;
    frameLatencies.push(root.duration);
    latencyTotal += root.duration;
    latencySamples += 1;

    if (trace.error) {
      errTotal += 1;
      frameErrors += 1;
    }

    trace.spans.forEach((span) => {
      services[span.serviceId].load += 1;
    });

    if (i === frameReq - 1) {
      latestTrace = trace.spans.sort((a, b) => a.start - b.start);
    }
  }

  frameLatencies.sort((a, b) => a - b);
  const p95 = frameLatencies[Math.floor(frameLatencies.length * 0.95)] || 0;
  const errRate = frameReq ? (frameErrors / frameReq) * 100 : 0;

  history.push({ p95, errRate, throughput: frameReq / dt });
  if (history.length > 240) history.shift();
}

function drawServiceMap() {
  resize(mapCanvas, mapCtx);
  const w = mapCanvas.clientWidth;
  const h = mapCanvas.clientHeight;

  mapCtx.fillStyle = "#09111b";
  mapCtx.fillRect(0, 0, w, h);

  const nodes = services.map((s, i) => {
    const x = 40 + (i / Math.max(1, services.length - 1)) * (w - 80);
    const y = h * 0.5 + Math.sin(i * 1.35) * 44;
    return { ...s, x, y };
  });

  mapCtx.strokeStyle = "#2a425c";
  mapCtx.lineWidth = 1.5;
  nodes.forEach((n) => {
    n.calls.forEach((targetId) => {
      const t = nodes[targetId];
      if (!t) return;
      mapCtx.beginPath();
      mapCtx.moveTo(n.x, n.y);
      mapCtx.lineTo(t.x, t.y);
      mapCtx.stroke();
    });
  });

  nodes.forEach((n) => {
    const load = Math.min(1, n.load / 70);
    const red = Math.floor(255 * load);
    const green = Math.floor(220 * (1 - load));

    mapCtx.fillStyle = `rgb(${red},${green},180)`;
    mapCtx.beginPath();
    mapCtx.arc(n.x, n.y, 16, 0, Math.PI * 2);
    mapCtx.fill();

    mapCtx.fillStyle = "#0e1724";
    mapCtx.textAlign = "center";
    mapCtx.font = "11px Sora, sans-serif";
    mapCtx.fillText(n.name, n.x, n.y + 4);

    mapCtx.fillStyle = "#d7e6f8";
    mapCtx.fillText(`${n.baseLatency.toFixed(0)}ms`, n.x, n.y + 28);
  });

  mapCtx.textAlign = "left";
}

function drawTraceView() {
  resize(traceCanvas, traceCtx);
  const w = traceCanvas.clientWidth;
  const h = traceCanvas.clientHeight;
  const pad = { t: 20, r: 12, b: 18, l: 52 };

  traceCtx.fillStyle = "#09111b";
  traceCtx.fillRect(0, 0, w, h);

  if (!latestTrace.length) return;

  const maxEnd = Math.max(...latestTrace.map((s) => s.end));
  const laneH = 24;

  latestTrace.forEach((span) => {
    const x = pad.l + (span.start / maxEnd) * (w - pad.l - pad.r);
    const wSpan = Math.max(2, (span.duration / maxEnd) * (w - pad.l - pad.r));
    const y = pad.t + span.depth * laneH;

    traceCtx.fillStyle = span.error ? "#ff8b7b" : "#84f0c6";
    traceCtx.fillRect(x, y, wSpan, laneH - 6);

    traceCtx.fillStyle = "#101722";
    traceCtx.font = "10px Sora, sans-serif";
    traceCtx.fillText(span.name, x + 4, y + 12);
  });

  traceCtx.fillStyle = "#d6e5f8";
  traceCtx.font = "11px Sora, sans-serif";
  traceCtx.fillText("Latest trace spans", 8, 14);
}

function drawTimeline() {
  resize(timelineCanvas, timelineCtx);
  const w = timelineCanvas.clientWidth;
  const h = timelineCanvas.clientHeight;
  const pad = { t: 18, r: 18, b: 24, l: 44 };

  timelineCtx.fillStyle = "#09121b";
  timelineCtx.fillRect(0, 0, w, h);

  if (!history.length) return;

  function x(i) {
    return pad.l + (i / Math.max(1, history.length - 1)) * (w - pad.l - pad.r);
  }

  function yP95(v) {
    return h - pad.b - (Math.min(400, v) / 400) * (h - pad.t - pad.b);
  }

  function yErr(v) {
    return h - pad.b - (Math.min(25, v) / 25) * (h - pad.t - pad.b);
  }

  timelineCtx.strokeStyle = "#203851";
  for (let i = 0; i <= 4; i += 1) {
    const yy = pad.t + (i / 4) * (h - pad.t - pad.b);
    timelineCtx.beginPath();
    timelineCtx.moveTo(pad.l, yy);
    timelineCtx.lineTo(w - pad.r, yy);
    timelineCtx.stroke();
  }

  timelineCtx.beginPath();
  history.forEach((row, i) => {
    const xx = x(i);
    const yy = yP95(row.p95);
    if (i === 0) timelineCtx.moveTo(xx, yy);
    else timelineCtx.lineTo(xx, yy);
  });
  timelineCtx.strokeStyle = "#86f0c8";
  timelineCtx.lineWidth = 2;
  timelineCtx.stroke();

  timelineCtx.beginPath();
  history.forEach((row, i) => {
    const xx = x(i);
    const yy = yErr(row.errRate);
    if (i === 0) timelineCtx.moveTo(xx, yy);
    else timelineCtx.lineTo(xx, yy);
  });
  timelineCtx.strokeStyle = "#ffb27b";
  timelineCtx.lineWidth = 1.8;
  timelineCtx.stroke();

  timelineCtx.fillStyle = "#d6e5f8";
  timelineCtx.font = "11px Sora, sans-serif";
  timelineCtx.fillText("p95 latency (green) / error % (orange)", 8, 14);
}

function updateMetrics() {
  const avgLatency = latencySamples ? latencyTotal / latencySamples : 0;
  const errorRate = reqTotal ? (errTotal / reqTotal) * 100 : 0;
  const latest = history[history.length - 1] || { throughput: 0, p95: 0, errRate: 0 };

  metricsEl.innerHTML = [
    `<strong>Total Requests:</strong> ${reqTotal}`,
    `<strong>Avg Latency:</strong> ${avgLatency.toFixed(2)} ms`,
    `<strong>p95 Latency:</strong> ${latest.p95.toFixed(2)} ms`,
    `<strong>Error Rate:</strong> ${errorRate.toFixed(2)}%`,
    `<strong>Throughput:</strong> ${latest.throughput.toFixed(0)} req/s`,
    `<strong>Sim Time:</strong> ${time.toFixed(1)} s`
  ].join("<br>");
}

let last = performance.now();
function frame(ts) {
  const dt = Math.min(0.05, (ts - last) / 1000);
  last = ts;

  if (running) tick(dt);

  drawServiceMap();
  drawTraceView();
  drawTimeline();
  updateMetrics();

  requestAnimationFrame(frame);
}

[trafficInput, serviceCountInput, errorRateInput, tailInput].forEach((el) => {
  el.addEventListener("input", updateLabels);
});

serviceCountInput.addEventListener("change", initServices);
pauseBtn.addEventListener("click", () => {
  running = !running;
  pauseBtn.textContent = running ? "Pause" : "Resume";
});

spikeBtn.addEventListener("click", () => {
  spike += 1.2;
});

resetBtn.addEventListener("click", initServices);
window.addEventListener("resize", () => {
  initServices();
});

updateLabels();
initServices();
requestAnimationFrame((ts) => {
  last = ts;
  requestAnimationFrame(frame);
});
