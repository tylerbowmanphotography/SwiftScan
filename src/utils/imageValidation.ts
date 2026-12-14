/**
 * Client-side validation and optimization utilities for product scanner payloads.
 */

export interface OptimizedImagePayload {
  base64Data: string;
  mimeType: string;
  width: number;
  height: number;
  /** Larger JPEG kept for one server retry when the 768px pass cannot be read. */
  hiResBase64?: string;
}

export const PHOTO_FIRST_EDGE = 768;
export const PHOTO_RETRY_EDGE = 1280;

/**
 * Validates, sanitizes, and optimizes an image data URL before sending to the backend.
 * The first pass is about 768px on the longest side. When the photo is larger, a second
 * JPEG capped at 1280px is returned so the server can retry once if the small one is unreadable.
 */
export async function validateAndOptimizeImage(
  dataUrlOrBase64: string,
  maxDimension = PHOTO_RETRY_EDGE,
  quality = 0.85
): Promise<OptimizedImagePayload> {
  if (!dataUrlOrBase64 || typeof dataUrlOrBase64 !== 'string') {
    throw new Error('Image data is missing or invalid. Please select or capture a photo.');
  }

  const trimmed = dataUrlOrBase64.trim();
  if (trimmed.length < 50) {
    throw new Error('Image payload is too small to be a valid photo.');
  }

  // Ensure clean data URL structure
  let fullDataUrl = trimmed;
  let detectedMime = 'image/jpeg';

  if (trimmed.startsWith('data:')) {
    const mimeMatch = trimmed.match(/^data:([a-zA-Z0-9/+-]+);base64,/);
    if (mimeMatch && mimeMatch[1]) {
      detectedMime = mimeMatch[1];
    }
  } else {
    // Raw base64 string provided
    fullDataUrl = `data:image/jpeg;base64,${trimmed}`;
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    // Allow cross-origin if needed
    img.crossOrigin = 'anonymous';

    const timeout = setTimeout(() => {
      reject(new Error('Image processing timed out. Please try capturing the photo again.'));
    }, 8000);

    img.onload = () => {
      clearTimeout(timeout);
      try {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;

        if (srcW <= 0 || srcH <= 0) {
          reject(new Error('Image has zero dimensions. Please capture another photo.'));
          return;
        }

        const fit = (max: number) => {
          if (srcW <= max && srcH <= max) return { width: srcW, height: srcH };
          if (srcW >= srcH) return { width: max, height: Math.max(1, Math.round((srcH * max) / srcW)) };
          return { width: Math.max(1, Math.round((srcW * max) / srcH)), height: max };
        };
        const render = (width: number, height: number) => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return '';
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          return canvas.toDataURL('image/jpeg', quality);
        };

        const firstMax = Math.min(PHOTO_FIRST_EDGE, maxDimension);
        const first = fit(firstMax);
        const optimizedDataUrl = render(first.width, first.height);
        if (!optimizedDataUrl) {
          resolve({
            base64Data: fullDataUrl,
            mimeType: detectedMime,
            width: srcW || 640,
            height: srcH || 480,
          });
          return;
        }
        const edge = Math.max(srcW, srcH);
        let hiResBase64: string | undefined;
        if (edge > firstMax) {
          const big = fit(Math.min(PHOTO_RETRY_EDGE, maxDimension));
          if (big.width > first.width || big.height > first.height) {
            const hi = render(big.width, big.height);
            if (hi) hiResBase64 = hi;
          }
        }

        resolve({
          base64Data: optimizedDataUrl,
          mimeType: 'image/jpeg',
          width: first.width,
          height: first.height,
          hiResBase64,
        });
      } catch (err: any) {
        console.warn('Canvas optimization warning, using sanitized original:', err);
        resolve({
          base64Data: fullDataUrl,
          mimeType: detectedMime,
          width: img.naturalWidth || 640,
          height: img.naturalHeight || 480,
        });
      }
    };

    img.onerror = (err) => {
      clearTimeout(timeout);
      reject(
        new Error(
          'Could not decode product photo. Please ensure the image is a valid JPEG, PNG, or WEBP file.'
        )
      );
    };

    img.src = fullDataUrl;
  });
}

/**
 * Validates search query input
 */
export function validateSearchQuery(query: string): string {
  if (!query || typeof query !== 'string') {
    throw new Error('Please enter a product name or model number to search.');
  }
  const clean = query.trim();
  if (clean.length === 0) {
    throw new Error('Search query cannot be empty.');
  }
  if (clean.length > 200) {
    return clean.slice(0, 200);
  }
  return clean;
}

/**
 * Validates barcode input
 */
export function validateBarcode(barcode: string): string {
  if (!barcode || typeof barcode !== 'string') {
    throw new Error('Barcode data is missing.');
  }
  const clean = barcode.trim();
  if (clean.length < 3) {
    throw new Error('Barcode is too short to be a valid product code.');
  }
  return clean;
}
