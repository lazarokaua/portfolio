import { useEffect, useRef, useState, useCallback, CSSProperties } from "react";
import gsap from "gsap";
import {
  Scene,
  PerspectiveCamera,
  WebGLRenderer,
  BoxGeometry,
  SkinnedMesh,
  MeshStandardMaterial,
  Texture,
  Vector3,
  Quaternion,
  Bone,
  Skeleton,
  Float32BufferAttribute,
  Uint16BufferAttribute,
  FrontSide,
  RepeatWrapping,
  LinearFilter,
  SRGBColorSpace,
  RGBAFormat,
  Color,
  DirectionalLight,
  AmbientLight,
  PlaneGeometry,
  Mesh,
  Group,
  ShadowMaterial,
  PCFSoftShadowMap,
} from "three";

// ============================================================================
// CONSTANTS
// ============================================================================

const CAMERA_DISTANCE = 1200;
const CAMERA_NEAR = 100;
const CAMERA_FAR = 2000;
const STICKER_DEPTH = 0.003;
// 2.6× gives generous margin for curled flap + cast shadow without over-allocating GPU memory
const CANVAS_SCALE = 2.6;

const BONE_GRID_X = 24;
const BONE_GRID_Y = 24;
const SEGMENTS_W = 64;
const SEGMENTS_H = 48;

const FIXED_CURL_RADIUS = 0.15;
const FIXED_CURL_FACTOR = 0.6;

// Reusable scratch objects — avoid per-frame allocations
const _scratchQuat = new Quaternion();
const _scratchRotAxis = new Vector3();

// ============================================================================
// SHARED OFF-SCREEN WEBGL RENDERER (Solves Browser 8–16 WebGL Context Limit)
// ============================================================================

interface SharedRendererState {
  renderer: WebGLRenderer;
  canvas: HTMLCanvasElement;
  refCount: number;
  width: number;
  height: number;
  contextLost: boolean;
  listeners: Set<(lost: boolean) => void>;
}

let sharedState: SharedRendererState | null = null;

function acquireSharedRenderer(
  onContextChange: (lost: boolean) => void
): SharedRendererState | null {
  if (!sharedState) {
    try {
      const canvas = document.createElement("canvas");
      const renderer = new WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
      const gl = renderer.getContext();
      if (!gl || gl.isContextLost()) {
        renderer.dispose();
        return null;
      }
      renderer.setClearColor(0x000000, 0);
      renderer.setPixelRatio(1);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = PCFSoftShadowMap;

      const state: SharedRendererState = {
        renderer,
        canvas,
        refCount: 0,
        width: 0,
        height: 0,
        contextLost: false,
        listeners: new Set(),
      };

      canvas.addEventListener(
        "webglcontextlost",
        (e) => {
          e.preventDefault();
          state.contextLost = true;
          state.listeners.forEach((fn) => fn(true));
        },
        false
      );
      canvas.addEventListener(
        "webglcontextrestored",
        () => {
          state.contextLost = false;
          state.listeners.forEach((fn) => fn(false));
        },
        false
      );

      sharedState = state;
    } catch {
      return null;
    }
  }

  sharedState.refCount += 1;
  sharedState.listeners.add(onContextChange);
  return sharedState;
}

