/**
 * MatchRecorder — 대국 진행 영상을 브라우저에서 직접 촬영(녹화)하고 .webm 파일로 저장합니다.
 *
 * [기능]
 * - WebGL 캔버스 스트림과 선택적 대국 오버레이 HUD(플레이어명, 포획 수, 수순, 시간, 격자 규격)를
 *   오프스크린 합성 캔버스에 실시간으로 그려 깔끔한 중계형 영상을 생성합니다.
 * - 일시정지 / 재개 / 정지 / 마이크 해설 음성 포함 옵션 / 즉시 PNG 스크린샷 저장 지원.
 */

import { GameUIState, RecordedClip, RecorderState } from './types';

function pickSupportedMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  if (typeof MediaRecorder === 'undefined') return '';
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export class MatchRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private compositeCanvas: HTMLCanvasElement | null = null;
  private compositeCtx: CanvasRenderingContext2D | null = null;
  private rafId = 0;
  private timerId = 0;
  private micStream: MediaStream | null = null;
  private outputStream: MediaStream | null = null;
  private startTs = 0;
  private pausedAccumMs = 0;
  private pauseStartTs = 0;

  private readonly getSourceCanvas: () => HTMLCanvasElement | null;
  private readonly getStateSnapshot: () => GameUIState;
  private readonly renderNow: () => void;
  private readonly onStateChange: (state: RecorderState) => void;
  private readonly onClipReady: (clip: RecordedClip) => void;
  private readonly onError: (msg: string) => void;

  public state: RecorderState = {
    status: 'idle',
    elapsedMs: 0,
    includeHud: true,
    includeMic: false,
    autoOrbit: false,
    mimeType: pickSupportedMimeType(),
  };

  constructor(options: {
    getSourceCanvas: () => HTMLCanvasElement | null;
    getStateSnapshot: () => GameUIState;
    renderNow: () => void;
    onStateChange: (state: RecorderState) => void;
    onClipReady: (clip: RecordedClip) => void;
    onError: (msg: string) => void;
  }) {
    this.getSourceCanvas = options.getSourceCanvas;
    this.getStateSnapshot = options.getStateSnapshot;
    this.renderNow = options.renderNow;
    this.onStateChange = options.onStateChange;
    this.onClipReady = options.onClipReady;
    this.onError = options.onError;
  }

  public setOptions(opts: Partial<Pick<RecorderState, 'includeHud' | 'includeMic' | 'autoOrbit'>>): void {
    this.state = { ...this.state, ...opts };
    this.onStateChange({ ...this.state });
  }

  private drawCompositeFrame(): void {
    const src = this.getSourceCanvas();
    const canvas = this.compositeCanvas;
    const ctx = this.compositeCtx;
    if (!src || !canvas || !ctx) return;

    this.renderNow();
    const w = canvas.width;
    const h = canvas.height;
    ctx.drawImage(src, 0, 0, w, h);

    if (!this.state.includeHud) return;

    const snap = this.getStateSnapshot();
    const pad = Math.round(w * 0.018);

    // 상단 중계 워터마크 바
    const barH = Math.max(44, Math.round(h * 0.068));
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.fillRect(0, 0, w, barH);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, barH);
    ctx.lineTo(w, barH);
    ctx.stroke();

    ctx.textBaseline = 'middle';
    const fontSize = Math.max(13, Math.round(barH * 0.34));
    ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", "Noto Sans KR", sans-serif`;
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'left';
    ctx.fillText(
      `CubicGo 3D · ${snap.size}×${snap.size}×${snap.size} · ${snap.mode === 'gravity' ? '중력 바둑' : '자유 착수'}`,
      pad,
      barH / 2
    );

    // 우측 P1 vs P2 점수판
    ctx.textAlign = 'right';
    ctx.font = `600 ${fontSize}px "JetBrains Mono", "Noto Sans KR", monospace`;
    ctx.fillStyle = '#7dd3fc';
    const p1Text = `${snap.match.playerNames[1]} (${snap.captures[1]})`;
    const p2Text = `${snap.match.playerNames[2]} (${snap.captures[2]})`;
    const rightInfo = `${p1Text}  vs  ${p2Text}  ·  ${snap.moveCount}수  ·  REC ${formatDuration(this.getElapsedMs())}`;
    ctx.fillText(rightInfo, w - pad, barH / 2);

    // 하단 최근 착수 안내 바
    if (snap.lastMove) {
      const botH = Math.max(30, Math.round(h * 0.044));
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.fillRect(0, h - botH, w, botH);
      ctx.textAlign = 'center';
      ctx.font = `500 ${Math.max(12, Math.round(botH * 0.42))}px "JetBrains Mono", "Noto Sans KR", monospace`;
      ctx.fillStyle = snap.lastMove.player === 1 ? '#7dd3fc' : '#c4b5fd';
      const who = snap.lastMove.playerName || snap.match.playerNames[snap.lastMove.player];
      const desc = snap.lastMove.coord
        ? `${snap.lastMove.moveNumber}수 · ${who} (${snap.lastMove.coord.x + 1}, ${snap.lastMove.coord.y + 1}, Z${snap.lastMove.coord.z + 1})`
        : `${snap.lastMove.moveNumber}수 · ${who} 패스`;
      ctx.fillText(desc, w / 2, h - botH / 2);
    }
  }

  private getElapsedMs(): number {
    if (this.state.status === 'idle') return 0;
    if (this.state.status === 'paused') {
      return this.pauseStartTs - this.startTs - this.pausedAccumMs;
    }
    return Date.now() - this.startTs - this.pausedAccumMs;
  }

  private loopComposite = (): void => {
    if (this.state.status === 'idle') return;
    if (this.state.status === 'recording') {
      this.drawCompositeFrame();
    }
    this.rafId = requestAnimationFrame(this.loopComposite);
  };

  public async start(): Promise<boolean> {
    if (this.state.status !== 'idle') return false;
    const src = this.getSourceCanvas();
    if (!src) {
      this.onError('녹화할 3D 캔버스를 찾지 못했습니다.');
      return false;
    }
    if (typeof MediaRecorder === 'undefined' || !src.captureStream) {
      this.onError('이 브라우저는 영상 녹화(MediaRecorder)를 지원하지 않습니다.');
      return false;
    }

    const w = Math.max(640, src.width || src.clientWidth || 1280);
    const h = Math.max(360, src.height || src.clientHeight || 720);
    this.compositeCanvas = document.createElement('canvas');
    this.compositeCanvas.width = Math.min(1920, w);
    this.compositeCanvas.height = Math.min(1080, h);
    this.compositeCtx = this.compositeCanvas.getContext('2d');

    const canvasStream = this.compositeCanvas.captureStream(30);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    if (this.state.includeMic && navigator.mediaDevices?.getUserMedia) {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        tracks.push(...this.micStream.getAudioTracks());
      } catch {
        this.onError('마이크 권한을 얻지 못해 영상만 녹화합니다.');
      }
    }

    this.outputStream = new MediaStream(tracks);
    const mimeType = pickSupportedMimeType();

    try {
      this.mediaRecorder = new MediaRecorder(
        this.outputStream,
        mimeType ? { mimeType, videoBitsPerSecond: 4_000_000 } : undefined
      );
    } catch {
      this.mediaRecorder = new MediaRecorder(this.outputStream);
    }

    this.chunks = [];
    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };
    this.mediaRecorder.onstop = () => {
      const finalMime = this.mediaRecorder?.mimeType || mimeType || 'video/webm';
      const blob = new Blob(this.chunks, { type: finalMime });
      const url = URL.createObjectURL(blob);
      const ext = finalMime.includes('mp4') ? 'mp4' : 'webm';
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const snap = this.getStateSnapshot();
      const clip: RecordedClip = {
        url,
        blob,
        sizeBytes: blob.size,
        durationMs: this.state.elapsedMs,
        mimeType: finalMime,
        filename: `cubicgo-${snap.size}x${snap.size}x${snap.size}-${stamp}.${ext}`,
      };
      this.cleanupStreams();
      this.state = { ...this.state, status: 'idle', elapsedMs: 0 };
      this.onStateChange({ ...this.state });
      this.onClipReady(clip);
    };

    this.startTs = Date.now();
    this.pausedAccumMs = 0;
    this.state = { ...this.state, status: 'recording', elapsedMs: 0, mimeType };
    this.drawCompositeFrame();
    this.mediaRecorder.start(250);
    this.rafId = requestAnimationFrame(this.loopComposite);
    this.timerId = window.setInterval(() => {
      this.state = { ...this.state, elapsedMs: this.getElapsedMs() };
      this.onStateChange({ ...this.state });
    }, 250);

    this.onStateChange({ ...this.state });
    return true;
  }

  public togglePause(): void {
    if (!this.mediaRecorder) return;
    if (this.state.status === 'recording' && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.pause();
      this.pauseStartTs = Date.now();
      this.state = { ...this.state, status: 'paused' };
      this.onStateChange({ ...this.state });
    } else if (this.state.status === 'paused' && this.mediaRecorder.state === 'paused') {
      this.pausedAccumMs += Date.now() - this.pauseStartTs;
      this.mediaRecorder.resume();
      this.state = { ...this.state, status: 'recording' };
      this.onStateChange({ ...this.state });
    }
  }

  public stop(): void {
    if (this.state.status === 'idle') return;
    this.state = { ...this.state, elapsedMs: this.getElapsedMs() };
    cancelAnimationFrame(this.rafId);
    window.clearInterval(this.timerId);
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    } else {
      this.cleanupStreams();
      this.state = { ...this.state, status: 'idle', elapsedMs: 0 };
      this.onStateChange({ ...this.state });
    }
  }

  /** 현재 3D 장면을 PNG 스크린샷으로 즉시 저장합니다. */
  public takeScreenshot(): void {
    const src = this.getSourceCanvas();
    if (!src) return;
    this.renderNow();

    const w = src.width || src.clientWidth || 1280;
    const h = src.height || src.clientHeight || 720;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(src, 0, 0, w, h);

    c.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const snap = this.getStateSnapshot();
      a.href = url;
      a.download = `cubicgo-${snap.size}x${snap.size}x${snap.size}-${Date.now()}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 'image/png');
  }

  private cleanupStreams(): void {
    cancelAnimationFrame(this.rafId);
    window.clearInterval(this.timerId);
    this.outputStream?.getTracks().forEach((t) => t.stop());
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.outputStream = null;
    this.micStream = null;
    this.compositeCanvas = null;
    this.compositeCtx = null;
    this.mediaRecorder = null;
  }

  public dispose(): void {
    if (this.state.status !== 'idle') {
      this.stop();
    }
    this.cleanupStreams();
  }
}
