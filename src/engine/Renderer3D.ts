/**
 * Renderer3D — 최대 19×19×19(6,859 교차점)를 고속으로 렌더링하는 Instanced Three.js 렌더러.
 *
 * [19×19×19 GPU 최적화 아키텍처]
 * - 기존 돌당 개별 Mesh/Group(최대 27,436 draw calls) 대신,
 *   활성/비활성 레이어별 `InstancedMesh` 풀을 사용하여 6,859돌이 가득 차도
 *   ~10개의 draw call로 60fps를 유지합니다.
 * - Z축 슬라이서, 중력 낙하 가이드 빔, 포획 파동 링, MatchRecorder용 `renderSync()`/`getCanvas()`/
 *   `setAutoOrbit()` 인터페이스를 제공합니다.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BoardState } from './BoardState';
import {
  BoardSize,
  COLUMN_LABELS,
  CameraPreset,
  Coord3D,
  GameMode,
  MoveInspection,
  Player,
} from './types';

// 모듈 스코프 재사용 수학 객체 (렌더 루프 GC 방지)
const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();

const PALETTE = {
  bg: 0x0f172a,
  p1Base: 0x0e3b5e,
  p1Emissive: 0x38bdf8,
  p2Base: 0x3b2266,
  p2Emissive: 0xa78bfa,
  illegal: 0xf87171,
  capture: 0xfbbf24,
  frameMetal: 0x334155,
  slateBase: 0x162033,
};

interface CaptureFx {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  elapsed: number;
  duration: number;
}

interface DropAnimState {
  player: Player;
  coord: Coord3D;
  targetY: number;
  currentY: number;
  instanceIdx: number;
  active: boolean;
}

export interface RendererCallbacks {
  onHoverChange: (coord: Coord3D | null) => void;
  onCellClick: (coord: Coord3D) => void;
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class Renderer3D {
  private readonly container: HTMLElement;
  private readonly callbacks: RendererCallbacks;
  private readonly isSoftwareGl: boolean;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly controls: OrbitControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2(-99, -99);
  private readonly clock = new THREE.Clock();

  private readonly boardRoot = new THREE.Group();
  private readonly latticeRoot = new THREE.Group();
  private readonly stonesRoot = new THREE.Group();
  private readonly connectionsRoot = new THREE.Group();
  private readonly labelsRoot = new THREE.Group();
  private readonly fxRoot = new THREE.Group();
  private readonly capturePreviewRoot = new THREE.Group();

  // 공유 지오메트리/재질
  private stoneBodyGeo: THREE.LatheGeometry;
  private stoneCollarGeo: THREE.TorusGeometry;
  private stoneZenithTopGeo: THREE.TorusGeometry;
  private readonly markerGeo: THREE.TorusGeometry;
  private readonly captureRingGeo: THREE.TorusGeometry;
  private readonly hitSphereGeo: THREE.SphereGeometry;
  private readonly hitSphereMat: THREE.MeshBasicMaterial;
  private readonly contactShadowTex: THREE.CanvasTexture;
  private readonly basePlateTex: THREE.CanvasTexture;

  private readonly p1BodyMat: THREE.MeshPhysicalMaterial;
  private readonly p2BodyMat: THREE.MeshPhysicalMaterial;
  private readonly p1DimMat: THREE.MeshStandardMaterial;
  private readonly p2DimMat: THREE.MeshStandardMaterial;
  private readonly p1TrimMat: THREE.MeshStandardMaterial;
  private readonly p2TrimMat: THREE.MeshStandardMaterial;
  private readonly p1RingMat: THREE.MeshStandardMaterial;
  private readonly p2RingMat: THREE.MeshStandardMaterial;

  // GPU InstancedMesh 풀 (최대 19×19×19 = 6,859 돌)
  private p1ActiveBody: THREE.InstancedMesh | null = null;
  private p2ActiveBody: THREE.InstancedMesh | null = null;
  private p1ActiveCollar: THREE.InstancedMesh | null = null;
  private p2ActiveCollar: THREE.InstancedMesh | null = null;
  private p1ActiveZenith: THREE.InstancedMesh | null = null;
  private p2ActiveZenith: THREE.InstancedMesh | null = null;
  private p1DimBody: THREE.InstancedMesh | null = null;
  private p2DimBody: THREE.InstancedMesh | null = null;

  private maxAnisotropy = 1;
  private boardSize: BoardSize = 5;
  private spacing = 1.18;
  private baseElevation = 0.78;
  private sliceLayer: number | 'all' = 'all';
  private slicePlaneY = 0.78;
  private slicePlaneTargetY = 0.78;

  private layerLines: THREE.LineSegments[] = [];
  private verticalLines: THREE.LineSegments | null = null;
  private layerNodes: THREE.InstancedMesh[] = [];
  private hitMesh: THREE.InstancedMesh | null = null;
  private hitIndexToCoord: Coord3D[] = [];
  private slicePlaneGroup: THREE.Group | null = null;

  private lastMoveMarker: THREE.Mesh | null = null;
  private ghostGroup: THREE.Group | null = null;
  private ghostBodyMat: THREE.MeshPhysicalMaterial | null = null;
  private ghostRingMat: THREE.MeshBasicMaterial | null = null;
  private gravityBeam: THREE.Mesh | null = null;
  private gravityBeamMat: THREE.MeshBasicMaterial | null = null;
  private captureFxList: CaptureFx[] = [];
  private dropAnim: DropAnimState | null = null;
  private disposableBoardAssets: Array<{ dispose: () => void }> = [];

  private lastBoardRef: BoardState | null = null;
  private camGoalPos: THREE.Vector3 | null = null;
  private camGoalTarget: THREE.Vector3 | null = null;
  private autoOrbitEnabled = false;

  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private isAnimating = false;
  private disposed = false;

  private pointerDownPos = { x: 0, y: 0 };
  private isPointerDragging = false;
  private lastRaycastTime = 0;
  private currentHoverCoord: Coord3D | null = null;
  private currentMode: GameMode = 'free';

  constructor(container: HTMLElement, callbacks: RendererCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.bg);
    this.scene.fog = new THREE.FogExp2(PALETTE.bg, 0.015);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 240);
    this.camera.position.set(8.6, 8.2, 9.8);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.maxAnisotropy = Math.min(this.renderer.capabilities.getMaxAnisotropy(), 8);

    container.appendChild(this.renderer.domElement);

    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.72;
    pmremGenerator.dispose();
    this.disposableBoardAssets.push(envTex);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 4.0;
    this.controls.maxDistance = 44;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.autoRotateSpeed = 1.15;
    this.controls.addEventListener('change', () => this.requestRender());
    this.controls.addEventListener('start', () => {
      this.camGoalPos = null;
      this.camGoalTarget = null;
    });

    this.raycaster.layers.set(1);
    this.setupLighting();

    // 공유 지오메트리 & PBR 재질
    this.stoneBodyGeo = this.createGoStoneGeometry(24);
    this.stoneCollarGeo = new THREE.TorusGeometry(0.415, 0.022, 8, 26);
    this.stoneCollarGeo.rotateX(Math.PI / 2);
    this.stoneZenithTopGeo = new THREE.TorusGeometry(0.21, 0.016, 8, 20);
    this.stoneZenithTopGeo.rotateX(Math.PI / 2);
    this.stoneZenithTopGeo.translate(0, 0.21, 0);

    this.markerGeo = new THREE.TorusGeometry(0.49, 0.026, 10, 32);
    this.markerGeo.rotateX(Math.PI / 2);
    this.captureRingGeo = new THREE.TorusGeometry(0.52, 0.032, 8, 28);
    this.captureRingGeo.rotateX(Math.PI / 2);
    this.hitSphereGeo = new THREE.SphereGeometry(0.44, 8, 6);
    this.hitSphereMat = new THREE.MeshBasicMaterial({ visible: false });

    this.p1BodyMat = new THREE.MeshPhysicalMaterial({
      color: PALETTE.p1Base,
      emissive: PALETTE.p1Emissive,
      emissiveIntensity: 0.36,
      roughness: 0.16,
      metalness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    this.p2BodyMat = new THREE.MeshPhysicalMaterial({
      color: PALETTE.p2Base,
      emissive: PALETTE.p2Emissive,
      emissiveIntensity: 0.38,
      roughness: 0.2,
      metalness: 0.28,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    this.p1DimMat = new THREE.MeshStandardMaterial({
      color: PALETTE.p1Base,
      emissive: PALETTE.p1Emissive,
      emissiveIntensity: 0.22,
      roughness: 0.45,
      metalness: 0.2,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
    });
    this.p2DimMat = new THREE.MeshStandardMaterial({
      color: PALETTE.p2Base,
      emissive: PALETTE.p2Emissive,
      emissiveIntensity: 0.22,
      roughness: 0.45,
      metalness: 0.2,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
    });
    this.p1TrimMat = new THREE.MeshStandardMaterial({
      color: 0x93c5fd,
      roughness: 0.22,
      metalness: 0.88,
    });
    this.p2TrimMat = new THREE.MeshStandardMaterial({
      color: 0xd8b4fe,
      roughness: 0.22,
      metalness: 0.88,
    });
    this.p1RingMat = new THREE.MeshStandardMaterial({
      color: PALETTE.p1Emissive,
      emissive: PALETTE.p1Emissive,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.35,
    });
    this.p2RingMat = new THREE.MeshStandardMaterial({
      color: PALETTE.p2Emissive,
      emissive: PALETTE.p2Emissive,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.35,
    });

    this.contactShadowTex = this.createContactShadowTexture();
    this.basePlateTex = this.createBrushedSlateTexture();

    this.scene.add(
      this.boardRoot,
      this.latticeRoot,
      this.connectionsRoot,
      this.stonesRoot,
      this.labelsRoot,
      this.capturePreviewRoot,
      this.fxRoot
    );

    this.buildStageFloor();
    this.buildHoverVisuals();
    this.buildLastMoveMarker();
    this.bindEvents();
    this.buildBoard(5);
    this.setCameraPreset('iso', true);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
    this.requestRender();
  }

  public getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** 영상 녹화 합성 루프에서 즉시 프레임을 그릴 때 호출합니다. */
  public renderSync(): void {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  public setAutoOrbit(enabled: boolean): void {
    this.autoOrbitEnabled = enabled;
    this.controls.autoRotate = enabled && !this.isSoftwareGl;
    if (enabled) this.kickAnimation();
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0b1220, 0.95);
    hemi.position.set(0, 22, 0);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1dc, 2.25);
    key.position.set(11, 20, 10);
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0xa78bfa, 1.15);
    rim.position.set(-12, 10, -11);
    this.scene.add(rim);

    const fill = new THREE.DirectionalLight(0x38bdf8, 0.65);
    fill.position.set(8, 6, -12);
    this.scene.add(fill);
  }

  private buildStageFloor(): void {
    const floorGeo = new THREE.CircleGeometry(95, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0b1220,
      roughness: 0.88,
      metalness: 0.12,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = -0.02;
    this.scene.add(floor);
  }

  private createGoStoneGeometry(radialSegments: number): THREE.LatheGeometry {
    const pts: THREE.Vector2[] = [];
    const radius = 0.41;
    const halfH = 0.255;
    const steps = radialSegments >= 20 ? 12 : 8;
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * Math.PI - Math.PI / 2;
      const r = Math.max(0.0005, Math.cos(t) * radius);
      const y = Math.sin(t) * halfH;
      pts.push(new THREE.Vector2(r, y));
    }
    const geo = new THREE.LatheGeometry(pts, radialSegments);
    geo.computeVertexNormals();
    return geo;
  }

  private createContactShadowTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(2, 6, 23, 0.72)');
    grad.addColorStop(0.55, 'rgba(2, 6, 23, 0.34)');
    grad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBrushedSlateTexture(): THREE.CanvasTexture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#141e30';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.04)';
    ctx.lineWidth = 1;
    for (let y = 0; y < size; y += 2) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y + Math.sin(y * 0.25) * 0.8);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 3;
    ctx.strokeRect(18, 18, size - 36, size - 36);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    return tex;
  }

  private createCoordSprite(text: string, color: string, scaleFactor = 1): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.font = '600 34px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, 48, 34);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.56 * scaleFactor, 0.37 * scaleFactor, 1);
    this.disposableBoardAssets.push(tex, mat);
    return sprite;
  }

  private buildHoverVisuals(): void {
    this.ghostGroup = new THREE.Group();
    this.ghostBodyMat = new THREE.MeshPhysicalMaterial({
      color: PALETTE.p1Emissive,
      emissive: PALETTE.p1Emissive,
      emissiveIntensity: 0.5,
      roughness: 0.2,
      metalness: 0.1,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    const body = new THREE.Mesh(this.stoneBodyGeo, this.ghostBodyMat);
    this.ghostRingMat = new THREE.MeshBasicMaterial({
      color: PALETTE.p1Emissive,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.markerGeo, this.ghostRingMat);
    this.ghostGroup.add(body, ring);
    this.ghostGroup.visible = false;
    this.ghostGroup.renderOrder = 10;
    this.scene.add(this.ghostGroup);

    const beamGeo = new THREE.CylinderGeometry(0.032, 0.032, 1, 8);
    this.gravityBeamMat = new THREE.MeshBasicMaterial({
      color: PALETTE.p1Emissive,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    this.gravityBeam = new THREE.Mesh(beamGeo, this.gravityBeamMat);
    this.gravityBeam.visible = false;
    this.scene.add(this.gravityBeam);
  }

  private buildLastMoveMarker(): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.lastMoveMarker = new THREE.Mesh(this.markerGeo, mat);
    this.lastMoveMarker.visible = false;
    this.lastMoveMarker.renderOrder = 12;
    this.scene.add(this.lastMoveMarker);
  }

  public getWorldCoord(coord: Coord3D): THREE.Vector3 {
    const half = (this.boardSize - 1) / 2;
    return new THREE.Vector3(
      (coord.x - half) * this.spacing,
      this.baseElevation + coord.z * this.spacing,
      (coord.y - half) * this.spacing
    );
  }

  private getStoneScale(): number {
    if (this.boardSize >= 17) return 0.62;
    if (this.boardSize >= 13) return 0.68;
    if (this.boardSize >= 11) return 0.74;
    if (this.boardSize >= 9) return 0.78;
    if (this.boardSize === 7) return 0.86;
    return 1.0;
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
  }

  private buildStoneInstancePools(maxCells: number): void {
    this.clearGroup(this.stonesRoot);
    const make = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      renderOrder = 0
    ): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(geo, mat, maxCells);
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = renderOrder;
      this.stonesRoot.add(m);
      return m;
    };

    this.p1ActiveBody = make(this.stoneBodyGeo, this.p1BodyMat, 2);
    this.p2ActiveBody = make(this.stoneBodyGeo, this.p2BodyMat, 2);
    this.p1ActiveCollar = make(this.stoneCollarGeo, this.p1TrimMat, 3);
    this.p2ActiveCollar = make(this.stoneCollarGeo, this.p2TrimMat, 3);
    this.p1ActiveZenith = make(this.stoneZenithTopGeo, this.p1RingMat, 3);
    this.p2ActiveZenith = make(this.stoneZenithTopGeo, this.p2RingMat, 3);
    this.p1DimBody = make(this.stoneBodyGeo, this.p1DimMat, 1);
    this.p2DimBody = make(this.stoneBodyGeo, this.p2DimMat, 1);
  }

  private disposeCurrentBoardAssets(): void {
    this.clearGroup(this.boardRoot);
    this.clearGroup(this.latticeRoot);
    this.clearGroup(this.labelsRoot);
    this.clearGroup(this.connectionsRoot);
    this.clearGroup(this.capturePreviewRoot);
    this.clearGroup(this.stonesRoot);
    this.layerLines = [];
    this.verticalLines = null;
    this.layerNodes = [];
    this.hitMesh = null;
    this.hitIndexToCoord = [];
    this.slicePlaneGroup = null;
    this.dropAnim = null;
  }

  /**
   * 3 ~ 19 가변 크기에 맞춰 입방 보드, 격자, 좌표 라벨, InstancedMesh 풀을 재구성합니다.
   */
  public buildBoard(size: BoardSize): void {
    this.disposeCurrentBoardAssets();
    this.boardSize = size;

    // 19×19×19에서도 전체 볼륨이 일관된 물리 스케일(~11유닛)을 유지하도록 간격 자동 보정
    if (size === 3) this.spacing = 1.55;
    else if (size === 5) this.spacing = 1.18;
    else if (size === 7) this.spacing = 0.96;
    else if (size === 9) this.spacing = 0.82;
    else this.spacing = Math.max(0.56, 8.8 / (size - 1));

    // 대형 보드일수록 돌 기하 복잡도를 부드럽게 낮춰 60fps 유지
    const targetSegs = size >= 13 ? 16 : 24;
    const newGeo = this.createGoStoneGeometry(targetSegs);
    this.stoneBodyGeo.dispose();
    this.stoneBodyGeo = newGeo;
    if (this.ghostGroup?.children[0]) {
      (this.ghostGroup.children[0] as THREE.Mesh).geometry = newGeo;
    }

    this.buildStoneInstancePools(size * size * size);

    this.baseElevation = 0.78;
    const span = (size - 1) * this.spacing;
    const halfSpan = span / 2;
    const pad = Math.max(0.68, this.spacing * 0.92);
    const outerHalf = halfSpan + pad;
    const topY = this.baseElevation + span + 0.34;

    // 접지 그림자
    const shadowGeo = new THREE.PlaneGeometry(outerHalf * 2.95, outerHalf * 2.95);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: this.contactShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.95,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.position.y = 0.005;
    this.boardRoot.add(shadowPlane);

    // 베벨 팔각-사각 페데스탈 베이스
    const chamfer = Math.min(0.45, outerHalf * 0.14);
    const shape = new THREE.Shape();
    shape.moveTo(-outerHalf + chamfer, -outerHalf);
    shape.lineTo(outerHalf - chamfer, -outerHalf);
    shape.lineTo(outerHalf, -outerHalf + chamfer);
    shape.lineTo(outerHalf, outerHalf - chamfer);
    shape.lineTo(outerHalf - chamfer, outerHalf);
    shape.lineTo(-outerHalf + chamfer, outerHalf);
    shape.lineTo(-outerHalf, outerHalf - chamfer);
    shape.lineTo(-outerHalf, -outerHalf + chamfer);
    shape.closePath();

    const baseGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.24,
      bevelEnabled: true,
      bevelThickness: 0.07,
      bevelSize: 0.08,
      bevelSegments: 2,
    });
    baseGeo.rotateX(-Math.PI / 2);
    const baseMat = new THREE.MeshStandardMaterial({
      color: PALETTE.slateBase,
      map: this.basePlateTex,
      roughness: 0.56,
      metalness: 0.42,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    baseMesh.position.y = 0.07;
    this.boardRoot.add(baseMesh);

    // 인셋 슬레이트 상판
    const insetSize = span + this.spacing * 0.9;
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(insetSize, 0.04, insetSize),
      new THREE.MeshStandardMaterial({
        color: 0x101828,
        roughness: 0.72,
        metalness: 0.28,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    deck.position.y = 0.4;
    this.boardRoot.add(deck);

    // 네 모서리 파일런 기둥 + 네온 앵커 캡
    const pylonGeo = new THREE.CylinderGeometry(0.048, 0.058, topY - 0.36, 12);
    const pylonMat = new THREE.MeshStandardMaterial({
      color: PALETTE.frameMetal,
      roughness: 0.32,
      metalness: 0.85,
    });
    const capGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.075, 12);
    const capBlueMat = new THREE.MeshStandardMaterial({
      color: PALETTE.p1Emissive,
      emissive: PALETTE.p1Emissive,
      emissiveIntensity: 0.55,
      roughness: 0.25,
      metalness: 0.4,
    });
    const capPurpleMat = new THREE.MeshStandardMaterial({
      color: PALETTE.p2Emissive,
      emissive: PALETTE.p2Emissive,
      emissiveIntensity: 0.55,
      roughness: 0.25,
      metalness: 0.4,
    });
    const cornerOffset = halfSpan + this.spacing * 0.42;
    const corners: Array<[number, number, boolean]> = [
      [-cornerOffset, -cornerOffset, true],
      [cornerOffset, -cornerOffset, false],
      [cornerOffset, cornerOffset, true],
      [-cornerOffset, cornerOffset, false],
    ];
    for (const [cx, cz, isBlue] of corners) {
      const pylon = new THREE.Mesh(pylonGeo, pylonMat);
      pylon.position.set(cx, 0.36 + (topY - 0.36) / 2, cz);
      const footCap = new THREE.Mesh(capGeo, isBlue ? capBlueMat : capPurpleMat);
      footCap.position.set(cx, 0.42, cz);
      const topCap = new THREE.Mesh(capGeo, isBlue ? capBlueMat : capPurpleMat);
      topCap.position.set(cx, topY, cz);
      this.boardRoot.add(pylon, footCap, topCap);
    }

    const topFramePts = [
      new THREE.Vector3(-cornerOffset, topY, -cornerOffset),
      new THREE.Vector3(cornerOffset, topY, -cornerOffset),
      new THREE.Vector3(cornerOffset, topY, cornerOffset),
      new THREE.Vector3(-cornerOffset, topY, cornerOffset),
    ];
    const topFrame = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(topFramePts),
      new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.62 })
    );
    this.boardRoot.add(topFrame);

    // Z층별 수평 격자선 & 교차점 노드(InstancedMesh)
    const nodeRadius = size >= 15 ? 0.025 : size >= 11 ? 0.032 : size >= 9 ? 0.04 : 0.05;
    const nodeGeo = new THREE.SphereGeometry(nodeRadius, 6, 6);
    const drawAllNodes = size <= 11;

    for (let z = 0; z < size; z++) {
      const y = this.baseElevation + z * this.spacing;
      const linePositions: number[] = [];
      for (let i = 0; i < size; i++) {
        const offset = (i - (size - 1) / 2) * this.spacing;
        linePositions.push(-halfSpan, y, offset, halfSpan, y, offset);
        linePositions.push(offset, y, -halfSpan, offset, y, halfSpan);
      }
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
      const seg = new THREE.LineSegments(
        lineGeo,
        new THREE.LineBasicMaterial({
          color: z === 0 ? 0x38bdf8 : 0x475569,
          transparent: true,
          opacity: z === 0 ? 0.42 : size >= 13 ? 0.09 : 0.2,
        })
      );
      this.latticeRoot.add(seg);
      this.layerLines.push(seg);

      // 13 이상 대형 보드에서는 가독성과 성능을 위해 활성 슬라이스 층의 노드만 노출
      const nodeMat = new THREE.MeshBasicMaterial({
        color: z === 0 ? 0x7dd3fc : 0x64748b,
        transparent: true,
        opacity: drawAllNodes ? (z === 0 ? 0.65 : 0.34) : 0.0,
      });
      const inst = new THREE.InstancedMesh(nodeGeo, nodeMat, size * size);
      let idx = 0;
      for (let gy = 0; gy < size; gy++) {
        for (let gx = 0; gx < size; gx++) {
          _mat4.makeTranslation(
            (gx - (size - 1) / 2) * this.spacing,
            y,
            (gy - (size - 1) / 2) * this.spacing
          );
          inst.setMatrixAt(idx++, _mat4);
        }
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.visible = drawAllNodes || z === 0;
      this.latticeRoot.add(inst);
      this.layerNodes.push(inst);
    }

    // 수직 Z축 기둥선 (11 이상 대형 보드는 외곽선만 그려 시각적 혼잡 방지)
    const vPositions: number[] = [];
    const yMin = this.baseElevation;
    const yMax = this.baseElevation + span;
    const step = size >= 11 ? size - 1 : 1;
    for (let gy = 0; gy < size; gy += step) {
      for (let gx = 0; gx < size; gx += step) {
        const wx = (gx - (size - 1) / 2) * this.spacing;
        const wz = (gy - (size - 1) / 2) * this.spacing;
        vPositions.push(wx, yMin, wz, wx, yMax, wz);
      }
    }
    const vGeo = new THREE.BufferGeometry();
    vGeo.setAttribute('position', new THREE.Float32BufferAttribute(vPositions, 3));
    this.verticalLines = new THREE.LineSegments(
      vGeo,
      new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.24 })
    );
    this.latticeRoot.add(this.verticalLines);

    // Z축 슬라이스 강조 평면
    this.slicePlaneGroup = new THREE.Group();
    const sliceSize = span + this.spacing * 0.72;
    const spGeo = new THREE.PlaneGeometry(sliceSize, sliceSize);
    spGeo.rotateX(-Math.PI / 2);
    this.slicePlaneGroup.add(
      new THREE.Mesh(
        spGeo,
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.08,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      ),
      new THREE.LineSegments(
        new THREE.EdgesGeometry(spGeo),
        new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75 })
      )
    );
    this.slicePlaneGroup.visible = false;
    this.latticeRoot.add(this.slicePlaneGroup);

    // 좌표 라벨 (13 이상은 2칸 간격 표시로 가독성 확보)
    const labelStep = size >= 15 ? 3 : size >= 11 ? 2 : 1;
    const labelScale = size >= 13 ? 0.88 : 1;
    const labelMargin = cornerOffset + 0.36;
    for (let i = 0; i < size; i++) {
      if (i % labelStep !== 0 && i !== size - 1) continue;
      const offset = (i - (size - 1) / 2) * this.spacing;
      const colSprite = this.createCoordSprite(COLUMN_LABELS[i] ?? String(i + 1), '#7dd3fc', labelScale);
      colSprite.position.set(offset, 0.52, labelMargin);
      const rowSprite = this.createCoordSprite(String(i + 1), '#c4b5fd', labelScale);
      rowSprite.position.set(-labelMargin, 0.52, offset);
      const zSprite = this.createCoordSprite(`Z${i + 1}`, '#94a3b8', labelScale);
      zSprite.position.set(labelMargin + 0.08, this.baseElevation + i * this.spacing, -cornerOffset);
      this.labelsRoot.add(colSprite, rowSprite, zSprite);
    }

    this.rebuildHitMesh();
    this.applySlicerVisuals();
    this.setCameraPreset('iso', false);
    this.requestRender();
  }

  private rebuildHitMesh(): void {
    if (this.hitMesh) {
      this.scene.remove(this.hitMesh);
      this.hitMesh.dispose();
      this.hitMesh = null;
    }
    this.hitIndexToCoord = [];
    const size = this.boardSize;
    const coords: Coord3D[] = [];

    if (this.currentMode === 'gravity') {
      // 중력 모드는 (x, y) 열당 단일 프록시 구체만 생성 → 19×19에서도 361개로 초고속 레이캐스트
      const zProxy = this.sliceLayer === 'all' ? 0 : Math.min(this.sliceLayer, size - 1);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          coords.push({ x, y, z: zProxy });
        }
      }
    } else if (this.sliceLayer !== 'all') {
      const z = Math.min(Math.max(this.sliceLayer, 0), size - 1);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          coords.push({ x, y, z });
        }
      }
    } else {
      for (let z = 0; z < size; z++) {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            coords.push({ x, y, z });
          }
        }
      }
    }

    const inst = new THREE.InstancedMesh(this.hitSphereGeo, this.hitSphereMat, coords.length);
    inst.layers.set(1);
    const s = this.getStoneScale() * (this.currentMode === 'gravity' ? 1.25 : 1.08);
    _scale.set(s, s, s);
    _quat.identity();
    for (let i = 0; i < coords.length; i++) {
      const wp = this.getWorldCoord(coords[i]);
      _mat4.compose(wp, _quat, _scale);
      inst.setMatrixAt(i, _mat4);
      this.hitIndexToCoord.push(coords[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    this.scene.add(inst);
    this.hitMesh = inst;
  }

  public setMode(mode: GameMode): void {
    if (this.currentMode === mode) return;
    this.currentMode = mode;
    this.rebuildHitMesh();
    this.requestRender();
  }

  public setSliceLayer(layer: number | 'all'): void {
    this.sliceLayer = layer;
    if (layer !== 'all') {
      this.slicePlaneTargetY = this.baseElevation + layer * this.spacing;
      if (this.slicePlaneGroup && !this.slicePlaneGroup.visible) {
        this.slicePlaneY = this.slicePlaneTargetY;
      }
    }
    this.rebuildHitMesh();
    this.applySlicerVisuals();
    if (this.lastBoardRef) {
      this.syncBoard(this.lastBoardRef, [], false);
    }
    this.kickAnimation();
  }

  private applySlicerVisuals(): void {
    const isAll = this.sliceLayer === 'all';
    const activeZ = isAll ? -1 : this.sliceLayer;
    const isLarge = this.boardSize >= 13;

    this.layerLines.forEach((line, z) => {
      const mat = line.material as THREE.LineBasicMaterial;
      if (isAll) {
        mat.color.setHex(z === 0 ? 0x38bdf8 : 0x475569);
        mat.opacity = z === 0 ? 0.44 : isLarge ? 0.08 : 0.2;
      } else if (z === activeZ) {
        mat.color.setHex(0x38bdf8);
        mat.opacity = 0.88;
      } else {
        mat.color.setHex(0x334155);
        mat.opacity = 0.04;
      }
    });

    this.layerNodes.forEach((inst, z) => {
      const mat = inst.material as THREE.MeshBasicMaterial;
      if (isAll) {
        inst.visible = !isLarge || z === 0;
        mat.color.setHex(z === 0 ? 0x7dd3fc : 0x64748b);
        mat.opacity = z === 0 ? 0.65 : 0.34;
      } else if (z === activeZ) {
        inst.visible = true;
        mat.color.setHex(0x7dd3fc);
        mat.opacity = 0.92;
      } else {
        inst.visible = false;
      }
    });

    if (this.verticalLines) {
      (this.verticalLines.material as THREE.LineBasicMaterial).opacity = isAll ? 0.24 : 0.08;
    }

    if (this.slicePlaneGroup) {
      this.slicePlaneGroup.visible = !isAll;
      this.slicePlaneGroup.position.y = this.slicePlaneY;
    }
  }

  /**
   * InstancedMesh 버퍼를 한 번의 순회로 일괄 갱신합니다 (19×19×19에서도 초고속).
   */
  public syncBoard(
    board: BoardState,
    capturedCoords: Coord3D[] = [],
    dropFromTop = false
  ): void {
    this.lastBoardRef = board;
    const isAll = this.sliceLayer === 'all';
    const activeZ = isAll ? -1 : this.sliceLayer;
    const sScale = this.getStoneScale();
    const lastCoord = board.lastMove?.coord ?? null;

    let p1A = 0, p2A = 0, p1D = 0, p2D = 0;
    this.dropAnim = null;

    _quat.identity();
    _scale.set(sScale, sScale, sScale);

    const cells = board.cells;
    const total = board.totalCells;

    for (let idx = 0; idx < total; idx++) {
      const val = cells[idx];
      if (val === 0) continue;

      const c = board.fromIndex(idx);
      const isVisibleLayer = isAll || c.z === activeZ;
      const wp = this.getWorldCoord(c);

      const isLast =
        lastCoord !== null &&
        lastCoord.x === c.x &&
        lastCoord.y === c.y &&
        lastCoord.z === c.z;

      const startY =
        isLast && dropFromTop && isVisibleLayer
          ? wp.y + (board.size - c.z) * this.spacing + 1.0
          : wp.y;

      _pos.set(wp.x, startY, wp.z);
      _mat4.compose(_pos, _quat, _scale);

      if (val === 1) {
        if (isVisibleLayer) {
          if (isLast && dropFromTop) {
            this.dropAnim = {
              player: 1,
              coord: c,
              targetY: wp.y,
              currentY: startY,
              instanceIdx: p1A,
              active: true,
            };
          }
          this.p1ActiveBody?.setMatrixAt(p1A, _mat4);
          this.p1ActiveCollar?.setMatrixAt(p1A, _mat4);
          this.p1ActiveZenith?.setMatrixAt(p1A, _mat4);
          p1A++;
        } else {
          this.p1DimBody?.setMatrixAt(p1D++, _mat4);
        }
      } else {
        if (isVisibleLayer) {
          if (isLast && dropFromTop) {
            this.dropAnim = {
              player: 2,
              coord: c,
              targetY: wp.y,
              currentY: startY,
              instanceIdx: p2A,
              active: true,
            };
          }
          this.p2ActiveBody?.setMatrixAt(p2A, _mat4);
          this.p2ActiveCollar?.setMatrixAt(p2A, _mat4);
          this.p2ActiveZenith?.setMatrixAt(p2A, _mat4);
          p2A++;
        } else {
          this.p2DimBody?.setMatrixAt(p2D++, _mat4);
        }
      }
    }

    const commit = (mesh: THREE.InstancedMesh | null, count: number) => {
      if (!mesh) return;
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    };

    commit(this.p1ActiveBody, p1A);
    commit(this.p1ActiveCollar, p1A);
    commit(this.p1ActiveZenith, p1A);
    commit(this.p2ActiveBody, p2A);
    commit(this.p2ActiveCollar, p2A);
    commit(this.p2ActiveZenith, p2A);
    commit(this.p1DimBody, p1D);
    commit(this.p2DimBody, p2D);

    for (const c of capturedCoords) {
      this.spawnCaptureFx(c);
    }

    if (this.lastMoveMarker) {
      if (lastCoord) {
        this.lastMoveMarker.position.copy(this.getWorldCoord(lastCoord));
        this.lastMoveMarker.scale.setScalar(sScale);
        this.lastMoveMarker.visible = isAll || lastCoord.z === activeZ;
      } else {
        this.lastMoveMarker.visible = false;
      }
    }

    this.rebuildConnections(board);
    this.applySlicerVisuals();
    this.kickAnimation();
  }

  private rebuildConnections(board: BoardState): void {
    this.clearGroup(this.connectionsRoot);
    const p1Verts: number[] = [];
    const p2Verts: number[] = [];
    const isAll = this.sliceLayer === 'all';
    const activeZ = isAll ? -1 : this.sliceLayer;

    for (let z = 0; z < board.size; z++) {
      if (!isAll && z !== activeZ) continue;
      for (let y = 0; y < board.size; y++) {
        for (let x = 0; x < board.size; x++) {
          const val = board.get(x, y, z);
          if (val === 0) continue;
          const a = this.getWorldCoord({ x, y, z });
          const checks: Coord3D[] = [
            { x: x + 1, y, z },
            { x, y: y + 1, z },
            { x, y, z: z + 1 },
          ];
          for (const n of checks) {
            if (!board.isInBounds(n.x, n.y, n.z)) continue;
            if (!isAll && n.z !== activeZ) continue;
            if (board.get(n.x, n.y, n.z) === val) {
              const b = this.getWorldCoord(n);
              const arr = val === 1 ? p1Verts : p2Verts;
              arr.push(a.x, a.y, a.z, b.x, b.y, b.z);
            }
          }
        }
      }
    }

    if (p1Verts.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(p1Verts, 3));
      this.connectionsRoot.add(
        new THREE.LineSegments(
          geo,
          new THREE.LineBasicMaterial({ color: PALETTE.p1Emissive, transparent: true, opacity: 0.45 })
        )
      );
    }

    if (p2Verts.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(p2Verts, 3));
      this.connectionsRoot.add(
        new THREE.LineSegments(
          geo,
          new THREE.LineBasicMaterial({ color: PALETTE.p2Emissive, transparent: true, opacity: 0.45 })
        )
      );
    }
  }

  private spawnCaptureFx(coord: Coord3D): void {
    const mat = new THREE.MeshBasicMaterial({
      color: PALETTE.capture,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.captureRingGeo, mat);
    mesh.position.copy(this.getWorldCoord(coord));
    mesh.scale.setScalar(this.getStoneScale() * 0.7);
    this.fxRoot.add(mesh);
    this.captureFxList.push({ mesh, mat, elapsed: 0, duration: 0.55 });
  }

  public updateHoverPreview(
    inspection: MoveInspection | null,
    player: Player,
    mode: GameMode
  ): void {
    this.clearGroup(this.capturePreviewRoot);
    if (!this.ghostGroup || !this.ghostBodyMat || !this.ghostRingMat || !this.gravityBeam) return;

    if (!inspection) {
      this.ghostGroup.visible = false;
      this.gravityBeam.visible = false;
      this.requestRender();
      return;
    }

    const wp = this.getWorldCoord(inspection.target);
    const baseColor = !inspection.legal
      ? PALETTE.illegal
      : player === 1
      ? PALETTE.p1Emissive
      : PALETTE.p2Emissive;

    this.ghostBodyMat.color.setHex(baseColor);
    this.ghostBodyMat.emissive.setHex(baseColor);
    this.ghostBodyMat.opacity = inspection.legal ? 0.52 : 0.34;
    this.ghostRingMat.color.setHex(baseColor);
    this.ghostGroup.position.copy(wp);
    this.ghostGroup.scale.setScalar(this.getStoneScale());
    this.ghostGroup.visible = true;

    if (mode === 'gravity') {
      const topY = this.baseElevation + (this.boardSize - 1) * this.spacing + 0.35;
      const beamH = Math.max(0.1, topY - wp.y);
      this.gravityBeam.scale.set(1, beamH, 1);
      this.gravityBeam.position.set(wp.x, wp.y + beamH / 2, wp.z);
      this.gravityBeamMat?.color.setHex(baseColor);
      this.gravityBeam.visible = true;
    } else {
      this.gravityBeam.visible = false;
    }

    if (inspection.legal && inspection.captures.length > 0) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: PALETTE.capture,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      for (const c of inspection.captures) {
        const ring = new THREE.Mesh(this.captureRingGeo, ringMat);
        ring.position.copy(this.getWorldCoord(c));
        ring.scale.setScalar(this.getStoneScale());
        this.capturePreviewRoot.add(ring);
      }
    }

    this.requestRender();
  }

  public setCameraPreset(preset: CameraPreset, instant = false): void {
    const span = (this.boardSize - 1) * this.spacing;
    const centerY = this.baseElevation + span * 0.44;
    const dist = Math.max(8.4, span * 1.95 + 3.4);
    const goalTarget = new THREE.Vector3(0, centerY, 0);
    let goalPos = new THREE.Vector3(dist * 0.72, centerY + dist * 0.62, dist * 0.82);

    if (preset === 'top') {
      goalPos = new THREE.Vector3(0, centerY + dist * 1.25, 0.01);
    } else if (preset === 'side') {
      goalPos = new THREE.Vector3(dist * 1.15, centerY + 0.35, 0.01);
    }

    if (instant || this.isSoftwareGl) {
      this.camera.position.copy(goalPos);
      this.controls.target.copy(goalTarget);
      this.controls.update();
      this.camGoalPos = null;
      this.camGoalTarget = null;
      this.requestRender();
    } else {
      this.camGoalPos = goalPos;
      this.camGoalTarget = goalTarget;
      this.kickAnimation();
    }
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    window.addEventListener('resize', this.onResize);
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('pointerleave', this.onPointerLeave);
    dom.addEventListener('webglcontextlost', this.onContextLost);
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
  };

  private onResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.requestRender();
  };

  private updatePointerNdc(event: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private pickCoord(): Coord3D | null {
    if (!this.hitMesh) return null;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.hitMesh, false);
    if (hits.length === 0) return null;
    const instanceId = hits[0].instanceId;
    if (instanceId === undefined) return null;
    return this.hitIndexToCoord[instanceId] ?? null;
  }

  private onPointerDown = (event: PointerEvent): void => {
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
    this.isPointerDragging = false;
  };

  private onPointerMove = (event: PointerEvent): void => {
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    if (Math.hypot(dx, dy) > 5) this.isPointerDragging = true;

    const now = performance.now();
    if (now - this.lastRaycastTime < 30) return;
    this.lastRaycastTime = now;

    this.updatePointerNdc(event);
    const coord = this.pickCoord();
    const prev = this.currentHoverCoord;
    const changed =
      (coord === null && prev !== null) ||
      (coord !== null && prev === null) ||
      (coord !== null &&
        prev !== null &&
        (coord.x !== prev.x || coord.y !== prev.y || coord.z !== prev.z));

    if (changed) {
      this.currentHoverCoord = coord;
      this.renderer.domElement.style.cursor = coord ? 'pointer' : 'grab';
      this.callbacks.onHoverChange(coord);
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (event.button !== 0 || this.isPointerDragging) return;
    this.updatePointerNdc(event);
    const coord = this.pickCoord();
    if (coord) this.callbacks.onCellClick(coord);
  };

  private onPointerLeave = (): void => {
    if (this.currentHoverCoord !== null) {
      this.currentHoverCoord = null;
      this.renderer.domElement.style.cursor = 'grab';
      this.callbacks.onHoverChange(null);
    }
  };

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || !gl.fenceSync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) this.frameId = window.setTimeout(poll, 5);
      else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private kickAnimation(): void {
    if (this.isAnimating) return;
    this.isAnimating = true;
    this.clock.getDelta();
    this.requestRender();
  }

  private advanceAnimations(dt: number): boolean {
    let stillMoving = this.autoOrbitEnabled && !this.isSoftwareGl;
    const clampedDt = Math.min(dt, 0.06);

    if (this.camGoalPos && this.camGoalTarget) {
      this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, this.camGoalPos.x, 7.5, clampedDt);
      this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, this.camGoalPos.y, 7.5, clampedDt);
      this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, this.camGoalPos.z, 7.5, clampedDt);
      this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, this.camGoalTarget.x, 7.5, clampedDt);
      this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, this.camGoalTarget.y, 7.5, clampedDt);
      this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, this.camGoalTarget.z, 7.5, clampedDt);
      if (
        this.camera.position.distanceTo(this.camGoalPos) < 0.02 &&
        this.controls.target.distanceTo(this.camGoalTarget) < 0.02
      ) {
        this.camera.position.copy(this.camGoalPos);
        this.controls.target.copy(this.camGoalTarget);
        this.camGoalPos = null;
        this.camGoalTarget = null;
      } else {
        stillMoving = true;
      }
    }

    if (this.slicePlaneGroup && this.slicePlaneGroup.visible) {
      const nextY = THREE.MathUtils.damp(this.slicePlaneY, this.slicePlaneTargetY, 12, clampedDt);
      if (Math.abs(nextY - this.slicePlaneTargetY) > 0.004) {
        this.slicePlaneY = nextY;
        stillMoving = true;
      } else {
        this.slicePlaneY = this.slicePlaneTargetY;
      }
      this.slicePlaneGroup.position.y = this.slicePlaneY;
    }

    if (this.dropAnim?.active) {
      const da = this.dropAnim;
      da.currentY = THREE.MathUtils.damp(da.currentY, da.targetY, 15, clampedDt);
      if (Math.abs(da.currentY - da.targetY) < 0.006) {
        da.currentY = da.targetY;
        da.active = false;
      } else {
        stillMoving = true;
      }
      const wp = this.getWorldCoord(da.coord);
      const sScale = this.getStoneScale();
      _pos.set(wp.x, da.currentY, wp.z);
      _quat.identity();
      _scale.set(sScale, sScale, sScale);
      _mat4.compose(_pos, _quat, _scale);
      if (da.player === 1) {
        this.p1ActiveBody?.setMatrixAt(da.instanceIdx, _mat4);
        this.p1ActiveCollar?.setMatrixAt(da.instanceIdx, _mat4);
        this.p1ActiveZenith?.setMatrixAt(da.instanceIdx, _mat4);
        if (this.p1ActiveBody) this.p1ActiveBody.instanceMatrix.needsUpdate = true;
        if (this.p1ActiveCollar) this.p1ActiveCollar.instanceMatrix.needsUpdate = true;
        if (this.p1ActiveZenith) this.p1ActiveZenith.instanceMatrix.needsUpdate = true;
      } else {
        this.p2ActiveBody?.setMatrixAt(da.instanceIdx, _mat4);
        this.p2ActiveCollar?.setMatrixAt(da.instanceIdx, _mat4);
        this.p2ActiveZenith?.setMatrixAt(da.instanceIdx, _mat4);
        if (this.p2ActiveBody) this.p2ActiveBody.instanceMatrix.needsUpdate = true;
        if (this.p2ActiveCollar) this.p2ActiveCollar.instanceMatrix.needsUpdate = true;
        if (this.p2ActiveZenith) this.p2ActiveZenith.instanceMatrix.needsUpdate = true;
      }
    }

    const nextFx: CaptureFx[] = [];
    for (const fx of this.captureFxList) {
      fx.elapsed += clampedDt;
      const p = fx.elapsed / fx.duration;
      if (p < 1) {
        fx.mesh.scale.setScalar(this.getStoneScale() * (0.7 + p * 1.45));
        fx.mat.opacity = (1 - p) * 0.92;
        nextFx.push(fx);
        stillMoving = true;
      } else {
        this.fxRoot.remove(fx.mesh);
        fx.mat.dispose();
      }
    }
    this.captureFxList = nextFx;

    return stillMoving;
  }

  public requestRender(): void {
    if (this.disposed) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    this.frameId = requestAnimationFrame(() => {
      if (this.disposed) return;
      this.renderDirty = false;
      const dt = this.clock.getDelta();
      const moreAnim = this.advanceAnimations(dt);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);

      const done = () => {
        this.renderBusy = false;
        if (moreAnim) this.requestRender();
        else {
          this.isAnimating = false;
          if (this.renderDirty) this.requestRender();
        }
      };

      if (this.isSoftwareGl) this.afterDraw(done);
      else done();
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);

    const dom = this.renderer.domElement;
    window.removeEventListener('resize', this.onResize);
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('pointerleave', this.onPointerLeave);
    dom.removeEventListener('webglcontextlost', this.onContextLost);

    this.disposeCurrentBoardAssets();
    this.stoneBodyGeo.dispose();
    this.stoneCollarGeo.dispose();
    this.stoneZenithTopGeo.dispose();
    this.markerGeo.dispose();
    this.captureRingGeo.dispose();
    this.hitSphereGeo.dispose();
    this.hitSphereMat.dispose();
    this.p1BodyMat.dispose();
    this.p2BodyMat.dispose();
    this.p1DimMat.dispose();
    this.p2DimMat.dispose();
    this.p1TrimMat.dispose();
    this.p2TrimMat.dispose();
    this.p1RingMat.dispose();
    this.p2RingMat.dispose();
    this.contactShadowTex.dispose();
    this.basePlateTex.dispose();
    for (const a of this.disposableBoardAssets) a.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) this.container.removeChild(dom);
  }
}
