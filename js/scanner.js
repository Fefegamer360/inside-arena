import { fetchCardByName, suggestCardNames } from './scryfall.js';

export class CardScanner {
  constructor({ onAddToDeck, onPlayToTable }) {
    this.onAddToDeck = onAddToDeck;
    this.onPlayToTable = onPlayToTable;
    this.stream = null;
    this.worker = null;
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
    try { localStorage.removeItem('inside_arena_gemini_key'); } catch { /* Storage may be unavailable. */ }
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
    if (!this.stream || !window.Tesseract) {
      this.statusEl.textContent = 'Activá la cámara y verificá que haya conexión para cargar el OCR.';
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
    if (!window.Tesseract) {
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
    const scale = Math.min(4, Math.max(2, 1200 / Math.max(source.width, source.height)));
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
    for (let i = 0; i < data.length; i += 4) {
      const value = Math.max(0, Math.min(255, ((data[i] - min) * 255) / range));
      data[i] = data[i + 1] = data[i + 2] = value;
    }
    ctx.putImageData(pixels, 0, 0);

    const threshold = this.createCanvas(enlarged.width, enlarged.height);
    const thresholdCtx = threshold.getContext('2d', { willReadFrequently: true });
    thresholdCtx.drawImage(enlarged, 0, 0);
    const thresholdData = thresholdCtx.getImageData(0, 0, threshold.width, threshold.height);
    for (let i = 0; i < thresholdData.data.length; i += 4) {
      const value = thresholdData.data[i] > 155 ? 255 : 0;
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
      this.worker = await window.Tesseract.createWorker('eng', 1, {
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
    if (!window.Tesseract) {
      this.statusEl.textContent = 'OCR no disponible. Verificá tu conexión e intentá de nuevo.';
      return;
    }
    this.btnScan.disabled = true;
    const readings = [];
    try {
      const worker = await this.getOcrWorker();
      for (let cropIndex = 0; cropIndex < crops.length; cropIndex++) {
        const variants = this.makeOcrVariants(crops[cropIndex]);
        for (let variantIndex = 0; variantIndex < variants.length; variantIndex++) {
          this.statusEl.textContent = `Procesando recorte ${cropIndex + 1}/${crops.length}, versión ${variantIndex + 1}/${variants.length}…`;
          const result = await worker.recognize(variants[variantIndex]);
          const text = result.data?.text || '';
          if (text.trim()) readings.push({ text, confidence: Number(result.data?.confidence) || 0 });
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
      .replace(/[^a-zA-Z0-9\s,'’:&!?-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  getNameCandidates(readings) {
    const candidates = new Map();
    for (const reading of readings) {
      const lines = reading.text.split(/\r?\n/).map((line) => this.cleanOcrText(line)).filter((line) => line.length >= 3);
      const options = [...lines.slice(0, 3), lines.slice(0, 2).join(' ')];
      for (const text of options) {
        const normalized = text.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (normalized.length < 3) continue;
        const existing = candidates.get(normalized);
        if (!existing || existing.confidence < reading.confidence) {
          candidates.set(normalized, { text, confidence: reading.confidence });
        }
      }
    }
    return [...candidates.values()].sort((a, b) => b.confidence - a.confidence).slice(0, 4);
  }

  similarity(left, right) {
    const a = left.toLowerCase().replace(/[^a-z0-9]/g, '');
    const b = right.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!a || !b) return 0;
    const row = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
      let diagonal = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const above = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
        diagonal = above;
      }
    }
    return 1 - row[b.length] / Math.max(a.length, b.length);
  }

  async resolveReadings(readings) {
    const nameCandidates = this.getNameCandidates(readings);
    if (!nameCandidates.length) {
      this.resultEl.innerHTML = '<p class="muted">No pude leer el nombre. Acercá la carta, evitá reflejos y probá otra vez.</p>';
      this.statusEl.textContent = 'No se detectó un título legible.';
      return;
    }

    this.statusEl.textContent = `OCR: “${nameCandidates[0].text}”. Buscando coincidencias…`;
    const matches = new Map();
    for (const candidate of nameCandidates.slice(0, 3)) {
      let suggestions = await suggestCardNames(candidate.text);
      if (!suggestions.length) {
        const fuzzyCard = await fetchCardByName(candidate.text);
        if (fuzzyCard) suggestions = [fuzzyCard.name];
      }
      for (const name of suggestions) {
        const score = this.similarity(candidate.text, name);
        if (!matches.has(name) || matches.get(name).score < score) matches.set(name, { name, score, source: candidate.text });
      }
    }
    const sortedMatches = [...matches.values()].sort((a, b) => b.score - a.score);
    const plausible = sortedMatches.filter((match) => match.score >= (match.name.length < 8 ? 0.48 : 0.38)).slice(0, 6);
    if (!plausible.length) {
      this.resultEl.innerHTML = `<p class="muted">Leí “${this.escapeHtml(nameCandidates[0].text)}”, pero Scryfall no encontró nombres parecidos. Corregí el texto en el buscador manual.</p>`;
      this.statusEl.textContent = 'No encontré una sugerencia clara. Podés corregir el nombre manualmente.';
      return;
    }
    this.statusEl.textContent = `Leí “${nameCandidates[0].text}”. Elegí la coincidencia correcta.`;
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
