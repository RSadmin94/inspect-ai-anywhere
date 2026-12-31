 import imageCompression from 'browser-image-compression';
 
 const MAX_DIMENSION = 2048;
const THUMBNAIL_SIZE = 320;
const COMPRESSION_QUALITY = 0.85;
 
 export async function processImage(file: File | Blob): Promise<{ thumbnail: Blob; fullImage: Blob }> {
   // Create full-size compressed image
   const fullImageOptions = {
     maxWidthOrHeight: MAX_DIMENSION,
     useWebWorker: true,
     initialQuality: COMPRESSION_QUALITY,
     fileType: 'image/jpeg' as const,
   };
   
   const fullImage = await imageCompression(file as File, fullImageOptions);
   
   // Create thumbnail
   const thumbnailOptions = {
     maxWidthOrHeight: THUMBNAIL_SIZE,
     useWebWorker: true,
    initialQuality: 0.8,
     fileType: 'image/jpeg' as const,
   };
   
   const thumbnail = await imageCompression(file as File, thumbnailOptions);
   
   return { thumbnail, fullImage };
 }
 
 export function blobToDataUrl(blob: Blob): Promise<string> {
   return new Promise((resolve, reject) => {
     const reader = new FileReader();
     reader.onloadend = () => resolve(reader.result as string);
     reader.onerror = reject;
     reader.readAsDataURL(blob);
   });
 }
 
 export async function watermarkDemoImage(blob: Blob, label: string = 'DEMO'): Promise<Blob> {
  const dataUrl = await blobToDataUrl(blob);
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load demo image'));
    img.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return blob;

  ctx.drawImage(image, 0, 0);
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(-Math.PI / 6);
  ctx.font = `bold ${Math.max(28, Math.floor(canvas.width / 8))}px sans-serif`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeText(label, 0, 0);
  ctx.fillText(label, 0, 0);
  ctx.restore();

  const watermarked = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), 'image/jpeg', 0.9);
  });

  return watermarked || blob;
}

export function generateId(): string {
   return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
 }