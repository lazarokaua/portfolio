export interface TechStickerSpec {
  name: string;
  shortLabel?: string;
  iconUrl: string;
  accentColor: string;
  backColor: string;
  curlRotation: number;
}

const STICKER_TEX_SIZE = 512;

/**
 * Draws a rounded rectangle path on a 2D canvas context.
 */
function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Generates a high-DPI die-cut vinyl sticker texture on an offscreen HTMLCanvasElement.
 * Keeps transparent margins around the rounded silhouette so Three.js alphaTest
 * preserves clean die-cut edges while the sticker peels in 3D.
 */
export async function buildTechStickerCanvas(
  spec: TechStickerSpec
): Promise<HTMLCanvasElement> {
  const size = STICKER_TEX_SIZE;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const iconImg = await loadImage(spec.iconUrl);

  const outerPad = 24;
  const outerSize = size - outerPad * 2;
  const outerRadius = 96;

  // 1. Die-cut white vinyl rim
  traceRoundedRect(ctx, outerPad, outerPad, outerSize, outerSize, outerRadius);
  ctx.fillStyle = "#f8fafc";
  ctx.fill();

  // 2. Inner satin sticker body (high contrast for both light & dark brand SVGs)
  const rimWidth = 18;
  const innerPad = outerPad + rimWidth;
  const innerSize = outerSize - rimWidth * 2;
  const innerRadius = outerRadius - 14;

  const bgGrad = ctx.createLinearGradient(
    innerPad,
    innerPad,
    innerPad + innerSize,
    innerPad + innerSize
  );
  bgGrad.addColorStop(0, "#ffffff");
  bgGrad.addColorStop(0.6, "#f1f5f9");
  bgGrad.addColorStop(1, "#e2e8f0");

  traceRoundedRect(ctx, innerPad, innerPad, innerSize, innerSize, innerRadius);
  ctx.fillStyle = bgGrad;
  ctx.fill();

  // Subtle category accent inner ring
  ctx.strokeStyle = `${spec.accentColor}44`;
  ctx.lineWidth = 4;
  ctx.stroke();

  // Subtle glossy diagonal sheen across top-left corner
  ctx.save();
  traceRoundedRect(ctx, innerPad, innerPad, innerSize, innerSize, innerRadius);
  ctx.clip();
  const gloss = ctx.createLinearGradient(innerPad, innerPad, size * 0.75, size * 0.6);
  gloss.addColorStop(0, "rgba(255, 255, 255, 0.75)");
  gloss.addColorStop(0.45, "rgba(255, 255, 255, 0.08)");
  gloss.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = gloss;
  ctx.fillRect(innerPad, innerPad, innerSize, innerSize);

  // Subtle top accent bar
  ctx.fillStyle = spec.accentColor;
  ctx.globalAlpha = 0.85;
  traceRoundedRect(ctx, size / 2 - 44, innerPad + 16, 88, 7, 4);
  ctx.fill();
  ctx.restore();

  // 3. Tech Icon (centered in upper-middle zone)
  const iconBoxSize = 200;
  const iconCenterY = size * 0.43;

  if (iconImg) {
    const natW = iconImg.naturalWidth || iconBoxSize;
    const natH = iconImg.naturalHeight || iconBoxSize;
    const aspect = natW / natH;
    let drawW = iconBoxSize;
    let drawH = iconBoxSize;
    if (aspect > 1) {
      drawH = iconBoxSize / aspect;
    } else if (aspect < 1) {
      drawW = iconBoxSize * aspect;
    }
    ctx.drawImage(
      iconImg,
      (size - drawW) / 2,
      iconCenterY - drawH / 2,
      drawW,
      drawH
    );
  } else {
    // Offline/fallback monogram
    ctx.fillStyle = spec.accentColor;
    ctx.font = '700 112px "Space Grotesk", Inter, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(spec.name.slice(0, 2).toUpperCase(), size / 2, iconCenterY);
  }

  // 4. Crisp printed label pill at bottom of sticker
  const labelText = (spec.shortLabel || spec.name).toUpperCase();
  ctx.font = '700 36px "Space Grotesk", Inter, system-ui, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#0f172a";
  ctx.fillText(labelText, size / 2, size * 0.785);

  return canvas;
}

/**
 * Inline SVG data URI for GSAP (Devicon does not include a GSAP brand SVG).
 */
export const GSAP_INLINE_SVG =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
      <rect x="8" y="8" width="112" height="112" rx="28" fill="#0e100f"/>
      <circle cx="64" cy="64" r="42" fill="none" stroke="#0ae448" stroke-width="8" stroke-dasharray="198 66" stroke-linecap="round" transform="rotate(-35 64 64)"/>
      <path d="M56 44 L84 64 L56 84 Z" fill="#0ae448"/>
    </svg>`
  );
