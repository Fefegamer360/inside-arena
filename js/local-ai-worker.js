const transformersUrl = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
let transformers = null;

let activePipeline = null;
let activeKey = '';

async function getTransformers() {
  if (!transformers) {
    try {
      transformers = await import(transformersUrl);
    } catch (error) {
      throw new Error(`No se pudo cargar Transformers.js desde jsDelivr. Verificá tu conexión a internet e intentá de nuevo. (${error.message || error})`);
    }
  }
  transformers.env.allowRemoteModels = true;
  transformers.env.allowLocalModels = false;
  return transformers;
}

function respond(requestId, type, fields = {}) {
  self.postMessage({ requestId, type, ...fields });
}

self.addEventListener('message', async ({ data }) => {
  const { requestId, type } = data;
  try {
    if (type === 'list-dtypes') {
      const { ModelRegistry } = await getTransformers();
      const dtypes = await ModelRegistry.get_available_dtypes(data.modelId);
      respond(requestId, 'dtypes', { dtypes });
      return;
    }

    if (type === 'load-model') {
      const { pipeline } = await getTransformers();
      const key = `${data.modelId}:${data.dtype}`;
      if (activePipeline && activeKey === key) {
        respond(requestId, 'model-ready', { modelId: data.modelId, dtype: data.dtype, device: 'cached' });
        return;
      }
      if (activePipeline?.dispose) await activePipeline.dispose();
      activePipeline = null;
      activeKey = '';
      const progress_callback = (progress) => respond(requestId, 'progress', { progress });
      const options = {
        dtype: data.dtype,
        progress_callback,
      };
      let device = 'wasm';
      if (self.navigator?.gpu) {
        try {
          device = 'webgpu';
          activePipeline = await pipeline('image-to-text', data.modelId, {
            ...options,
            device,
          });
        } catch {
          device = 'wasm';
          activePipeline = await pipeline('image-to-text', data.modelId, {
            ...options,
            device,
          });
        }
      } else {
        activePipeline = await pipeline('image-to-text', data.modelId, {
          ...options,
          device,
        });
      }
      activeKey = key;
      respond(requestId, 'model-ready', { modelId: data.modelId, dtype: data.dtype, device });
      return;
    }

    if (type === 'unload-model') {
      if (activePipeline?.dispose) await activePipeline.dispose();
      activePipeline = null;
      activeKey = '';
      respond(requestId, 'model-unloaded');
      return;
    }

    if (type === 'recognize') {
      if (!activePipeline) throw new Error('Cargá un modelo local antes de escanear.');
      let image = data.image;
      try {
        if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
          const canvas = new OffscreenCanvas(image.width, image.height);
          canvas.getContext('2d').drawImage(image, 0, 0);
          image = canvas;
        }
        const output = await activePipeline(image, { max_new_tokens: 28, num_beams: 2 });
        respond(requestId, 'recognized', { text: output?.[0]?.generated_text || '' });
      } finally {
        data.image?.close?.();
      }
    }
  } catch (error) {
    respond(requestId, 'request-error', { error: error.message || String(error) });
  }
});
