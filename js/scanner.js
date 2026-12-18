import { fetchCardByName, suggestCardNames } from './scryfall.js?v=rules-engine-1';

export class CardScanner {
  constructor({ onAddToDeck, onPlayToTable }) {
    this.onAddToDeck = onAddToDeck;
    this.onPlayToTable = onPlayToTable;
    this.stream = null;
    this.worker = null;
    this.aiWorker = null;
    this.aiPending = new Map();
    this.aiRequestCounter = 0;
    this.aiLoadedKey = '';
    this.aiLoading = false;
    this.video = document.getElementById('scanner-video');
    this.canvas = document.getElementById('scanner-canvas');
    this.statusEl = document.getElementById('scanner-status');
    this.resultEl = document.getElementById('scanner-result');
    this.btnStart = document.getElementById('btn-start-camera');
    this.btnScan = document.getElementById('btn-scan-card');
    this.btnStop = document.getElementById('btn-stop-camera');
    this.bindUI();
  }

  bindUI() {
    this.btnStart.addEventListener('click', () => this.startCamera());
    this.btnStop.addEventListener('click', () => this.stopCamera());
    this.btnScan.addEventListener('click', () => this.scanFrame());
    document.getElementById('scanner-file-input')?.addEventListener('change', (event) => {
      const file = event.target.files?.[0];
      if (file) this.scanImageFile(file);
      event.target.value = '';
    });
    document.getElementById('scanner-manual-search')?.addEventListener('submit', (event) => {
      event.preventDefault();
      this.searchNameManually();
    });
    document.getElementById('btn-load-local-model')?.addEventListener('click', () => this.loadLocalModel());
    document.getElementById('btn-unload-local-model')?.addEventListener('click', () => this.unloadLocalModel());
    document.getElementById('scanner-ai-model')?.addEventListener('change', () => this.refreshAiWeights());
    document.querySelector('.scanner-local-ai')?.addEventListener('toggle', (event) => {
      if (event.currentTarget.open) this.refreshAiWeights();
    });
  }

