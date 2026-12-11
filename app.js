(function () {
  "use strict";

  const state = {
    pdfDoc: null,
    pdfBytes: null,
    fileName: "",
    page: 1,
    scale: 1,
    tool: "select",
    fontSize: 12,
    fontFamily: "Arial",
    color: "#172033",
    bold: false,
    strokeSize: 2,
    annotations: {},
    textEdits: {},
    selected: null,
    drawing: false,
    points: [],
    start: null,
    undo: [],
    redo: [],
    summary: ""
  };

  const $ = id => document.getElementById(id);
  const el = {
    pdfInput: $("pdf-input"), imageInput: $("image-input"), dropzone: $("dropzone"),
    canvasWrap: $("canvas-wrap"), pageShell: $("page-shell"), pdfCanvas: $("pdf-canvas"),
    annotationCanvas: $("annotation-canvas"), textLayer: $("text-layer"),
    thumbnails: $("thumbnails"), documentName: $("document-name"),
    pageNumber: $("page-number"), pageCount: $("page-count"), pageTotal: $("page-total"),
    zoomLabel: $("zoom-label"), toast: $("toast")
  };

  let toastTimer;
  function toast(message) {
    clearTimeout(toastTimer);
    el.toast.textContent = message;
    el.toast.classList.remove("hidden");
    toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2600);
  }

  function enableDocumentControls(enabled) {
    ["save-pdf", "export-word", "insert-image", "stamp", "run-summary", "translate-page",
      "send-question", "prev-page", "next-page"].forEach(id => $(id).disabled = !enabled);
  }

  async function loadPdf(file) {
    if (!file || file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      toast("Lütfen geçerli bir PDF dosyası seçin.");
      return;
    }
    if (!window.pdfjsLib) {
      toast("PDF motoru yüklenemedi. İnternet bağlantısını kontrol edin.");
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      state.pdfBytes = new Uint8Array(buffer.slice(0));
      state.fileName = file.name;
      state.page = 1;
      state.annotations = {};
      state.textEdits = {};
      state.undo = [];
      state.redo = [];
      state.selected = null;

      pdfjsLib.GlobalWorkerOptions.workerSrc = location.protocol === "file:"
        ? undefined
        : "vendor/pdf.worker.min.js";
      const task = pdfjsLib.getDocument({ data: state.pdfBytes.slice(0) });
      state.pdfDoc = await task.promise;

      el.documentName.textContent = state.fileName;
      el.dropzone.classList.add("hidden");
      el.canvasWrap.classList.remove("hidden");
      enableDocumentControls(true);
      buildThumbnails();
      await renderPage(1);
      toast(`${file.name} açıldı.`);
    } catch (error) {
      console.error(error);
      toast("PDF açılamadı: " + (error.message || "Dosya bozuk olabilir."));
    }
  }

  async function renderPage(number) {
    if (!state.pdfDoc) return;
    number = Math.max(1, Math.min(number, state.pdfDoc.numPages));
    state.page = number;
    const page = await state.pdfDoc.getPage(number);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = state.scale || 1;
    const viewport = page.getViewport({ scale });

    el.pdfCanvas.width = viewport.width;
    el.pdfCanvas.height = viewport.height;
    el.annotationCanvas.width = viewport.width;
    el.annotationCanvas.height = viewport.height;
    el.pageShell.style.width = viewport.width + "px";
    el.pageShell.style.height = viewport.height + "px";
    el.textLayer.style.width = viewport.width + "px";
    el.textLayer.style.height = viewport.height + "px";
    el.textLayer.innerHTML = "";

    await page.render({ canvasContext: el.pdfCanvas.getContext("2d"), viewport }).promise;

    const textContent = await page.getTextContent();
    state.textEdits[number] ||= {};
    textContent.items.forEach((item, index) => {
      if (!item.str || !item.str.trim()) return;
      const transform = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const fontSize = Math.max(8, Math.hypot(transform[2], transform[3]));
      const id = `original-${index}`;
      const edit = state.textEdits[number][id] ||= {
        id, x: transform[4], y: transform[5] - fontSize * .9,
        w: Math.max(24, item.width * scale), h: Math.max(16, fontSize * 1.2),
        text: item.str, original: item.str, fontSize, fontFamily: "Arial",
        color: "#172033", modified: false
      };
      createTextNode(edit, id);
    });

    el.pageNumber.value = number;
    el.pageCount.textContent = state.pdfDoc.numPages;
    el.pageTotal.textContent = state.pdfDoc.numPages;
    el.zoomLabel.textContent = Math.round(scale * 100) + "%";
    $("prev-page").disabled = number <= 1;
    $("next-page").disabled = number >= state.pdfDoc.numPages;
    renderThumbnailsActive();
    redraw();
  }

  function createTextNode(edit, id) {
    const node = document.createElement("div");
    node.className = "text-node";
    node.contentEditable = "true";
    node.spellcheck = false;
    node.dataset.id = id;
    node.textContent = edit.text;
    applyTextNodeStyle(node, edit);
    node.addEventListener("input", () => {
      edit.text = node.innerText;
      edit.modified = true;
    });
    el.textLayer.appendChild(node);
  }

  function applyTextNodeStyle(node, edit) {
    node.style.left = edit.x + "px";
    node.style.top = edit.y + "px";
    node.style.width = edit.w + "px";
    node.style.minHeight = edit.h + "px";
    node.style.fontSize = edit.fontSize + "px";
    node.style.fontFamily = edit.fontFamily;
    node.style.color = edit.modified ? edit.color : "transparent";
  }

  async function buildThumbnails() {
    el.thumbnails.innerHTML = "";
    for (let number = 1; number <= state.pdfDoc.numPages; number++) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "thumbnail";
      card.dataset.page = number;
      card.innerHTML = `<canvas></canvas><span>${number}. Sayfa</span>`;
      card.addEventListener("click", () => renderPage(number));
      el.thumbnails.appendChild(card);
      const page = await state.pdfDoc.getPage(number);
      const viewport = page.getViewport({ scale: .18 });
      const canvas = card.querySelector("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    }
    renderThumbnailsActive();
  }

  function renderThumbnailsActive() {
    document.querySelectorAll(".thumbnail").forEach(card =>
      card.classList.toggle("active", Number(card.dataset.page) === state.page));
  }

  function snapshot() {
    state.undo.push(JSON.stringify({ annotations: state.annotations, textEdits: state.textEdits }));
    if (state.undo.length > 30) state.undo.shift();
    state.redo = [];
    $("undo").disabled = false;
    $("redo").disabled = true;
  }

  function restore(serialized) {
    const data = JSON.parse(serialized);
    state.annotations = data.annotations || {};
    state.textEdits = data.textEdits || {};
    state.selected = null;
    $("delete").disabled = true;
    renderPage(state.page);
  }

  $("undo").addEventListener("click", () => {
    if (!state.undo.length) return;
    state.redo.push(JSON.stringify({ annotations: state.annotations, textEdits: state.textEdits }));
    restore(state.undo.pop());
    $("redo").disabled = false;
    $("undo").disabled = state.undo.length === 0;
  });

  $("redo").addEventListener("click", () => {
    if (!state.redo.length) return;
    state.undo.push(JSON.stringify({ annotations: state.annotations, textEdits: state.textEdits }));
    restore(state.redo.pop());
    $("undo").disabled = false;
    $("redo").disabled = state.redo.length === 0;
  });

  function setTool(tool) {
    state.tool = tool;
    document.querySelectorAll("[data-tool]").forEach(button =>
      button.classList.toggle("active", button.dataset.tool === tool));
  }

  document.querySelectorAll("[data-tool]").forEach(button =>
    button.addEventListener("click", () => setTool(button.dataset.tool)));

  $("font-family").addEventListener("change", event => state.fontFamily = event.target.value);
  $("font-size").addEventListener("change", event => state.fontSize = Number(event.target.value) || 12);
  $("text-color").addEventListener("input", event => state.color = event.target.value);
  $("bold").addEventListener("click", event => {
    state.bold = !state.bold;
    event.currentTarget.classList.toggle("active", state.bold);
  });
  $("stroke-size").addEventListener("input", event => state.strokeSize = Number(event.target.value));

  function canvasPoint(event) {
    const rect = el.annotationCanvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function addAnnotation(annotation) {
    state.annotations[state.page] ||= [];
    annotation.id = `ann-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    state.annotations[state.page].push(annotation);
    state.selected = annotation;
    $("delete").disabled = false;
  }

  el.annotationCanvas.addEventListener("mousedown", event => {
    if (!state.pdfDoc) return;
    const point = canvasPoint(event);

    if (state.tool === "select") {
      const list = state.annotations[state.page] || [];
      state.selected = [...list].reverse().find(item =>
        point.x >= item.x && point.x <= item.x + (item.w || 120) &&
        point.y >= item.y && point.y <= item.y + (item.h || 30));
      $("delete").disabled = !state.selected;
      redraw();
      return;
    }

    if (state.tool === "text") {
      snapshot();
      const id = `custom-${Date.now()}`;
      state.textEdits[state.page] ||= {};
      const edit = {
        id, x: point.x, y: point.y, w: 180, h: 24, text: "Yeni metin",
        original: "", fontSize: state.fontSize, fontFamily: state.fontFamily,
        color: state.color, bold: state.bold, modified: true
      };
      state.textEdits[state.page][id] = edit;
      createTextNode(edit, id);
      setTool("select");
      const node = el.textLayer.querySelector(`[data-id="${id}"]`);
      node?.focus();
      return;
    }

    snapshot();
    state.drawing = true;
    state.start = point;
    state.points = [point];
  });

  el.annotationCanvas.addEventListener("mousemove", event => {
    if (!state.drawing) return;
    const point = canvasPoint(event);
    if (state.tool === "pen" || state.tool === "highlight") state.points.push(point);
    redraw();
    drawPreview(point);
  });

  window.addEventListener("mouseup", event => {
    if (!state.drawing) return;
    state.drawing = false;
    const point = canvasPoint(event);
    const start = state.start;
    const width = point.x - start.x;
    const height = point.y - start.y;

    if (state.tool === "pen" || state.tool === "highlight") {
      addAnnotation({ type: state.tool, points: [...state.points], x: 0, y: 0,
        w: 0, h: 0, color: state.tool === "highlight" ? "#facc15" : state.color,
        size: state.strokeSize });
    } else if (state.tool === "whiteout") {
      addAnnotation({ type: "whiteout", x: Math.min(start.x, point.x),
        y: Math.min(start.y, point.y), w: Math.max(8, Math.abs(width)),
        h: Math.max(8, Math.abs(height)) });
    } else if (["rect", "circle", "line", "arrow"].includes(state.tool)) {
      addAnnotation({ type: state.tool,
        x: ["line", "arrow"].includes(state.tool) ? start.x : Math.min(start.x, point.x),
        y: ["line", "arrow"].includes(state.tool) ? start.y : Math.min(start.y, point.y),
        w: ["line", "arrow"].includes(state.tool) ? width : Math.max(8, Math.abs(width)),
        h: ["line", "arrow"].includes(state.tool) ? height : Math.max(8, Math.abs(height)),
        color: state.color, size: state.strokeSize });
    }
    redraw();
  });

  function drawPreview(point) {
    const ctx = el.annotationCanvas.getContext("2d");
    ctx.save();
    ctx.strokeStyle = state.tool === "highlight" ? "rgba(250,204,21,.55)" : state.color;
    ctx.lineWidth = state.strokeSize;
    ctx.beginPath();
    if (state.tool === "pen" || state.tool === "highlight") {
      ctx.moveTo(state.points[0].x, state.points[0].y);
      state.points.forEach(p => ctx.lineTo(p.x, p.y));
      ctx.stroke();
    } else if (state.tool === "rect") {
      ctx.strokeRect(state.start.x, state.start.y, point.x - state.start.x, point.y - state.start.y);
    } else if (state.tool === "circle") {
      const rx = Math.abs(point.x - state.start.x) / 2;
      const ry = Math.abs(point.y - state.start.y) / 2;
      ctx.ellipse(state.start.x + (point.x - state.start.x) / 2,
        state.start.y + (point.y - state.start.y) / 2, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (state.tool === "line" || state.tool === "arrow") {
      ctx.moveTo(state.start.x, state.start.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
    } else if (state.tool === "whiteout") {
      ctx.fillStyle = "#fff";
      ctx.fillRect(state.start.x, state.start.y, point.x - state.start.x, point.y - state.start.y);
    }
    ctx.restore();
  }

  function redraw() {
    const ctx = el.annotationCanvas.getContext("2d");
    ctx.clearRect(0, 0, el.annotationCanvas.width, el.annotationCanvas.height);
    const list = state.annotations[state.page] || [];
    list.forEach(annotation => drawAnnotation(ctx, annotation));
  }

  function drawAnnotation(ctx, ann) {
    ctx.save();
    ctx.strokeStyle = ann.color || "#172033";
    ctx.fillStyle = ann.color || "#172033";
    ctx.lineWidth = ann.size || 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (ann.type === "whiteout") {
      ctx.fillStyle = "#fff";
      ctx.fillRect(ann.x, ann.y, ann.w, ann.h);
    } else if (ann.type === "rect") {
      ctx.strokeRect(ann.x, ann.y, ann.w, ann.h);
    } else if (ann.type === "circle") {
      ctx.beginPath();
      ctx.ellipse(ann.x + ann.w / 2, ann.y + ann.h / 2, ann.w / 2, ann.h / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (ann.type === "line" || ann.type === "arrow") {
      ctx.beginPath();
      ctx.moveTo(ann.x, ann.y);
      ctx.lineTo(ann.x + ann.w, ann.y + ann.h);
      ctx.stroke();
      if (ann.type === "arrow") {
        const angle = Math.atan2(ann.h, ann.w);
        const length = 12;
        ctx.beginPath();
        ctx.moveTo(ann.x + ann.w, ann.y + ann.h);
        ctx.lineTo(ann.x + ann.w - length * Math.cos(angle - .5),
          ann.y + ann.h - length * Math.sin(angle - .5));
        ctx.moveTo(ann.x + ann.w, ann.y + ann.h);
        ctx.lineTo(ann.x + ann.w - length * Math.cos(angle + .5),
          ann.y + ann.h - length * Math.sin(angle + .5));
        ctx.stroke();
      }
    } else if ((ann.type === "pen" || ann.type === "highlight") && ann.points?.length) {
      ctx.strokeStyle = ann.type === "highlight" ? "rgba(250,204,21,.55)" : ann.color;
      ctx.lineWidth = ann.type === "highlight" ? 12 : ann.size || 2;
      ctx.beginPath();
      ctx.moveTo(ann.points[0].x, ann.points[0].y);
      ann.points.slice(1).forEach(p => ctx.lineTo(p.x, p.y));
      ctx.stroke();
    } else if (ann.type === "stamp") {
      ctx.font = "800 14px Arial";
      const width = ctx.measureText(ann.text).width + 20;
      ctx.fillStyle = "#fff";
      ctx.fillRect(ann.x, ann.y, width, 28);
      ctx.strokeStyle = ann.color;
      ctx.strokeRect(ann.x, ann.y, width, 28);
      ctx.fillStyle = ann.color;
      ctx.fillText(ann.text, ann.x + 10, ann.y + 19);
    } else if (ann.type === "image" && ann.image?.complete) {
      ctx.drawImage(ann.image, ann.x, ann.y, ann.w, ann.h);
    }
    ctx.restore();
  }

  $("delete").addEventListener("click", () => {
    if (!state.selected) return;
    snapshot();
    state.annotations[state.page] = (state.annotations[state.page] || [])
      .filter(ann => ann.id !== state.selected.id);
    state.selected = null;
    $("delete").disabled = true;
    redraw();
  });

  $("stamp").addEventListener("click", () => {
    snapshot();
    addAnnotation({ type: "stamp", x: 60, y: 60, w: 160, h: 28, text: "ONAYLANDI", color: "#047857" });
    redraw();
  });

  $("insert-image").addEventListener("click", () => el.imageInput.click());
  el.imageInput.addEventListener("change", event => {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        snapshot();
        const width = Math.min(220, image.width);
        const height = width * image.height / image.width;
        addAnnotation({ type: "image", x: 80, y: 90, w: width, h: height, image });
        redraw();
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  $("open-pdf").addEventListener("click", () => el.pdfInput.click());
  $("drop-open").addEventListener("click", () => el.pdfInput.click());
  el.pdfInput.addEventListener("change", event => loadPdf(event.target.files[0]));

  ["dragenter", "dragover"].forEach(type => window.addEventListener(type, event => {
    event.preventDefault();
    el.dropzone.classList.add("dragging");
  }));
  ["dragleave", "drop"].forEach(type => window.addEventListener(type, event => {
    event.preventDefault();
    el.dropzone.classList.remove("dragging");
  }));
  window.addEventListener("drop", event => {
    const file = event.dataTransfer.files[0];
    if (file) loadPdf(file);
  });

  $("prev-page").addEventListener("click", () => renderPage(state.page - 1));
  $("next-page").addEventListener("click", () => renderPage(state.page + 1));
  el.pageNumber.addEventListener("change", event => renderPage(Number(event.target.value) || 1));
  $("zoom-in").addEventListener("click", () => {
    state.scale = Math.min(2, state.scale + .15);
    renderPage(state.page);
  });
  $("zoom-out").addEventListener("click", () => {
    state.scale = Math.max(.5, state.scale - .15);
    renderPage(state.page);
  });

  async function getPageText(number) {
    if (!state.pdfDoc) return "";
    const page = await state.pdfDoc.getPage(number);
    const content = await page.getTextContent();
    return content.items.map(item => item.str).join(" ").replace(/\s+/g, " ").trim();
  }

  function switchTab(name) {
    document.querySelectorAll(".tab").forEach(tab => tab.classList.toggle("active", tab.dataset.tab === name));
    ["summary", "translate", "ask"].forEach(tabName =>
      $(`${tabName}-tab`).classList.toggle("hidden", tabName !== name));
  }
  document.querySelectorAll(".tab").forEach(tab =>
    tab.addEventListener("click", () => switchTab(tab.dataset.tab)));

  $("run-summary").addEventListener("click", async () => {
    const language = $("summary-language").value;
    const output = $("summary-output");
    const progress = $("summary-progress");
    const bar = $("summary-bar");
    progress.classList.remove("hidden");
    output.textContent = "";

    const all = [];
    for (let page = 1; page <= state.pdfDoc.numPages; page++) {
      all.push({ page, text: await getPageText(page) });
      bar.style.width = Math.round(page / state.pdfDoc.numPages * 100) + "%";
    }

    const combined = all.map(item => item.text).join(" ");
    const sentences = combined.match(/[^.!?]+[.!?]+/g) || combined.split(/\n+/);
    const stop = new Set(["bir", "bu", "şu", "ile", "ve", "için", "olan", "gibi", "olarak", "the", "and", "for", "with", "from"]);
    const scores = sentences.map(sentence => {
      const words = sentence.toLowerCase().match(/[a-zçğıöşü]+/gi) || [];
      const score = words.filter(word => word.length > 3 && !stop.has(word)).length;
      return { sentence: sentence.trim(), score };
    }).sort((a, b) => b.score - a.score);
    const selected = scores.filter(item => item.sentence).slice(0, 8);

    let report;
    if (language === "en") {
      report = "EXECUTIVE ANALYSIS\n\n" +
        `Document: ${state.fileName}\nPages analyzed: ${state.pdfDoc.numPages}\n\nKey findings:\n` +
        selected.map((item, index) => `${index + 1}. ${item.sentence}`).join("\n");
    } else {
      report = "YÖNETİCİ ANALİZ RAPORU\n\n" +
        `Belge: ${state.fileName}\nİncelenen sayfa: ${state.pdfDoc.numPages}\n\nTemel bulgular:\n` +
        selected.map((item, index) => `${index + 1}. ${item.sentence}`).join("\n");
    }
    output.textContent = report;
    state.summary = report;
    $("copy-summary").disabled = false;
    $("summary-word").disabled = false;
    setTimeout(() => progress.classList.add("hidden"), 500);
  });

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $("copy-summary").addEventListener("click", async () => {
    await navigator.clipboard.writeText(state.summary);
    toast("Rapor panoya kopyalandı.");
  });

  $("summary-word").addEventListener("click", () => {
    const text = state.summary.replace(/\n/g, "<br>");
    downloadBlob(new Blob([`<html><head><meta charset="utf-8"></head><body>${text}</body></html>`],
      { type: "application/msword" }), state.fileName.replace(/\.pdf$/i, "") + "-analiz.doc");
  });

  async function translateText(text, direction) {
    let source = direction === "en-tr" ? "en" : direction === "tr-en" ? "tr" : null;
    if (!source) source = /[çğıöşü]/i.test(text) ? "tr" : "en";
    const target = source === "tr" ? "en" : "tr";
    try {
      const response = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=${source}&tl=${target}&dt=t&q=${encodeURIComponent(text.slice(0, 4000))}`);
      if (response.ok) {
        const data = await response.json();
        return data[0].map(part => part[0]).join("");
      }
    } catch (error) {
      console.warn(error);
    }
    return text;
  }

  $("translate-page").addEventListener("click", async () => {
    const text = await getPageText(state.page);
    if (!text) {
      toast("Bu sayfada çıkarılabilir metin bulunamadı.");
      return;
    }
    const result = await translateText(text, $("translation-direction").value);
    $("translation-output").textContent = result;
    $("copy-translation").disabled = false;
    $("apply-translation").disabled = false;
  });

  $("copy-translation").addEventListener("click", async () => {
    await navigator.clipboard.writeText($("translation-output").textContent);
    toast("Çeviri panoya kopyalandı.");
  });

  $("apply-translation").addEventListener("click", () => {
    snapshot();
    state.textEdits[state.page] ||= {};
    const id = `translation-${Date.now()}`;
    state.textEdits[state.page][id] = {
      id, x: 45, y: 45, w: 500, h: 700,
      text: $("translation-output").textContent,
      original: "", fontSize: 12, fontFamily: "Arial",
      color: "#172033", modified: true
    };
    createTextNode(state.textEdits[state.page][id], id);
    toast("Çeviri aktif sayfaya uygulandı.");
  });

  async function askDocument() {
    const input = $("chat-input");
    const question = input.value.trim();
    if (!question) return;
    input.value = "";
    const chat = $("chat-output");
    const user = document.createElement("div");
    user.className = "user-message";
    user.textContent = question;
    chat.appendChild(user);

    const terms = question.toLowerCase().match(/[a-zçğıöşü0-9]+/gi)?.filter(term => term.length > 2) || [];
    const hits = [];
    for (let number = 1; number <= state.pdfDoc.numPages; number++) {
      const text = await getPageText(number);
      text.split(/(?<=[.!?])\s+/).forEach(sentence => {
        const score = terms.filter(term => sentence.toLowerCase().includes(term)).length;
        if (score) hits.push({ number, sentence, score });
      });
    }
    hits.sort((a, b) => b.score - a.score);
    const answer = document.createElement("div");
    answer.className = "assistant-message";
    if (!hits.length) {
      answer.textContent = "Belgede bu sorguyla eşleşen bir bölüm bulunamadı.";
    } else {
      answer.innerHTML = hits.slice(0, 6).map(hit =>
        `<div><b>Sayfa ${hit.number}</b><br>${hit.sentence.replace(/[&<>]/g, ch =>
          ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch])}</div>`).join("<hr>");
    }
    chat.appendChild(answer);
    chat.scrollTop = chat.scrollHeight;
  }
  $("send-question").addEventListener("click", askDocument);
  $("chat-input").addEventListener("keydown", event => {
    if (event.key === "Enter") askDocument();
  });

  async function savePdf() {
    if (!window.PDFLib) {
      toast("PDF kaydetme motoru yüklenemedi.");
      return;
    }
    try {
      const pdf = await PDFLib.PDFDocument.load(state.pdfBytes.slice(0), { ignoreEncryption: true });
      for (let number = 1; number <= pdf.getPageCount(); number++) {
        const annotations = state.annotations[number] || [];
        const edits = Object.values(state.textEdits[number] || {}).filter(edit => edit.modified);
        if (!annotations.length && !edits.length) continue;
        const page = pdf.getPage(number - 1);
        const { width, height } = page.getSize();

        const overlay = document.createElement("canvas");
        overlay.width = width * 2;
        overlay.height = height * 2;
        const ctx = overlay.getContext("2d");
        ctx.scale(2, 2);
        ctx.translate(0, height);
        ctx.scale(1, -1);

        annotations.forEach(ann => {
          ctx.save();
          const scaleX = width / el.annotationCanvas.width;
          const scaleY = height / el.annotationCanvas.height;
          ctx.scale(scaleX, scaleY);
          drawAnnotation(ctx, ann);
          ctx.restore();
        });
        edits.forEach(edit => {
          ctx.fillStyle = edit.color || "#172033";
          ctx.font = `${edit.fontSize || 12}px ${edit.fontFamily || "Arial"}`;
          ctx.fillText(edit.text, edit.x * width / el.annotationCanvas.width,
            height - edit.y * height / el.annotationCanvas.height);
        });

        const png = await pdf.embedPng(overlay.toDataURL("image/png"));
        page.drawImage(png, { x: 0, y: 0, width, height });
      }
      const bytes = await pdf.save();
      downloadBlob(new Blob([bytes], { type: "application/pdf" }),
        state.fileName.replace(/\.pdf$/i, "") + "-duzenlenmis.pdf");
      toast("Düzenlenmiş PDF indirildi.");
    } catch (error) {
      console.error(error);
      toast("PDF kaydedilirken hata oluştu.");
    }
  }
  $("save-pdf").addEventListener("click", savePdf);

  $("export-word").addEventListener("click", async () => {
    const paragraphs = [];
    for (let number = 1; number <= state.pdfDoc.numPages; number++)
      paragraphs.push(await getPageText(number));
    const html = `<html><head><meta charset="utf-8"></head><body><h2>${state.fileName}</h2><p>${paragraphs.join("</p><p>").replace(/&/g, "&amp;")}</p></body></html>`;
    downloadBlob(new Blob([html], { type: "application/msword" }),
      state.fileName.replace(/\.pdf$/i, "") + ".doc");
  });

  window.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (state.pdfDoc) savePdf();
    }
  });
})();
