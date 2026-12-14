import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

const FIRST_EDGE = 768;
const RETRY_EDGE = 1280;

async function renderJpeg(uri: string, edge: number): Promise<{ uri: string; base64: string }> {
  const ctx = ImageManipulator.manipulate(uri);
  ctx.resize({ width: edge });
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.72, base64: true });
  if (!out.base64) throw new Error('Could not read the photo.');
  return { uri: out.uri, base64: out.base64 };
}

/**
 * First scan uses a ~768px JPEG. When the photo is wider than that, a second JPEG
 * capped at 1280px goes along so the server can retry once if the small one is unreadable.
 */
export async function prepareForScan(uri: string, width?: number): Promise<{ uri: string; base64: string; mimeType: string; hiResBase64?: string }> {
  const firstEdge = !width || width > FIRST_EDGE ? FIRST_EDGE : width;
  const first = await renderJpeg(uri, firstEdge);
  let hiResBase64: string | undefined;
  if (width && width > FIRST_EDGE) {
    const big = await renderJpeg(uri, Math.min(width, RETRY_EDGE));
    hiResBase64 = big.base64;
  }
  return { uri: first.uri, base64: first.base64, mimeType: 'image/jpeg', hiResBase64 };
}
