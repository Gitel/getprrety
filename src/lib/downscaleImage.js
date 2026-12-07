export const GEMINI_MAX_EDGE = 1600;     // px, longest side
export const GEMINI_JPEG_QUALITY = 0.85;

// Ten copies at 600 KiB each fit below 8 MiB once encoded as base64 and sent with quiz answers.
const QUIZ_PHOTO_MAX_BASE64_CHARS = (600 * 1024 / 3) * 4;
const JPEG_PREFIX = 'data:image/jpeg;base64,';

// Pure size math: the largest size that fits within maxEdge on its longest side, keeping
// the aspect ratio. Never upscales.
export function fitWithin(width, height, maxEdge) {
  const longest = Math.max(width, height);
  if (!longest || longest <= maxEdge) return { width, height };
  const scale = maxEdge / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

function decodePhoto(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode photo'));
    image.src = dataUrl;
  });
}

function drawPhoto(canvas, image, maxEdge) {
  const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, maxEdge);
  canvas.width = Math.max(width, 1);
  canvas.height = Math.max(height, 1);
  const ctx = canvas.getContext('2d');
  // White first: JPEG has no transparency, so a transparent PNG would turn black.
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
}

// Existing callers without a prepared copy retain the original on conversion failure.
export async function downscaleDataUrl(dataUrl, { maxEdge = GEMINI_MAX_EDGE, quality = GEMINI_JPEG_QUALITY } = {}) {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return dataUrl;
  try {
    const image = await decodePhoto(dataUrl);
    const canvas = document.createElement('canvas');
    drawPhoto(canvas, image, maxEdge);
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return dataUrl;
  }
}

export async function prepareQuizPhoto(file) {
  // Decode the File directly so the original is only base64-encoded after compression succeeds.
  const source = URL.createObjectURL(file);
  let jpeg;
  try {
    jpeg = await compressQuizJpeg(source);
  } finally {
    URL.revokeObjectURL(source);
  }
  const original = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read photo'));
    reader.readAsDataURL(file);
  });
  return { original, jpeg };
}

async function compressQuizJpeg(source) {
  const image = await decodePhoto(source);
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('Could not decode photo');

  const canvas = document.createElement('canvas');
  try {
    // Try the full analysis resolution first. Reduce quality and then dimensions if needed.
    drawPhoto(canvas, image, GEMINI_MAX_EDGE);
    for (const quality of [GEMINI_JPEG_QUALITY, 0.72, 0.6]) {
      const jpeg = canvas.toDataURL('image/jpeg', quality);
      if (fitsQuizPhoto(jpeg)) return jpeg;
    }
    drawPhoto(canvas, image, 1024);
    const jpeg = canvas.toDataURL('image/jpeg', 0.7);
    if (fitsQuizPhoto(jpeg)) return jpeg;
    throw new Error('Could not compress photo for analysis');
  } finally {
    // Release the canvas backing buffer before the user opens the camera again.
    canvas.width = canvas.height = 1;
  }
}

function fitsQuizPhoto(jpeg) {
  return jpeg.startsWith(JPEG_PREFIX)
    && jpeg.length > JPEG_PREFIX.length
    && jpeg.length - JPEG_PREFIX.length <= QUIZ_PHOTO_MAX_BASE64_CHARS;
}
