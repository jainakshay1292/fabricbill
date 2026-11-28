// ─────────────────────────────────────────────
// utils/image.js
// Shrinks a phone photo before upload so it stays
// well under Vercel's 4.5 MB body limit (~200–500 KB).
// ─────────────────────────────────────────────

/** @returns {Promise<{ base64: string, mimeType: string }>} base64 without the data: prefix */
export function compressImage(file, maxDim = 1600, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale  = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width  = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      resolve({ base64: dataUrl.split(",")[1], mimeType: "image/jpeg" });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not open image")); };
    img.src = url;
  });
}
