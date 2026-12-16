import { fetchCardByName, searchScryfall } from './scryfall.js';

export class CardScanner {
  constructor({ onAddToDeck, onPlayToTable }) {
    this.onAddToDeck = onAddToDeck;
    this.onPlayToTable = onPlayToTable;
    this.stream = null;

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

    const fileInput = document.getElementById('scanner-file-input');
    if (fileInput) {
      fileInput.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (file) this.scanImageFile(file);
        fileInput.value = '';
      });
    }

    const keyInput = document.getElementById('gemini-api-key');
    if (keyInput) {
      keyInput.value = localStorage.getItem('inside_arena_gemini_key') || '';
      keyInput.addEventListener('input', () => {
        localStorage.setItem('inside_arena_gemini_key', keyInput.value.trim());
      });
    }
  }

  async startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.statusEl.textContent =
        'La cámara en vivo requiere HTTPS en móviles (en HTTP está bloqueada por el navegador). Usá el botón "📸 Foto / Galería" para sacar una foto directa.';
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      this.video.srcObject = this.stream;
      this.btnStart.disabled = true;
      this.btnScan.disabled = false;
      this.btnStop.disabled = false;
      this.statusEl.textContent = 'Cámara activa. Apuntá al nombre de la carta y presioná Escanear.';
    } catch (err) {
      this.statusEl.textContent = `No se pudo acceder a la cámara: ${err.message}`;
    }
  }

  stopCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.btnStart.disabled = false;
    this.btnScan.disabled = true;
    this.btnStop.disabled = true;
    this.statusEl.textContent = 'Cámara apagada.';
  }

  async scanFrame() {
    if (!this.stream || !window.Tesseract) {
      this.statusEl.textContent = 'Asegurate de tener la cámara activa y conexión para OCR.';
      return;
    }

    this.statusEl.textContent = 'Procesando imagen con OCR...';
    this.btnScan.disabled = true;

    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;

    // Crop the guide box area (top 15%-33%, left 15%-85%)
    const sx = Math.floor(vw * 0.15);
    const sy = Math.floor(vh * 0.15);
    const sw = Math.floor(vw * 0.70);
    const sh = Math.floor(vh * 0.18);

    this.canvas.width = sw;
    this.canvas.height = sh;
    const ctx = this.canvas.getContext('2d');
    ctx.drawImage(this.video, sx, sy, sw, sh, 0, 0, sw, sh);

    await this.runOcrOnCanvas();
  }

  async scanImageFile(file) {
    if (!window.Tesseract) {
      this.statusEl.textContent = 'OCR no disponible (verificá tu conexión).';
      return;
    }
    this.statusEl.textContent = 'Cargando imagen y procesando OCR...';
    const img = new Image();
    img.onload = async () => {
      // Crop top 35% of the photo where the card name usually sits
      const sx = Math.floor(img.width * 0.1);
      const sy = Math.floor(img.height * 0.05);
      const sw = Math.floor(img.width * 0.8);
      const sh = Math.floor(img.height * 0.3);
      this.canvas.width = sw;
      this.canvas.height = sh;
      this.canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      URL.revokeObjectURL(img.src);
      await this.runOcrOnCanvas();
    };
    img.src = URL.createObjectURL(file);
  }

  preprocessCanvasForOcr() {
    const ctx = this.canvas.getContext('2d');
    const imgData = ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
    const d = imgData.data;

    // Grayscale + high-contrast threshold (Mythic Tools / Delver Lens style)
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const val = lum > 128 ? 255 : 0;
      d[i] = val;
      d[i + 1] = val;
      d[i + 2] = val;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  async runOcrOnCanvas() {
    try {
      const apiKey = localStorage.getItem('inside_arena_gemini_key');
      let rawText = '';

      if (apiKey) {
        this.statusEl.textContent = 'Analizando carta con IA (Gemini Vision)...';
        const base64 = this.canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    { text: 'Return ONLY the exact English Magic: The Gathering card name shown in this image. No quotes, no extra text.' },
                    { inlineData: { mimeType: 'image/jpeg', data: base64 } },
                  ],
                },
              ],
            }),
          }
        );
        const json = await res.json();
        rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
      } else {
        this.preprocessCanvasForOcr();
        const { data } = await window.Tesseract.recognize(this.canvas, 'eng', {
          tessedit_pageseg_mode: '6',
        });
        rawText = (data.text || '')
          .replace(/[^a-zA-Z0-9\s,'-]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      }

      this.statusEl.textContent = `Texto detectado: "${rawText || '(vacío)'}". Buscando en Scryfall...`;

      if (!rawText) {
        this.resultEl.innerHTML = '<p class="muted">No se pudo leer texto claro. Intentá con mejor luz.</p>';
        this.btnScan.disabled = false;
        return;
      }

      let card = await fetchCardByName(rawText);
      if (!card) {
        // Fallback: search Scryfall using longest words
        const words = rawText.split(' ').filter((w) => w.length >= 3).slice(0, 3).join(' ');
        if (words) {
          const results = await searchScryfall(words);
          if (results.length) card = results[0];
        }
      }

      if (!card) {
        this.resultEl.innerHTML = `<p class="muted">No se encontró "${rawText}" en Scryfall.</p>`;
      } else {
        this.renderScannedCard(card);
      }
    } catch (err) {
      this.statusEl.textContent = `Error en escaneo: ${err.message}`;
    } finally {
      this.btnScan.disabled = false;
    }
  }

  renderScannedCard(card) {
    this.resultEl.innerHTML = `
      <div style="display:flex; gap:1rem; align-items:flex-start;">
        <img src="${card.image}" alt="${card.name}" style="width:180px; border-radius:8px;" />
        <div style="display:flex; flex-direction:column; gap:0.5rem;">
          <h4>${card.name}</h4>
          <p class="muted">${card.type_line}</p>
          <p style="font-size:0.82rem;">${card.oracle_text}</p>
          <button id="scan-add-deck" class="btn primary">+ Agregar al Mazo</button>
          <button id="scan-play-table" class="btn">🃏 Poner en Mesa</button>
        </div>
      </div>
    `;
    this.resultEl.querySelector('#scan-add-deck').addEventListener('click', () => this.onAddToDeck?.(card));
    this.resultEl.querySelector('#scan-play-table').addEventListener('click', () => this.onPlayToTable?.(card));
  }
}
