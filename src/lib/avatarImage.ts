/**
 * Browser-side avatar pipeline (Desktop):
 * - validates JPEG / PNG / WebP input and file size
 * - square-crops, resizes to 512x512, and compresses to WebP or JPEG under 2 MB
 * - re-encodes raw pixels via <canvas>, automatically stripping EXIF/location metadata
 */
import { AVATAR_SIZE_PX, type AvatarUploadMime, validateAvatarInput, validateAvatarOutputSize } from "./avatar";

export interface AvatarSquareCrop {
  originX: number;
  originY: number;
  size: number;
}

export interface LoadedAvatarSource {
  image: HTMLImageElement;
  objectUrl: string;
  width: number;
  height: number;
}

export function defaultSquareCrop(width: number, height: number): AvatarSquareCrop {
  const size = Math.max(1, Math.min(width, height));
  return {
    originX: Math.max(0, Math.floor((width - size) / 2)),
    originY: Math.max(0, Math.floor((height - size) / 2)),
    size,
  };
}

export async function loadAvatarSource(file: File): Promise<LoadedAvatarSource> {
  const problem = validateAvatarInput({
    mimeType: file.type,
    fileName: file.name,
    fileSize: file.size,
  });
  if (problem) throw new Error(problem);

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Couldn't read that image file. Please try a JPEG, PNG, or WebP photo."));
      img.src = objectUrl;
    });
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) {
      throw new Error("Selected image has invalid dimensions.");
    }
    return { image, objectUrl, width, height };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: AvatarUploadMime, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

/**
 * Renders the square crop to a 512x512 canvas (stripping all EXIF/GPS metadata)
 * and compresses under 2 MB to WebP (with JPEG fallback).
 */
export async function processAvatarCrop(
  source: LoadedAvatarSource,
  crop: AvatarSquareCrop
): Promise<{ bytes: Uint8Array; contentType: AvatarUploadMime; previewUrl: string }> {
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIZE_PX;
  canvas.height = AVATAR_SIZE_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas image processing is unavailable.");

  const safeSize = Math.max(1, Math.min(crop.size, source.width, source.height));
  const safeX = Math.max(0, Math.min(crop.originX, source.width - safeSize));
  const safeY = Math.max(0, Math.min(crop.originY, source.height - safeSize));

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source.image, safeX, safeY, safeSize, safeSize, 0, 0, AVATAR_SIZE_PX, AVATAR_SIZE_PX);

  const candidates: Array<{ mime: AvatarUploadMime; quality: number }> = [
    { mime: "image/webp", quality: 0.88 },
    { mime: "image/webp", quality: 0.72 },
    { mime: "image/jpeg", quality: 0.86 },
    { mime: "image/jpeg", quality: 0.7 },
    { mime: "image/jpeg", quality: 0.55 },
  ];

  for (const { mime, quality } of candidates) {
    const blob = await canvasToBlob(canvas, mime, quality);
    if (!blob || (blob.type !== "image/webp" && blob.type !== "image/jpeg")) continue;
    const sizeErr = validateAvatarOutputSize(blob.size);
    if (!sizeErr) {
      const ab = await blob.arrayBuffer();
      return {
        bytes: new Uint8Array(ab),
        contentType: blob.type as AvatarUploadMime,
        previewUrl: URL.createObjectURL(blob),
      };
    }
  }

  throw new Error("Compressed avatar still exceeds 2 MB. Please choose a simpler or smaller photo.");
}
