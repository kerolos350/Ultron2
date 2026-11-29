// Image and text attachments. Native uses the Capacitor Camera prompt; the
// browser falls back to a file input with capture support.
import { dataUrlBytes, isNative, uid } from './util.js';

const MAX_IMAGE_EDGE = 1568;
const MAX_TEXT_BYTES = 512 * 1024;

function imageSize(dataUrl) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve({ width: 0, height: 0 });
    image.src = dataUrl;
  });
}

export function downscaleDataUrl(dataUrl, maxEdge = MAX_IMAGE_EDGE, quality = 0.82) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      if (scale === 1 && dataUrl.length < 900000) {
        resolve({ dataUrl, width, height });
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) {
        resolve({ dataUrl, width, height });
        return;
      }
      context.drawImage(image, 0, 0, width, height);
      try {
        resolve({ dataUrl: canvas.toDataURL('image/jpeg', quality), width, height });
      } catch {
        resolve({ dataUrl, width, height });
      }
    };
    image.onerror = () => resolve({ dataUrl, width: 0, height: 0 });
    image.src = dataUrl;
  });
}

async function pickWithFileInput({ accept = 'image/*', capture = null } = {}) {
  return new Promise((resolve) => {
    const input = document.getElementById('file-input');
    if (!input) return resolve(null);
    input.value = '';
    input.accept = accept;
    if (capture) input.setAttribute('capture', capture);
    else input.removeAttribute('capture');
    const cleanup = () => {
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
    };
    const onChange = () => {
      const file = input.files && input.files[0];
      cleanup();
      resolve(file || null);
    };
    const onCancel = () => {
      cleanup();
      resolve(null);
    };
    input.addEventListener('change', onChange);
    input.addEventListener('cancel', onCancel, { once: true });
    input.click();
  });
}

export async function pickImage() {
  let dataUrl = null;
  let name = `image-${Date.now()}.jpg`;
  if (isNative()) {
    try {
      const { Camera, CameraResultType, CameraSource } = await import('@capacitor/camera');
      const photo = await Camera.getPhoto({
        quality: 82,
        width: MAX_IMAGE_EDGE,
        correctOrientation: true,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Prompt,
        promptLabelHeader: 'Attach an image',
        promptLabelPhoto: 'Choose from library',
        promptLabelPicture: 'Take a photo',
        promptLabelCancel: 'Cancel',
      });
      dataUrl = photo.dataUrl || null;
      name = photo.path ? photo.path.split('/').pop() : name;
    } catch {
      dataUrl = null;
    }
  }
  if (!dataUrl) {
    const file = await pickWithFileInput({ accept: 'image/*', capture: 'environment' });
    if (!file) return null;
    dataUrl = await readFileAsDataUrl(file);
    name = file.name || name;
  }
  if (!dataUrl) return null;
  const shrunk = await downscaleDataUrl(dataUrl);
  const size = await imageSize(shrunk.dataUrl);
  return {
    id: uid('img'),
    kind: 'image',
    name,
    mime: 'image/jpeg',
    dataUrl: shrunk.dataUrl,
    width: size.width || shrunk.width,
    height: size.height || shrunk.height,
    bytes: dataUrlBytes(shrunk.dataUrl),
  };
}

export async function pickTextFile() {
  const file = await pickWithFileInput({ accept: '.txt,.md,.json,.js,.ts,.tsx,.jsx,.py,.rb,.go,.rs,.java,.c,.cpp,.h,.css,.html,.yml,.yaml,.toml,.sh,.sql,.log,text/*' });
  if (!file) return null;
  if (file.size > MAX_TEXT_BYTES) throw new Error(`${file.name} is larger than 512 KB.`);
  const text = await readFileAsText(file);
  return {
    id: uid('file'),
    kind: 'text',
    name: file.name,
    mime: file.type || 'text/plain',
    text,
    bytes: file.size,
  };
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}