  ensureAiWorker() {
    if (this.aiWorker) return this.aiWorker;
    const worker = new Worker(new URL('./local-ai-worker.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', ({ data }) => {
      const request = this.aiPending.get(data.requestId);
      if (!request) return;
      if (data.type === 'progress') {
        request.onProgress?.(data.progress);
        return;
      }
      this.aiPending.delete(data.requestId);
      if (data.type === 'request-error') request.reject(new Error(data.error));
      else request.resolve(data);
    });
    worker.addEventListener('error', (event) => {
      const location = event.filename ? `${event.filename}${event.lineno ? `:${event.lineno}` : ''}` : '';
      const details = [event.message || event.error?.message, location].filter(Boolean).join(' · ');
      const error = new Error(details || 'Falló el trabajador de IA local.');
      for (const request of this.aiPending.values()) request.reject(error);
      this.aiPending.clear();
      worker.terminate();
      this.aiWorker = null;
      this.aiLoadedKey = '';
    });
    this.aiWorker = worker;
    return worker;
  }

  requestAiWorker(type, payload = {}, transfer = [], onProgress) {
    const worker = this.ensureAiWorker();
    const requestId = `local-ai-${++this.aiRequestCounter}`;
    return new Promise((resolve, reject) => {
      this.aiPending.set(requestId, { resolve, reject, onProgress });
      try {
        worker.postMessage({ type, requestId, ...payload }, transfer);
      } catch (error) {
        this.aiPending.delete(requestId);
        reject(error);
      }
    });
  }

  async refreshAiWeights() {
    const modelSelect = document.getElementById('scanner-ai-model');
    const weightSelect = document.getElementById('scanner-ai-weight');
    const status = document.getElementById('scanner-ai-status');
    if (!modelSelect || !weightSelect) return;
    weightSelect.disabled = true;
    status.textContent = 'Consultando pesos disponibles…';
    try {
      const { dtypes: available } = await this.requestAiWorker('list-dtypes', { modelId: modelSelect.value });
      const preference = ['q4', 'q8', 'fp16', 'fp32', 'int8', 'uint8', 'bnb4', 'q4f16'];
      const weights = preference.filter((weight) => available.includes(weight));
      weightSelect.replaceChildren();
      if (!weights.length) {
        weightSelect.add(new Option('Sin pesos compatibles', ''));
        status.textContent = 'No encontré pesos ONNX compatibles para este modelo.';
        return;
      }
      const labels = {
        q4: 'Q4 · liviano',
        q8: 'Q8 · equilibrado',
        fp16: 'FP16 · más preciso',
        fp32: 'FP32 · más pesado',
        int8: 'INT8',
        uint8: 'UINT8',
        bnb4: 'BNB4',
        q4f16: 'Q4F16',
      };
      for (const weight of weights) {
        const option = new Option(labels[weight] || weight.toUpperCase(), weight);
        weightSelect.add(option);
      }
      weightSelect.value = weights[0];
      weightSelect.disabled = false;
      status.textContent = 'Elegí el peso y tocá Cargar modelo. Se guardará en la caché del navegador.';
    } catch (error) {
      weightSelect.replaceChildren(new Option('No se pudieron consultar los pesos', ''));
      status.textContent = `No pude consultar modelos: ${error.message}`;
    }
  }

  async loadLocalModel() {
    if (this.aiLoading) return;
    const modelId = document.getElementById('scanner-ai-model').value;
    const weightSelect = document.getElementById('scanner-ai-weight');
    const button = document.getElementById('btn-load-local-model');
    const status = document.getElementById('scanner-ai-status');
    if (!weightSelect.value) {
      await this.refreshAiWeights();
      if (!weightSelect.value) return;
    }
    const selectedDtype = document.getElementById('scanner-ai-weight').value;
    const key = `${modelId}:${selectedDtype}`;
    if (this.aiLoadedKey === key) {
      status.textContent = 'Este modelo y peso ya están cargados.';
      return;
    }
    this.aiLoading = true;
    button.disabled = true;
    document.getElementById('btn-unload-local-model').disabled = true;
    status.textContent = 'Preparando IA local… La primera descarga puede tardar.';
    try {
      const ready = await this.requestAiWorker('load-model', { modelId, dtype: selectedDtype }, [], (event) => {
        if (event.status === 'progress' && Number.isFinite(event.progress)) {
          status.textContent = `Descargando ${event.file || 'modelo'}… ${Math.round(event.progress)}%`;
        } else if (event.status) {
          status.textContent = `Cargando ${event.file || 'componentes del modelo'}…`;
        }
      });
      this.aiLoadedKey = key;
      status.textContent = `Listo: ${modelId.split('/').pop()} · ${selectedDtype.toUpperCase()} · ${ready.device}. Activá IA local para escanear.`;
    } catch (error) {
      this.aiLoadedKey = '';
      status.textContent = `No se pudo cargar el modelo: ${error.message}`;
    } finally {
      this.aiLoading = false;
      button.disabled = false;
      document.getElementById('btn-unload-local-model').disabled = false;
    }
  }

  async unloadLocalModel() {
    const status = document.getElementById('scanner-ai-status');
    if (this.aiLoading) return;
    if (!this.aiWorker) {
      status.textContent = 'No hay un modelo local cargado.';
      return;
    }
    try {
      await this.requestAiWorker('unload-model');
      this.aiLoadedKey = '';
      status.textContent = 'Modelo descargado de la memoria. Los pesos siguen en caché para la próxima vez.';
    } catch (error) {
      status.textContent = `No se pudo liberar el modelo: ${error.message}`;
    }
  }

  async startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.statusEl.textContent = 'La cámara en vivo requiere HTTPS en móviles. Usá Foto / Galería para escanear una imagen.';
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      this.btnStart.disabled = true;
      this.btnScan.disabled = false;
      this.btnStop.disabled = false;
      this.statusEl.textContent = 'Cámara activa. Centrá el título dentro del marco y escaneá.';
    } catch (error) {
      this.statusEl.textContent = `No se pudo acceder a la cámara: ${error.message}`;
    }
  }

  stopCamera() {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.btnStart.disabled = false;
    this.btnScan.disabled = true;
    this.btnStop.disabled = true;
    this.statusEl.textContent = 'Cámara apagada.';
  }

  async scanFrame() {
    const useLocalAi = document.getElementById('scanner-ai-enabled')?.checked;
    if (!this.stream || (!window.Tesseract && !useLocalAi)) {
      this.statusEl.textContent = 'Activá la cámara y cargá Tesseract o el modelo local para escanear.';
      return;
    }
    const width = this.video.videoWidth;
    const height = this.video.videoHeight;
    if (!width || !height) {
      this.statusEl.textContent = 'La cámara todavía está enfocando. Esperá un instante y volvé a escanear.';
      return;
    }
    const crops = [0.08, 0.14].map((top) => {
      const cropWidth = Math.round(width * 0.9);
      const cropHeight = Math.round(height * 0.2);
      const crop = this.createCanvas(cropWidth, cropHeight);
      crop.getContext('2d').drawImage(
        this.video,
        Math.round(width * 0.05), Math.round(height * top), cropWidth, cropHeight,
        0, 0, crop.width, crop.height,
      );
      return crop;
    });
    await this.processCrops(crops);
  }

  async scanImageFile(file) {
    const useLocalAi = document.getElementById('scanner-ai-enabled')?.checked;
    if (!window.Tesseract && !useLocalAi) {
      this.statusEl.textContent = 'OCR no disponible. Verificá tu conexión e intentá de nuevo.';
      return;
    }
    this.statusEl.textContent = 'Preparando foto…';
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = async () => {
      try {
        const w = image.naturalWidth;
        const h = image.naturalHeight;
        const crops = [];
        if (h >= w) {
          // The name line sits just below the top edge on a portrait Magic card.
          crops.push(this.cropImage(image, w * 0.07, h * 0.055, w * 0.86, h * 0.18));
          crops.push(this.cropImage(image, w * 0.04, h * 0.09, w * 0.92, h * 0.20));
        } else {
          // A sideways card puts its title strip along either vertical edge.
          crops.push(this.rotateCanvas(this.cropImage(image, w * 0.055, h * 0.07, w * 0.19, h * 0.86), 90));
          crops.push(this.rotateCanvas(this.cropImage(image, w * 0.755, h * 0.07, w * 0.19, h * 0.86), -90));
          // Also try a shallow top strip in case the photo itself is landscape.
          crops.push(this.cropImage(image, w * 0.08, h * 0.04, w * 0.84, h * 0.22));
        }
        await this.processCrops(crops);
      } catch (error) {
        this.statusEl.textContent = `No se pudo procesar la foto: ${error.message}`;
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      this.statusEl.textContent = 'No se pudo abrir esa imagen.';
    };
    image.src = objectUrl;
  }

  createCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    return canvas;
  }

  cropImage(image, x, y, width, height) {
    const crop = this.createCanvas(width, height);
    crop.getContext('2d', { willReadFrequently: true }).drawImage(
      image, x, y, width, height, 0, 0, crop.width, crop.height,
    );
    return crop;
  }

  rotateCanvas(source, degrees) {
    const rotated = this.createCanvas(source.height, source.width);
    const ctx = rotated.getContext('2d');
    ctx.translate(rotated.width / 2, rotated.height / 2);
    ctx.rotate((degrees * Math.PI) / 180);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);
    return rotated;
  }

  makeOcrVariants(source) {
    const scale = Math.min(3, Math.max(1, 1800 / Math.max(source.width, source.height)));
    const enlarged = this.createCanvas(source.width * scale, source.height * scale);
    const ctx = enlarged.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, enlarged.width, enlarged.height);

    const original = this.createCanvas(enlarged.width, enlarged.height);
    original.getContext('2d').drawImage(enlarged, 0, 0);
    const pixels = ctx.getImageData(0, 0, enlarged.width, enlarged.height);
    const data = pixels.data;
    let min = 255;
    let max = 0;
    for (let i = 0; i < data.length; i += 4) {
      const luma = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      data[i] = data[i + 1] = data[i + 2] = luma;
      min = Math.min(min, luma);
      max = Math.max(max, luma);
    }
    const range = Math.max(1, max - min);
    const histogram = new Uint32Array(256);
    for (let i = 0; i < data.length; i += 4) {
      const value = Math.max(0, Math.min(255, ((data[i] - min) * 255) / range));
      data[i] = data[i + 1] = data[i + 2] = value;
      histogram[Math.round(value)] += 1;
    }
    ctx.putImageData(pixels, 0, 0);

    const totalPixels = enlarged.width * enlarged.height;
    let weightedTotal = 0;
    for (let i = 0; i < histogram.length; i++) weightedTotal += i * histogram[i];
    let backgroundWeight = 0;
    let backgroundSum = 0;
    let thresholdValue = 155;
    let bestVariance = 0;
    for (let i = 0; i < histogram.length; i++) {
      backgroundWeight += histogram[i];
      if (!backgroundWeight) continue;
      const foregroundWeight = totalPixels - backgroundWeight;
      if (!foregroundWeight) break;
      backgroundSum += i * histogram[i];
      const meanBackground = backgroundSum / backgroundWeight;
      const meanForeground = (weightedTotal - backgroundSum) / foregroundWeight;
      const variance = backgroundWeight * foregroundWeight * (meanBackground - meanForeground) ** 2;
      if (variance > bestVariance) {
        bestVariance = variance;
        thresholdValue = i;
      }
    }

    const threshold = this.createCanvas(enlarged.width, enlarged.height);
    const thresholdCtx = threshold.getContext('2d', { willReadFrequently: true });
    thresholdCtx.drawImage(enlarged, 0, 0);
    const thresholdData = thresholdCtx.getImageData(0, 0, threshold.width, threshold.height);
    for (let i = 0; i < thresholdData.data.length; i += 4) {
      const value = thresholdData.data[i] > thresholdValue ? 255 : 0;
      thresholdData.data[i] = thresholdData.data[i + 1] = thresholdData.data[i + 2] = value;
    }
    thresholdCtx.putImageData(thresholdData, 0, 0);
    const inverted = this.createCanvas(enlarged.width, enlarged.height);
    const invertedCtx = inverted.getContext('2d', { willReadFrequently: true });
    invertedCtx.drawImage(threshold, 0, 0);
    const invertedData = invertedCtx.getImageData(0, 0, inverted.width, inverted.height);
    for (let i = 0; i < invertedData.data.length; i += 4) {
      const value = 255 - invertedData.data[i];
      invertedData.data[i] = invertedData.data[i + 1] = invertedData.data[i + 2] = value;
    }
    invertedCtx.putImageData(invertedData, 0, 0);
    return [original, enlarged, threshold, inverted];
  }

  async getOcrWorker() {
    if (!this.worker) {
      this.worker = await window.Tesseract.createWorker('eng+spa', 1, {
        logger: (message) => {
          if (message.status === 'recognizing text' && Number.isFinite(message.progress)) {
            this.statusEl.textContent = `Leyendo título… ${Math.round(message.progress * 100)}%`;
          }
        },
      });
      await this.worker.setParameters({
        tessedit_pageseg_mode: '7',
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });
    }
    return this.worker;
  }

  async processCrops(crops) {
    const useLocalAi = document.getElementById('scanner-ai-enabled')?.checked;
    const selectedKey = `${document.getElementById('scanner-ai-model')?.value}:${document.getElementById('scanner-ai-weight')?.value}`;
    if (useLocalAi && (!this.aiWorker || this.aiLoadedKey !== selectedKey)) {
      this.statusEl.textContent = 'La IA local está activada; cargá el modelo y sus pesos antes de escanear.';
      document.querySelector('.scanner-local-ai').open = true;
      return;
    }
    if (!window.Tesseract && !useLocalAi) {
      this.statusEl.textContent = 'OCR no disponible. Verificá tu conexión e intentá de nuevo.';
      return;
    }
    this.btnScan.disabled = true;
    const readings = [];
    try {
      const worker = window.Tesseract ? await this.getOcrWorker() : null;
      for (let cropIndex = 0; cropIndex < crops.length; cropIndex++) {
        const variants = this.makeOcrVariants(crops[cropIndex]);
        if (worker) {
          for (let variantIndex = 0; variantIndex < variants.length; variantIndex++) {
            this.statusEl.textContent = `OCR clásico · recorte ${cropIndex + 1}/${crops.length}, versión ${variantIndex + 1}/${variants.length}…`;
            const result = await worker.recognize(variants[variantIndex]);
            const text = result.data?.text || '';
            if (text.trim()) readings.push({ text, confidence: Number(result.data?.confidence) || 0, source: 'Tesseract' });
          }
        }
        if (useLocalAi && this.aiWorker) {
          try {
            document.getElementById('scanner-ai-status').textContent = `IA local leyendo recorte ${cropIndex + 1}/${crops.length}…`;
            const image = await createImageBitmap(crops[cropIndex]);
            const output = await this.requestAiWorker('recognize', { image }, [image]);
            const text = output.text || '';
            if (text.trim()) readings.push({ text, confidence: 85, source: 'TrOCR' });
          } catch (error) {
            document.getElementById('scanner-ai-status').textContent = `Falló la inferencia local: ${error.message}`;
          }
        }
      }
      await this.resolveReadings(readings);
    } catch (error) {
      this.statusEl.textContent = `Error en OCR: ${error.message}`;
    } finally {
      this.btnScan.disabled = !this.stream;
    }
  }

  cleanOcrText(text) {
    return text
      .replace(/[|_~`^*<>]/g, ' ')
      .replace(/[^a-zA-ZÀ-ÖØ-öø-ÿ0-9\s,'’:&!?-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  getNameCandidates(readings) {
    const candidates = new Map();
    for (const reading of readings) {
      const lines = reading.text.split(/\r?\n/).map((line) => this.cleanOcrText(line)).filter((line) => line.length >= 3);
      const compact = lines.map((line) => line.replace(/\s+/g, ' '));
      const options = [...compact.slice(0, 2), compact.slice(0, 2).join(' ')];
      for (const text of options) {
        const normalized = text.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (normalized.length < 3) continue;
        const existing = candidates.get(normalized);
        if (!existing || existing.confidence < reading.confidence) {
          candidates.set(normalized, { text, confidence: reading.confidence, source: reading.source || 'OCR' });
        }
      }
    }
    const sorted = [...candidates.values()]
      .filter((candidate) => candidate.text.split(/\s+/).length <= 6)
      .sort((a, b) => b.confidence - a.confidence);
    const diverse = [];
    const sources = new Set();
    for (const candidate of sorted) {
      if (sources.has(candidate.source)) continue;
      diverse.push(candidate);
      sources.add(candidate.source);
    }
    for (const candidate of sorted) {
      if (!diverse.includes(candidate)) diverse.push(candidate);
      if (diverse.length >= 6) break;
    }
    return diverse.slice(0, 6);
  }

  similarity(left, right) {
    const normalize = (value) => value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const normalizedLeft = normalize(left);
    const normalizedRight = normalize(right);
    const a = normalizedLeft.replace(/\s/g, '');
    const b = normalizedRight.replace(/\s/g, '');
    if (!a || !b) return 0;
    let previousPrevious = null;
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
      const current = [i];
      for (let j = 1; j <= b.length; j++) {
        const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
        let distance = Math.min(previous[j] + 1, current[j - 1] + 1, substitution);
        if (
          previousPrevious &&
          i > 1 &&
          j > 1 &&
          a[i - 1] === b[j - 2] &&
          a[i - 2] === b[j - 1]
        ) {
          distance = Math.min(distance, previousPrevious[j - 2] + 1);
        }
        current.push(distance);
      }
      previousPrevious = previous;
      previous = current;
    }
    const editScore = 1 - previous[b.length] / Math.max(a.length, b.length);
    const leftWords = new Set(normalizedLeft.split(' '));
    const rightWords = new Set(normalizedRight.split(' '));
    const sharedWords = [...leftWords].filter((word) => rightWords.has(word)).length;
    const tokenScore = (2 * sharedWords) / (leftWords.size + rightWords.size);
    return Math.max(editScore, tokenScore * 0.9);
  }

  async resolveReadings(readings) {
    const nameCandidates = this.getNameCandidates(readings);
    if (!nameCandidates.length) {
      this.resultEl.innerHTML = '<p class="muted">No pude leer el nombre. Acercá la carta, evitá reflejos y probá otra vez.</p>';
      this.statusEl.textContent = 'No se detectó un título legible.';
      return;
    }

    this.statusEl.textContent = `Texto leído: “${nameCandidates[0].text}”. Buscando nombres parecidos…`;
    const matches = new Map();
    let fuzzyLookupWarning = '';
    for (const candidate of nameCandidates.slice(0, 5)) {
      let suggestions = new Set();
      try {
        suggestions = new Set(await suggestCardNames(candidate.text));
      } catch (error) {
        this.statusEl.textContent = `No se pudo consultar Scryfall: ${error.message}. Probá el buscador manual.`;
        return;
      }
      try {
        const fuzzyCard = await fetchCardByName(candidate.text);
        if (fuzzyCard) suggestions.add(fuzzyCard.name);
      } catch (error) {
        fuzzyLookupWarning = error.message || String(error);
      }
      for (const name of suggestions) {
        const score = this.similarity(candidate.text, name);
        const existing = matches.get(name);
        if (!existing) {
          matches.set(name, { name, score, source: candidate.text, evidence: new Set([candidate.text]) });
        } else {
          existing.evidence.add(candidate.text);
          if (existing.score < score) {
            existing.score = score;
            existing.source = candidate.text;
          }
        }
      }
    }
    const sortedMatches = [...matches.values()]
      .map((match) => ({ ...match, score: Math.min(1, match.score + Math.min(match.evidence.size - 1, 2) * 0.025) }))
      .sort((a, b) => b.score - a.score);
    const plausible = sortedMatches.filter((match) => match.score >= (match.name.length < 8 ? 0.48 : 0.42)).slice(0, 6);
    const warning = fuzzyLookupWarning ? ` La búsqueda flexible de respaldo falló: ${fuzzyLookupWarning}.` : '';
    if (!plausible.length) {
      this.resultEl.innerHTML = `<p class="muted">Leí “${this.escapeHtml(nameCandidates[0].text)}”, pero Scryfall no encontró nombres parecidos. Corregí el texto en el buscador manual.</p>`;
      this.statusEl.textContent = `No encontré una sugerencia clara. Podés corregir el nombre manualmente.${warning}`;
      return;
    }
    plausible.sort((a, b) => b.score - a.score);
    this.statusEl.textContent = `Texto: “${nameCandidates[0].text}”${nameCandidates[0].source === 'TrOCR' ? ' · TrOCR' : ''}. Hay ${plausible.length} coincidencias; confirmá la correcta.${warning}`;
    this.renderCandidateChoices(plausible);
  }

  async searchNameManually() {
    const input = document.getElementById('scanner-name-input');
    const query = input?.value.trim();
    if (!query) return;
    this.statusEl.textContent = `Buscando “${query}” en Scryfall…`;
    try {
      let names = await suggestCardNames(query);
      if (!names.length) {
        const fuzzyCard = await fetchCardByName(query);
        if (fuzzyCard) names = [fuzzyCard.name];
      }
      if (!names.length) {
        this.resultEl.innerHTML = '<p class="muted">No encontré cartas con ese nombre. Revisá la escritura e intentá otra vez.</p>';
        this.statusEl.textContent = 'Sin resultados en Scryfall.';
        return;
      }
      this.renderCandidateChoices(names.slice(0, 6).map((name) => ({ name, score: this.similarity(query, name) })));
      this.statusEl.textContent = 'Elegí la carta correcta entre los resultados.';
    } catch (error) {
      this.statusEl.textContent = `No se pudo buscar en Scryfall: ${error.message}`;
    }
  }

  renderCandidateChoices(matches) {
    this.resultEl.replaceChildren();
    const list = document.createElement('div');
    list.className = 'scanner-candidates';
    matches.forEach((match) => {
      const row = document.createElement('div');
      row.className = 'scanner-candidate';
      const name = document.createElement('strong');
      name.textContent = match.name;
      const score = document.createElement('span');
      score.className = 'muted';
      score.textContent = `${Math.round(match.score * 100)}% parecido`;
      const button = document.createElement('button');
      button.className = 'btn-sm primary';
      button.type = 'button';
      button.textContent = 'Elegir';
      button.addEventListener('click', async () => {
        button.disabled = true;
        this.statusEl.textContent = `Cargando ${match.name}…`;
        try {
          const card = await fetchCardByName(match.name, { exact: true });
          if (!card) throw new Error('No se pudo cargar la carta desde Scryfall.');
          this.statusEl.textContent = `Carta seleccionada: ${card.name}.`;
          this.renderScannedCard(card);
        } catch (error) {
          button.disabled = false;
          this.statusEl.textContent = error.message;
        }
      });
      row.append(name, score, button);
      list.appendChild(row);
    });
    this.resultEl.appendChild(list);
  }

  escapeHtml(value) {
    return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }

  renderScannedCard(card) {
    this.resultEl.innerHTML = `
      <div class="scanner-card-result">
        <img src="${card.image}" alt="${this.escapeHtml(card.name)}" />
        <div class="scanner-card-details">
          <h4>${this.escapeHtml(card.name)}</h4>
          <p class="muted">${this.escapeHtml(card.type_line)}</p>
          <p style="font-size:0.82rem; white-space:pre-line;">${this.escapeHtml(card.oracle_text || '')}</p>
          <button id="scan-add-deck" class="btn primary">+ Agregar al Mazo</button>
          <button id="scan-play-table" class="btn">🃏 Poner en Mesa</button>
        </div>
      </div>
    `;
    this.resultEl.querySelector('#scan-add-deck').addEventListener('click', () => this.onAddToDeck?.(card));
    this.resultEl.querySelector('#scan-play-table').addEventListener('click', () => this.onPlayToTable?.(card));
  }
}
