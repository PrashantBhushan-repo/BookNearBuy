import { COVER_SIZES, type CoverSize } from '@booknearbuy/shared';
import { encode } from 'blurhash';
import sharp from 'sharp';

export interface ProcessedCover {
  /** WebP images keyed by size name. */
  files: Record<CoverSize, Buffer>;
  /** Size of the largest version. */
  width: number;
  height: number;
  /** About 30 characters that draw a blurred preview while the image loads. */
  blurhash: string;
}

/** Below this, an "image" is a 1x1 placeholder or a broken file, not a cover. */
const MIN_SOURCE_WIDTH = 60;

/**
 * Makes three WebP sizes and a blurhash from one source image. Images are only ever shrunk,
 * never enlarged, so a small source stays sharp.
 */
export async function processCover(source: Buffer): Promise<ProcessedCover | null> {
  const meta = await sharp(source).metadata();
  if (!meta.width || !meta.height || meta.width < MIN_SOURCE_WIDTH) return null;

  const files = {} as Record<CoverSize, Buffer>;
  for (const [size, width] of Object.entries(COVER_SIZES) as [CoverSize, number][]) {
    files[size] = await sharp(source)
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: size === 'thumb' ? 70 : 78 })
      .toBuffer();
  }
  const large = await sharp(files.large).metadata();

  // Blurhash works on raw pixels; a 32 px wide copy is plenty and fast.
  const { data, info } = await sharp(source)
    .resize({ width: 32 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const blurhash = encode(new Uint8ClampedArray(data), info.width, info.height, 4, 5);

  return { files, width: large.width ?? 0, height: large.height ?? 0, blurhash };
}

export const coverKey = (prefix: string, size: CoverSize) => `${prefix}/${size}.webp`;