function releaseSharedRenderer(onContextChange: (lost: boolean) => void) {
  if (!sharedState) return;
  sharedState.listeners.delete(onContextChange);
  sharedState.refCount = Math.max(0, sharedState.refCount - 1);
  if (sharedState.refCount === 0) {
    try {
      sharedState.renderer.dispose();
    } catch {
      // ignore disposal errors on teardown
    }
    sharedState = null;
  }
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

function calculateCameraFov(
  width: number,
  height: number,
  distance: number
): number {
  const aspect = width / height;
  return 2 * Math.atan(width / aspect / (2 * distance)) * (180 / Math.PI);
}

function mapLinear(
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number
): number {
  if (inMax === inMin) return outMin;
  const t = (value - inMin) / (inMax - inMin);
  return outMin + t * (outMax - outMin);
}

function mapInternalRadiusToUIValue(ui: number): number {
  const clamped = Math.max(0.1, Math.min(1, ui));
  return mapLinear(clamped, 0.1, 1, 0.05, 1 / Math.PI);
}

function parseColorToRgba(input: string): {
  r: number;
  g: number;
  b: number;
  a: number;
} {
  if (!input) return { r: 0, g: 0, b: 0, a: 1 };
  const str = input.trim();

  const rgbaMatch = str.match(
    /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)/i
  );
  if (rgbaMatch) {
    return {
      r: Math.max(0, Math.min(255, parseFloat(rgbaMatch[1]))) / 255,
      g: Math.max(0, Math.min(255, parseFloat(rgbaMatch[2]))) / 255,
      b: Math.max(0, Math.min(255, parseFloat(rgbaMatch[3]))) / 255,
      a:
        rgbaMatch[4] !== undefined
          ? Math.max(0, Math.min(1, parseFloat(rgbaMatch[4])))
          : 1,
    };
  }

  const hex = str.replace(/^#/, "");
  if (hex.length === 8) {
    return {
      r: parseInt(hex.slice(0, 2), 16) / 255,
      g: parseInt(hex.slice(2, 4), 16) / 255,
      b: parseInt(hex.slice(4, 6), 16) / 255,
      a: parseInt(hex.slice(6, 8), 16) / 255,
    };
  }
  if (hex.length === 6) {
    return {
      r: parseInt(hex.slice(0, 2), 16) / 255,
      g: parseInt(hex.slice(2, 4), 16) / 255,
      b: parseInt(hex.slice(4, 6), 16) / 255,
      a: 1,
    };
  }
  if (hex.length === 3) {
    return {
      r: parseInt(hex[0] + hex[0], 16) / 255,
      g: parseInt(hex[1] + hex[1], 16) / 255,
      b: parseInt(hex[2] + hex[2], 16) / 255,
      a: 1,
    };
  }
  return { r: 0, g: 0, b: 0, a: 1 };
}

function makeBackTextureViewConsistent(
  tex: Texture | null,
  frontTex: Texture | null
): Texture | null {
  if (!tex) return null;
  const out = tex === frontTex ? tex.clone() : tex;
  out.wrapS = RepeatWrapping;
  out.repeat.x = -1;
  out.offset.x = 1;
  out.needsUpdate = true;
  return out;
}

// ============================================================================
// COMPONENT TYPES
// ============================================================================

export interface StickerPeelingProps {
  /** Image URL or HTMLCanvasElement / HTMLImageElement already drawn */
  image?: string | HTMLCanvasElement | HTMLImageElement | null;
  imageWidth?: number;
  imageHeight?: number;
  curlRotation?: number;
  hoverPeel?: number;
  pressPeel?: number;
  transition?: {
    duration?: number;
    ease?: string;
  };
  backColor?: string;
  shadowEnabled?: boolean;
  shadow?: {
    opacity?: number;
    color?: string;
    x?: number;
    y?: number;
  };
  /** Accessible label for keyboard/screen-reader users */
  label?: string;
  /** Pauses rendering when parent container is skipped via content-visibility */
  paused?: boolean;
  style?: CSSProperties;
  className?: string;
}

export default function StickerPeeling({
  image,
  imageWidth = 112,
  imageHeight = 112,
  curlRotation = 235,
  hoverPeel = 45,
  pressPeel = 64,
  transition = { duration: 0.55, ease: "power2.inOut" },
  backColor = "#c7d2fe",
  shadowEnabled = true,
  shadow,
  label = "Interactive sticker",
  paused = false,
  style,
  className,
}: StickerPeelingProps) {
  const shadowCfg = {
    opacity: 45,
    color: "#000000",
    x: -220,
    y: 130,
    ...shadow,
  };
  const castShadowOpacity = shadowEnabled ? shadowCfg.opacity : 0;
  const shadowColor = shadowCfg.color;
  const shadowPositionX = shadowCfg.x;
  const shadowPositionY = shadowCfg.y;

  const containerRef = useRef<HTMLDivElement>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);

  const sharedRef = useRef<SharedRendererState | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const cameraRef = useRef<PerspectiveCamera | null>(null);
  const meshRef = useRef<SkinnedMesh | null>(null);
  const groupRef = useRef<Group | null>(null);
  const bonesRef = useRef<Bone[]>([]);
  const bonesInitialPositionsRef = useRef<Vector3[]>([]);
  const lightRef = useRef<DirectionalLight | null>(null);
  const backgroundPlaneRef = useRef<Mesh | null>(null);

  const animatedCurlRef = useRef({ amount: 0 });
  const tweenRef = useRef<gsap.core.Tween | null>(null);
  const curlRotationRef = useRef(curlRotation);
  const pausedRef = useRef(paused);
  const isHoveringRef = useRef(false);
  const isPressedRef = useRef(false);

  const [sceneReady, setSceneReady] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  curlRotationRef.current = curlRotation;
  pausedRef.current = paused;

  // ================================================================
  // CREATE STICKER GEOMETRY WITH 2D BILINEAR SKINNING
  // ================================================================
  const createStickerGeometry = useCallback(
    (width: number, height: number, gridX: number, gridY: number) => {
      const geometry = new BoxGeometry(
        width,
        height,
        STICKER_DEPTH,
        SEGMENTS_W,
        SEGMENTS_H,
        1
      );

      const position = geometry.attributes.position;
      const vertex = new Vector3();
      const skinIndexes: number[] = [];
      const skinWeights: number[] = [];

      for (let i = 0; i < position.count; i++) {
        vertex.fromBufferAttribute(position, i);

        const normalizedX = (vertex.x + width / 2) / width;
        const normalizedY = (vertex.y + height / 2) / height;
        const gridXPos = normalizedX * (gridX - 1);
        const gridYPos = normalizedY * (gridY - 1);
        const x0 = Math.floor(gridXPos);
        const y0 = Math.floor(gridYPos);
        const x1 = Math.min(x0 + 1, gridX - 1);
        const y1 = Math.min(y0 + 1, gridY - 1);
        const tx = gridXPos - x0;
        const ty = gridYPos - y0;

        const idx00 = y0 * gridX + x0;
        const idx10 = y0 * gridX + x1;
        const idx01 = y1 * gridX + x0;
        const idx11 = y1 * gridX + x1;

        skinIndexes.push(idx00, idx10, idx01, idx11);
        skinWeights.push(
          (1 - tx) * (1 - ty),
          tx * (1 - ty),
          (1 - tx) * ty,
          tx * ty
        );
      }

      geometry.setAttribute(
        "skinIndex",
        new Uint16BufferAttribute(skinIndexes, 4)
      );
      geometry.setAttribute(
        "skinWeight",
        new Float32BufferAttribute(skinWeights, 4)
      );
      geometry.computeVertexNormals();
      return geometry;
    },
    []
  );

  // ================================================================
  // BACK TEXTURE CREATION (Works with HTMLImageElement or HTMLCanvasElement)
  // ================================================================
  const createBackTexture = useCallback(
    (
      source: HTMLImageElement | HTMLCanvasElement,
      backColorValue: string
    ): Texture | null => {
      const w = source instanceof HTMLCanvasElement ? source.width : source.naturalWidth || source.width;
      const h = source instanceof HTMLCanvasElement ? source.height : source.naturalHeight || source.height;
      if (w <= 0 || h <= 0) return null;

      const backCanvas = document.createElement("canvas");
      backCanvas.width = w;
      backCanvas.height = h;
      const backCtx = backCanvas.getContext("2d");
      if (!backCtx) return null;

      const { r, g, b, a: backA } = parseColorToRgba(backColorValue);
      const backR = Math.round(r * 255);
      const backG = Math.round(g * 255);
      const backB = Math.round(b * 255);

      backCtx.drawImage(source, 0, 0, w, h);
      const imageData = backCtx.getImageData(0, 0, w, h);

      for (let i = 0; i < imageData.data.length; i += 4) {
        if (imageData.data[i + 3] === 0) continue;
        const imgR = imageData.data[i];
        const imgG = imageData.data[i + 1];
        const imgB = imageData.data[i + 2];

        if (backA >= 1) {
          imageData.data[i] = backR;
          imageData.data[i + 1] = backG;
          imageData.data[i + 2] = backB;
        } else if (backA > 0) {
          imageData.data[i] = Math.round(backR * backA + imgR * (1 - backA));
          imageData.data[i + 1] = Math.round(backG * backA + imgG * (1 - backA));
          imageData.data[i + 2] = Math.round(backB * backA + imgB * (1 - backA));
        }
      }

      backCtx.putImageData(imageData, 0, 0);
      const tex = new Texture(backCanvas);
      tex.needsUpdate = true;
      tex.minFilter = LinearFilter;
      tex.colorSpace = SRGBColorSpace;
      tex.format = RGBAFormat;
      return tex;
    },
    []
  );

  // ================================================================
  // RENDER SINGLE FRAME VIA SHARED WEBGL + 2D BLIT
  // ================================================================
  const renderFrame = useCallback(() => {
    if (pausedRef.current) return;
    const shared = sharedRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const displayCanvas = displayCanvasRef.current;
    if (!shared || shared.contextLost || !scene || !camera || !displayCanvas) {
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvasWidth = imageWidth * CANVAS_SCALE;
    const canvasHeight = imageHeight * CANVAS_SCALE;
    const targetW = Math.round(canvasWidth * dpr);
    const targetH = Math.round(canvasHeight * dpr);

    if (shared.width !== targetW || shared.height !== targetH) {
      shared.renderer.setSize(targetW, targetH, false);
      shared.width = targetW;
      shared.height = targetH;
    }

    if (displayCanvas.width !== targetW || displayCanvas.height !== targetH) {
      displayCanvas.width = targetW;
      displayCanvas.height = targetH;
      displayCanvas.style.width = `${canvasWidth}px`;
      displayCanvas.style.height = `${canvasHeight}px`;
    }

    if (meshRef.current?.skeleton) {
      meshRef.current.updateMatrixWorld(true);
      const bones = meshRef.current.skeleton.bones;
      for (let i = 0; i < bones.length; i++) {
        bones[i].updateMatrixWorld(true);
      }
      meshRef.current.skeleton.update();
    }

    shared.renderer.render(scene, camera);

    const ctx2d = displayCanvas.getContext("2d");
    if (ctx2d) {
      ctx2d.clearRect(0, 0, targetW, targetH);
      ctx2d.drawImage(shared.canvas, 0, 0, targetW, targetH);
    }
  }, [imageWidth, imageHeight]);

  // ================================================================
  // BONE DEFORMATION (2D Bone Grid with Semicircle Fold Line)
  // ================================================================
  const updateBones = useCallback(() => {
    const bones = bonesRef.current;
    const initialPositions = bonesInitialPositionsRef.current;
    const mesh = meshRef.current;
    if (!bones.length || !mesh || !initialPositions.length || !mesh.skeleton) {
      return;
    }

    const amount = Math.min(1, Math.max(0, animatedCurlRef.current.amount));
    const curlStart = 1 - amount;
    const curlFactor = amount <= 0 ? 1e-4 : FIXED_CURL_FACTOR;
    const r = mapInternalRadiusToUIValue(FIXED_CURL_RADIUS);

    const width = imageWidth;
    const height = imageHeight;

    const curlRotationRad = curlRotationRef.current * (Math.PI / 180);
    const dirX = Math.cos(curlRotationRad);
    const dirY = Math.sin(curlRotationRad);

    _scratchRotAxis.set(-dirY, dirX, 0).normalize();

    const halfWidth = width / 2;
    const halfHeight = height / 2;
    const maxDistAlongDir = Math.max(
      halfWidth * dirX + halfHeight * dirY,
      halfWidth * dirX - halfHeight * dirY,
      -halfWidth * dirX + halfHeight * dirY,
      -halfWidth * dirX - halfHeight * dirY
    );
    const diagonalLength = Math.sqrt(width * width + height * height);
    const maxDistFromCenter = diagonalLength / 2;
    const foldOffset = -maxDistAlongDir + curlStart * 2 * maxDistAlongDir;

    const radiusWorld = r * maxDistFromCenter;
    const RPrime = radiusWorld / curlFactor;
    const arcLimit = Math.PI * radiusWorld;

    for (let i = 0; i < bones.length; i++) {
      const bone = bones[i];
      const initialPos = initialPositions[i];
      const distOnDir = initialPos.x * dirX + initialPos.y * dirY;
      const signedDist = distOnDir - foldOffset;

      if (signedDist > 0) {
        let xRel: number;
        let zRel: number;
        let finalAngle: number;

        const angleS = (signedDist * curlFactor) / radiusWorld;
        if (signedDist <= arcLimit) {
          xRel = RPrime * Math.sin(angleS);
          zRel = RPrime * (1 - Math.cos(angleS));
          finalAngle = angleS;
        } else {
          const Phi = Math.PI * curlFactor;
          const xArcEnd = RPrime * Math.sin(Phi);
          const zArcEnd = RPrime * (1 - Math.cos(Phi));
          const extra = signedDist - arcLimit;
          xRel = xArcEnd + extra * Math.cos(Phi);
          zRel = zArcEnd + extra * Math.sin(Phi);
          finalAngle = Phi;
        }

        const dx = xRel - signedDist;
        bone.position.x = initialPos.x + dx * dirX;
        bone.position.y = initialPos.y + dx * dirY;
        bone.position.z = initialPos.z + zRel;
        _scratchQuat.setFromAxisAngle(_scratchRotAxis, -finalAngle);
        bone.quaternion.copy(_scratchQuat);
      } else {
        bone.position.copy(initialPos);
        bone.quaternion.identity();
      }
    }

    mesh.skeleton.update();
  }, [imageWidth, imageHeight]);

  // ================================================================
  // SCENE INIT & TEARDOWN
  // ================================================================
  useEffect(() => {
    if (!image || imageWidth <= 0 || imageHeight <= 0) return;

    let cancelled = false;
    const onContextChange = (lost: boolean) => {
      setContextLost(lost);
      if (!lost && !cancelled) {
        updateBones();
        renderFrame();
      }
    };

    const shared = acquireSharedRenderer(onContextChange);
    if (!shared) {
      setContextLost(true);
      return;
    }
    sharedRef.current = shared;

    const canvasWidth = imageWidth * CANVAS_SCALE;
    const canvasHeight = imageHeight * CANVAS_SCALE;

    const scene = new Scene();
    sceneRef.current = scene;

    const camera = new PerspectiveCamera(
      calculateCameraFov(canvasWidth, canvasHeight, CAMERA_DISTANCE),
      canvasWidth / canvasHeight,
      CAMERA_NEAR,
      CAMERA_FAR
    );
    camera.position.set(0, 0, CAMERA_DISTANCE);
    camera.lookAt(0, 0, 0);
    cameraRef.current = camera;

    const geometry = createStickerGeometry(
      imageWidth,
      imageHeight,
      BONE_GRID_X,
      BONE_GRID_Y
    );

    const bones: Bone[] = [];
    const boneSpacingX = imageWidth / (BONE_GRID_X - 1);
    const boneSpacingY = imageHeight / (BONE_GRID_Y - 1);
    for (let y = 0; y < BONE_GRID_Y; y++) {
      for (let x = 0; x < BONE_GRID_X; x++) {
        const bone = new Bone();
        bone.position.x = -imageWidth / 2 + x * boneSpacingX;
        bone.position.y = -imageHeight / 2 + y * boneSpacingY;
        bone.position.z = 0;
        bones.push(bone);
      }
    }
    bonesRef.current = bones;
    bonesInitialPositionsRef.current = bones.map((b) => b.position.clone());

    const skeleton = new Skeleton(bones);
    const backColorRgba = parseColorToRgba(backColor);

    const frontMaterial = new MeshStandardMaterial({
      color: 0xffffff,
      side: FrontSide,
      transparent: true,
      roughness: 0.25,
      metalness: 0.15,
      emissive: 0xffffff,
      emissiveIntensity: 0.75,
    });
    const backMaterial = new MeshStandardMaterial({
      color: 0xffffff,
      side: FrontSide,
      transparent: true,
      roughness: 0.35,
      metalness: 0.1,
      emissive: 0xffffff,
      emissiveIntensity: 0.45,
    });
    const sideMaterial = new MeshStandardMaterial({
      color: new Color(backColorRgba.r, backColorRgba.g, backColorRgba.b),
      transparent: true,
      opacity: 1,
      roughness: 0.2,
      metalness: 0,
    });

    const materials = [
      sideMaterial,
      sideMaterial,
      sideMaterial,
      sideMaterial,
      frontMaterial,
      backMaterial,
    ];

    const mesh = new SkinnedMesh(geometry, materials);
    mesh.frustumCulled = false;
    bones.forEach((bone) => {
      mesh.add(bone);
      bone.updateMatrixWorld(true);
    });
    mesh.bind(skeleton);
    mesh.updateMatrixWorld(true);
    skeleton.update();
    mesh.castShadow = true;
    mesh.receiveShadow = false;

    const group = new Group();
    group.add(mesh);
    scene.add(group);
    groupRef.current = group;
    meshRef.current = mesh;

    // Lighting
    const ambientLight = new AmbientLight(0xffffff, 0.55);
    scene.add(ambientLight);

    const directionalLight = new DirectionalLight(0xffffff, 1.8);
    directionalLight.position.set(shadowPositionX, shadowPositionY, 400);
    directionalLight.castShadow = true;
    directionalLight.shadow.mapSize.width = 1024;
    directionalLight.shadow.mapSize.height = 1024;
    directionalLight.shadow.camera.near = 1;
    directionalLight.shadow.camera.far = 2000;
    directionalLight.shadow.bias = -0.00005;
    directionalLight.shadow.radius = 6;

    const baseShadowSize = Math.max(canvasWidth, canvasHeight);
    const shadowCameraSize = Math.max(
      baseShadowSize,
      baseShadowSize * (3.2 / CANVAS_SCALE)
    );
    const shadowOffsetX = shadowPositionX * 0.25;
    const shadowOffsetY = shadowPositionY * 0.25;
    directionalLight.shadow.camera.left = -shadowCameraSize / 2 + shadowOffsetX;
    directionalLight.shadow.camera.right = shadowCameraSize / 2 + shadowOffsetX;
    directionalLight.shadow.camera.top = shadowCameraSize / 2 + shadowOffsetY;
    directionalLight.shadow.camera.bottom =
      -shadowCameraSize / 2 + shadowOffsetY;
    lightRef.current = directionalLight;
    scene.add(directionalLight);

    const scRgba = parseColorToRgba(shadowColor);
    const shadowMat = new ShadowMaterial({
      opacity: castShadowOpacity / 100,
      color: new Color(scRgba.r, scRgba.g, scRgba.b),
    });
    const planeGeometry = new PlaneGeometry(shadowCameraSize, shadowCameraSize);
    const backgroundPlane = new Mesh(planeGeometry, shadowMat);
    backgroundPlane.receiveShadow = true;
    backgroundPlane.position.set(0, 0, -1);
    backgroundPlaneRef.current = backgroundPlane;
    scene.add(backgroundPlane);

    const applySourceTextures = (
      source: HTMLImageElement | HTMLCanvasElement
    ) => {
      if (cancelled || !meshRef.current) return;

      const frontTex = new Texture(source);
      frontTex.needsUpdate = true;
      frontTex.minFilter = LinearFilter;
      frontTex.colorSpace = SRGBColorSpace;
      frontTex.format = RGBAFormat;

      const rawBackTex =
        backColorRgba.a <= 0 ? frontTex : createBackTexture(source, backColor);
      const backTex = makeBackTextureViewConsistent(rawBackTex, frontTex);

      frontMaterial.map = frontTex;
      frontMaterial.alphaTest = 0.01;
      frontMaterial.emissiveMap = frontTex;
      frontMaterial.needsUpdate = true;

      if (backTex) {
        backMaterial.map = backTex;
        backMaterial.alphaTest = 0.01;
        backMaterial.emissiveMap = backTex;
        backMaterial.needsUpdate = true;
      }

      sideMaterial.map = frontTex;
      sideMaterial.alphaTest = 0.01;
      sideMaterial.emissiveMap = frontTex;
      sideMaterial.emissive = new Color(0xffffff);
      sideMaterial.emissiveIntensity = 0.6;
      sideMaterial.needsUpdate = true;

      setSceneReady(true);
      updateBones();
      renderFrame();
    };

    if (typeof image === "string") {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => applySourceTextures(img);
      img.src = image;
    } else {
      applySourceTextures(image);
    }

    return () => {
      cancelled = true;
      tweenRef.current?.kill();
      tweenRef.current = null;

      geometry.dispose();
      const disposedMaps = new Set<Texture>();
      materials.forEach((mat) => {
        if (mat.map && !disposedMaps.has(mat.map)) {
          disposedMaps.add(mat.map);
          mat.map.dispose();
        }
        mat.dispose();
      });
      planeGeometry.dispose();
      shadowMat.dispose();
      scene.clear();

      meshRef.current = null;
      groupRef.current = null;
      bonesRef.current = [];
      bonesInitialPositionsRef.current = [];
      sceneRef.current = null;
      cameraRef.current = null;
      lightRef.current = null;
      backgroundPlaneRef.current = null;
      sharedRef.current = null;

      releaseSharedRenderer(onContextChange);
    };
  }, [
    image,
    imageWidth,
    imageHeight,
    backColor,
    castShadowOpacity,
    shadowColor,
    shadowPositionX,
    shadowPositionY,
    createStickerGeometry,
    createBackTexture,
    updateBones,
    renderFrame,
  ]);

  // Re-render when unpaused (returns into view via content-visibility)
  useEffect(() => {
    if (!paused && sceneReady) {
      updateBones();
      renderFrame();
    } else if (paused) {
      tweenRef.current?.pause();
    }
  }, [paused, sceneReady, updateBones, renderFrame]);

  // ================================================================
  // GSAP INTERACTION ANIMATION (Unified Ticker — No Redundant rAF)
  // ================================================================
  const animateCurlTo = useCallback(
    (targetNormalized: number) => {
      if (pausedRef.current) return;
      tweenRef.current?.kill();

      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

      tweenRef.current = gsap.to(animatedCurlRef.current, {
        amount: targetNormalized,
        duration: prefersReducedMotion ? 0.05 : (transition.duration ?? 0.55),
        ease: transition.ease ?? "power2.inOut",
        overwrite: true,
        onUpdate: () => {
          updateBones();
          renderFrame();
        },
        onComplete: () => {
          updateBones();
          renderFrame();
        },
      });
    },
    [transition.duration, transition.ease, updateBones, renderFrame]
  );

  const handlePointerEnter = useCallback(() => {
    if (isHoveringRef.current) return;
    isHoveringRef.current = true;
    if (!isPressedRef.current) {
      animateCurlTo(hoverPeel / 100);
    }
  }, [hoverPeel, animateCurlTo]);

  const handlePointerLeave = useCallback(() => {
    isHoveringRef.current = false;
    isPressedRef.current = false;
    animateCurlTo(0);
  }, [animateCurlTo]);

  const handlePointerDown = useCallback(() => {
    isPressedRef.current = true;
    animateCurlTo(pressPeel / 100);
  }, [pressPeel, animateCurlTo]);

  const handlePointerUp = useCallback(() => {
    if (!isPressedRef.current) return;
    isPressedRef.current = false;
    animateCurlTo(isHoveringRef.current ? hoverPeel / 100 : 0);
  }, [hoverPeel, animateCurlTo]);

  const offsetPercent = ((CANVAS_SCALE - 1) / 2) * 100;

  if (contextLost) {
    return (
      <div
        className={`flex items-center justify-center rounded-2xl bg-surface-raised/80 border border-white/10 text-xs text-muted ${className ?? ""}`}
        style={{ width: imageWidth, height: imageHeight, ...style }}
      >
        {label}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      role="button"
      tabIndex={0}
      aria-label={label}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onFocus={handlePointerEnter}
      onBlur={handlePointerLeave}
      className={`select-none outline-none focus-visible:ring-2 focus-visible:ring-accent/60 rounded-2xl cursor-pointer ${className ?? ""}`}
      style={{
        position: "relative",
        width: imageWidth,
        height: imageHeight,
        overflow: "visible",
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        background: "transparent",
        touchAction: "manipulation",
        ...style,
      }}
    >
      <canvas
        ref={displayCanvasRef}
        aria-hidden="true"
        style={{
          position: "absolute",
          top: `-${offsetPercent}%`,
          left: `-${offsetPercent}%`,
          display: "block",
          pointerEvents: "none",
          opacity: sceneReady ? 1 : 0,
          transition: "opacity 0.25s ease-out",
        }}
      />
    </div>
  );
}
