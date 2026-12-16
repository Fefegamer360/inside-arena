import { env, ModelRegistry, pipeline } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';

env.allowRemoteModels = true;
env.allowLocalModels = false;

let activePipeline = null;
let activeKey = '';

function respond(requestId, type, fields = {}) {
  self.postMessage({ requestId, type, ...fields });
}

self.addEventListener('message', async ({ data }) => {
  const { requestId, type } = data;
  try {
    if (type === 'list-dtypes') {
      const dtypes = await ModelRegistry.get_available_dtypes(data.modelId);
      respond(requestId, 'dtypes', { dtypes });
      return;
    }

    if (type === 'load-model') {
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
      if (image instanceof ImageBitmap) {
        const bitmap = image;
        const canvas = new OffscreenCanvas(image.width, image.height);
        canvas.getContext('2d').drawImage(image, 0, 0);
        bitmap.close();
        image = canvas;
      }
      const output = await activePipeline(image, { max_new_tokens: 28, num_beams: 2 });
      respond(requestId, 'recognized', { text: output?.[0]?.generated_text || '' });
      image?.close?.();
    }
  } catch (error) {
    respond(requestId, 'request-error', { error: error.message || String(error) });
  }
});
