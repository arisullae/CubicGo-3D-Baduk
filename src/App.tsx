import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Compass,
  Flag,
  HelpCircle,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Square,
  Undo2,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { GameController } from './engine/GameController';
import { BOARD_SIZES, BoardSize, GameUIState, formatCoordLabel } from './engine/types';
import { ClipModal } from './components/ClipModal';
import { MatchModal, MatchModalTab } from './components/MatchModal';
import { RulesModal } from './components/RulesModal';
import { SourceModal } from './components/SourceModal';

const INITIAL_UI: GameUIState = {
  size: 5,
  mode: 'free',
  match: {
    matchType: 'local',
    playerNames: { 1: 'Player 1', 2: 'Player 2' },
    localSeat: 1,
    aiSeat: 2,
    aiDifficulty: 'medium',
    roomCode: null,
    turnClockSeconds: 0,
  },
  peers: [],
  currentPlayer: 1,
  captures: { 1: 0, 2: 0 },
  moveCount: 0,
  lastMove: null,
  history: [],
  consecutivePasses: 0,
  gameOver: false,
  score: null,
  canUndo: false,
  sliceLayer: 'all',
  clocks: { 1: 0, 2: 0 },
  hoveredInfo: null,
  statusMessage: null,
  soundEnabled: true,
  isAIThinking: false,
  recorder: {
    status: 'idle',
    elapsedMs: 0,
    includeHud: true,
    includeMic: false,
    autoOrbit: false,
    mimeType: '',
  },
  recordedClip: null,
  replay: null,
};

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function formatRecTime(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const r = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<GameController | null>(null);

  const [ui, setUi] = useState<GameUIState>(INITIAL_UI);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [matchOpen, setMatchOpen] = useState(false);
  const [matchInitialTab, setMatchInitialTab] = useState<MatchModalTab | undefined>(undefined);
  const [recMenuOpen, setRecMenuOpen] = useState(false);
  const [scoreDismissed, setScoreDismissed] = useState(false);

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;
    const ctrl = new GameController(mount, (next) => setUi(next));
    controllerRef.current = ctrl;

    const handleKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);

    return () => {
      window.removeEventListener('keydown', handleKey);
      ctrl.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ui.gameOver) setScoreDismissed(false);
  }, [ui.gameOver]);

  const handleSizeChange = (size: BoardSize) => controllerRef.current?.setBoardSize(size);
  const handleModeChange = (mode: 'free' | 'gravity') => controllerRef.current?.setMode(mode);
  const handleToggleAllSlice = () => {
    if (!controllerRef.current) return;
    controllerRef.current.setSliceLayer(ui.sliceLayer === 'all' ? 0 : 'all');
  };
  const handleSliceSlider = (val: number) => controllerRef.current?.setSliceLayer(val - 1);

  const renderStatusText = () => {
    if (ui.statusMessage) return ui.statusMessage;
    if (ui.isAIThinking) return `${ui.match.playerNames[ui.currentPlayer]} 수읽기 중...`;
    if (ui.hoveredInfo) {
      if (ui.hoveredInfo.existingOwner) {
        return `${ui.hoveredInfo.label} · ${ui.match.playerNames[ui.hoveredInfo.existingOwner]} 돌 (연결 ${ui.hoveredInfo.groupSize} · 활로 ${ui.hoveredInfo.liberties})`;
      }
      if (!ui.hoveredInfo.legal) {
        return `${ui.hoveredInfo.label} — ${ui.hoveredInfo.reason ?? '착수 불가'}`;
      }
      const cap = ui.hoveredInfo.captures > 0 ? ` · 포획 예정 ${ui.hoveredInfo.captures}개` : '';
      return `${ui.hoveredInfo.label} · 예상 활로 ${ui.hoveredInfo.liberties}${cap}`;
    }
    if (ui.lastMove) {
      const who = ui.lastMove.playerName || ui.match.playerNames[ui.lastMove.player];
      if (!ui.lastMove.coord) return `직전 수: ${who} 패스`;
      return `직전 수: ${who} (${formatCoordLabel(ui.lastMove.coord)})`;
    }
    return '교차점에 마우스를 올려 좌표를 확인하고 클릭하세요 · 드래그 회전 · 휠 확대/축소';
  };

  const matchLabel =
    ui.match.matchType === 'room' && ui.match.roomCode
      ? `방 ${ui.match.roomCode}`
      : ui.match.matchType === 'ai'
      ? 'AI 대국'
      : '대국 참여';

  const isRecording = ui.recorder.status !== 'idle';

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0f172a] text-slate-100 select-none">
      {/* Three.js WebGL 전용 격리 컨테이너 */}
      <div ref={canvasMountRef} className="fixed inset-0 z-0" />

      {/* 상단 미니멀 헤더 및 턴/포획/녹화 바 */}
      <header className="fixed top-0 left-0 right-0 z-20 px-4 py-3 sm:px-6 flex items-center justify-between gap-3 pointer-events-none">
        <div className="pointer-events-auto flex items-baseline gap-2.5 min-w-0">
          <h1 className="font-display text-lg sm:text-xl font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            CubicGo 3D
          </h1>
          <span className="hidden lg:inline text-xs text-slate-400 font-mono-num whitespace-nowrap shrink-0">
            {ui.size}×{ui.size}×{ui.size} · {ui.mode === 'gravity' ? '중력' : '자유'}
          </span>
        </div>

        {/* 현재 턴 / 잡은 돌 / 제한 시간 대시보드 */}
        <div
          className="pointer-events-auto flex items-center gap-3 sm:gap-4 px-3.5 py-2 rounded-xl border border-slate-700/60 shrink-0"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
        >
          <div
            className={`flex items-center gap-1.5 pb-0.5 border-b-2 transition-colors ${
              ui.currentPlayer === 1 && !ui.gameOver ? 'border-sky-400' : 'border-transparent'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-sky-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-medium text-sky-300 max-w-[78px] truncate whitespace-nowrap">
              {ui.match.playerNames[1]}
            </span>
            <span className="font-mono-num text-xs text-slate-300 whitespace-nowrap">
              {ui.captures[1]}
            </span>
            {ui.match.turnClockSeconds > 0 && (
              <span className="font-mono-num text-[11px] text-slate-400 whitespace-nowrap">
                {formatClock(ui.clocks[1])}
              </span>
            )}
          </div>

          <span className="text-slate-600 text-xs" aria-hidden="true">/</span>

          <div
            className={`flex items-center gap-1.5 pb-0.5 border-b-2 transition-colors ${
              ui.currentPlayer === 2 && !ui.gameOver ? 'border-violet-400' : 'border-transparent'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-violet-400 shrink-0" aria-hidden="true" />
            <span className="text-xs font-medium text-violet-300 max-w-[78px] truncate whitespace-nowrap">
              {ui.match.playerNames[2]}
            </span>
            <span className="font-mono-num text-xs text-slate-300 whitespace-nowrap">
              {ui.captures[2]}
            </span>
            {ui.match.turnClockSeconds > 0 && (
              <span className="font-mono-num text-[11px] text-slate-400 whitespace-nowrap">
                {formatClock(ui.clocks[2])}
              </span>
            )}
          </div>

          <span className="hidden sm:inline text-slate-600 text-xs" aria-hidden="true">·</span>
          <span className="hidden sm:inline font-mono-num text-xs text-slate-400 whitespace-nowrap">
            {ui.moveCount}수
          </span>
        </div>

        {/* 우측 액션: 대국 참여 / 예시 기보 / 영상 촬영 / 단일 HTML / 규칙 */}
        <div className="pointer-events-auto flex items-center gap-1.5 shrink-0 relative">
          <button
            type="button"
            onClick={() => {
              setMatchInitialTab(undefined);
              setMatchOpen(true);
            }}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              ui.match.matchType === 'room'
                ? 'border-violet-400/50 text-violet-200'
                : 'border-slate-700/70 text-slate-200 hover:border-sky-400/50'
            }`}
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
          >
            <Users className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{matchLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMatchInitialTab('history');
              setMatchOpen(true);
            }}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              ui.replay
                ? 'border-sky-400/60 text-sky-300'
                : 'border-slate-700/70 text-slate-200 hover:border-sky-400/50'
            }`}
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
            title="9×9×9 · 19×19×19 AI 예시 기보 및 수순"
          >
            <BookOpen className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden md:inline">예시 기보</span>
          </button>

          {/* 영상 녹화 제어 버튼 */}
          {!isRecording ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setRecMenuOpen((v) => !v)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-700/70 text-slate-200 hover:border-rose-400/60 hover:text-rose-200 transition-colors whitespace-nowrap shrink-0"
                style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
                title="대국 영상 촬영"
              >
                <Video className="w-3.5 h-3.5 text-rose-400" />
                <span className="hidden sm:inline">영상 촬영</span>
              </button>

              {recMenuOpen && (
                <div
                  className="absolute right-0 mt-2 w-60 rounded-xl border border-slate-700/80 p-3.5 text-xs space-y-2.5 z-30"
                  style={{ backgroundColor: '#0f172a' }}
                >
                  <div className="font-medium text-slate-100 pb-1.5 border-b border-slate-800">
                    대국 영상 촬영 설정
                  </div>
                  <label className="flex items-center justify-between gap-2 text-slate-300 cursor-pointer">
                    <span>중계 점수판 오버레이 포함</span>
                    <input
                      type="checkbox"
                      checked={ui.recorder.includeHud}
                      onChange={(e) =>
                        controllerRef.current?.recorder.setOptions({ includeHud: e.target.checked })
                      }
                      className="accent-sky-400"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 text-slate-300 cursor-pointer">
                    <span>마이크 해설 음성 포함</span>
                    <input
                      type="checkbox"
                      checked={ui.recorder.includeMic}
                      onChange={(e) =>
                        controllerRef.current?.recorder.setOptions({ includeMic: e.target.checked })
                      }
                      className="accent-sky-400"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 text-slate-300 cursor-pointer">
                    <span>촬영 중 보드 자동 회전</span>
                    <input
                      type="checkbox"
                      checked={ui.recorder.autoOrbit}
                      onChange={(e) =>
                        controllerRef.current?.recorder.setOptions({ autoOrbit: e.target.checked })
                      }
                      className="accent-sky-400"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setRecMenuOpen(false);
                      controllerRef.current?.recorder.start();
                    }}
                    className="w-full py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-medium transition-colors"
                  >
                    촬영 시작
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-rose-500/50"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.92)' }}
            >
              <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" aria-hidden="true" />
              <span className="font-mono-num text-xs text-rose-200 whitespace-nowrap">
                {formatRecTime(ui.recorder.elapsedMs)}
              </span>
              <button
                type="button"
                onClick={() => controllerRef.current?.recorder.togglePause()}
                className="p-1 rounded hover:bg-slate-800 text-slate-200"
                title={ui.recorder.status === 'paused' ? '촬영 재개' : '일시정지'}
                aria-label={ui.recorder.status === 'paused' ? '촬영 재개' : '일시정지'}
              >
                {ui.recorder.status === 'paused' ? (
                  <Play className="w-3.5 h-3.5" />
                ) : (
                  <Pause className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => controllerRef.current?.recorder.stop()}
                className="p-1 rounded hover:bg-slate-800 text-rose-400"
                title="촬영 정지 및 미리보기"
                aria-label="촬영 정지"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setSourceOpen(true)}
            className="hidden md:flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-300 hover:text-sky-200 rounded-lg border border-sky-400/35 hover:border-sky-400/60 transition-colors whitespace-nowrap shrink-0"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>HTML</span>
          </button>

          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="p-1.5 text-slate-200 hover:text-white rounded-lg border border-slate-700/70 transition-colors shrink-0"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
            title="규칙 안내"
            aria-label="규칙 안내"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* 하단 중앙 접이식 통합 컨트롤 독 */}
      <div
        className="fixed bottom-4 left-1/2 z-20 flex flex-col items-center gap-1.5 transition-transform duration-200"
        style={{
          width: 'min(1040px, 96vw)',
          transform: dockCollapsed
            ? 'translate(-50%, calc(100% - 28px))'
            : 'translate(-50%, 0)',
          transitionTimingFunction: 'cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        {/* 9×9×9 예시 기보 재생 컨트롤 바 */}
        {ui.replay && (
          <div
            className="w-full max-w-2xl px-3.5 py-2 rounded-xl border border-sky-400/45 flex flex-wrap items-center justify-between gap-2 text-xs"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.94)' }}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-medium text-sky-300 truncate max-w-[160px] sm:max-w-[220px]">
                {ui.replay.title}
              </span>
              <span className="font-mono-num text-slate-300 whitespace-nowrap">
                {ui.replay.currentStep}/{ui.replay.totalMoves}수
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-1 min-w-[180px] max-w-[260px]">
              <input
                type="range"
                min={0}
                max={ui.replay.totalMoves}
                step={1}
                value={ui.replay.currentStep}
                onChange={(e) => controllerRef.current?.replaySeek(Number(e.target.value))}
                className="z-slicer w-full"
                aria-label="기보 수순 슬라이더"
              />
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => controllerRef.current?.replaySeek(0)}
                className="p-1 rounded-md border border-slate-700 text-slate-300 hover:text-white"
                title="처음으로"
                aria-label="처음으로"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => controllerRef.current?.replayStep(-1)}
                className="p-1 rounded-md border border-slate-700 text-slate-300 hover:text-white"
                title="이전 수"
                aria-label="이전 수"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => controllerRef.current?.replayTogglePlay()}
                className="px-2 py-1 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-medium flex items-center gap-1"
                title={ui.replay.isPlaying ? '일시정지' : '자동 재생'}
              >
                {ui.replay.isPlaying ? (
                  <Pause className="w-3 h-3 fill-current" />
                ) : (
                  <Play className="w-3 h-3 fill-current" />
                )}
              </button>
              <button
                type="button"
                onClick={() => controllerRef.current?.replayStep(1)}
                className="p-1 rounded-md border border-slate-700 text-slate-300 hover:text-white"
                title="다음 수"
                aria-label="다음 수"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => controllerRef.current?.replaySeek(ui.replay!.totalMoves)}
                className="p-1 rounded-md border border-slate-700 text-slate-300 hover:text-white"
                title="끝으로"
                aria-label="끝으로"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <select
                value={ui.replay.speedMs}
                onChange={(e) => controllerRef.current?.replaySetSpeed(Number(e.target.value))}
                className="ml-1 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700 font-mono-num text-[11px] text-slate-300"
                aria-label="재생 속도"
              >
                <option value={1200}>0.5x</option>
                <option value={700}>1x</option>
                <option value={350}>2x</option>
              </select>
              <button
                type="button"
                onClick={() => controllerRef.current?.exitReplay()}
                className="ml-0.5 p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
                title="기보 감상 종료"
                aria-label="기보 감상 종료"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* 실시간 좌표 / 상태 메시지 스트립 */}
        <div
          className={`px-3.5 py-1 rounded-lg border text-xs font-mono-num min-h-[26px] flex items-center max-w-full truncate ${
            ui.hoveredInfo && !ui.hoveredInfo.legal && !ui.hoveredInfo.existingOwner
              ? 'border-rose-400/45 text-rose-300'
              : ui.hoveredInfo && ui.hoveredInfo.captures > 0
              ? 'border-amber-400/45 text-amber-200'
              : 'border-slate-700/60 text-slate-200'
          }`}
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.88)' }}
        >
          <span className="truncate">{renderStatusText()}</span>
        </div>

        {/* 접기/펼치기 토글 탭 */}
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          className="flex items-center gap-1 px-3 py-0.5 text-[11px] font-medium text-slate-400 hover:text-sky-300 rounded-t-md border-x border-t border-slate-700/60 transition-colors whitespace-nowrap"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.92)' }}
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3 h-3" /> 컨트롤 보이기 (H)
            </>
          ) : (
            <>
              <ChevronDown className="w-3 h-3" /> 컨트롤 숨기기 (H)
            </>
          )}
        </button>

        {/* 통합 컨트롤 패널 */}
        <div
          className="w-full px-3.5 py-2.5 sm:px-4 sm:py-3 rounded-2xl border border-slate-700/70 flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2.5"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.92)' }}
        >
          {/* 가변 격자 크기 (3 ~ 19, 최대 19×19×19) */}
          <div className="flex items-center gap-1.5">
            <label htmlFor="board-size-select" className="text-[11px] text-slate-400 whitespace-nowrap">
              격자
            </label>
            <select
              id="board-size-select"
              value={ui.size}
              onChange={(e) => handleSizeChange(Number(e.target.value) as BoardSize)}
              className="px-2.5 py-1 rounded-lg bg-slate-950/80 border border-slate-700/70 font-mono-num text-xs text-sky-300 focus:outline-none focus:border-sky-400"
            >
              {BOARD_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}×{sz}×{sz}
                </option>
              ))}
            </select>
          </div>

          {/* 게임 모드 토글 */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-950/70 border border-slate-700/60">
            <button
              type="button"
              onClick={() => handleModeChange('free')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                ui.mode === 'free'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              자유 착수
            </button>
            <button
              type="button"
              onClick={() => handleModeChange('gravity')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                ui.mode === 'gravity'
                  ? 'bg-violet-500/25 text-violet-300'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              중력 바둑
            </button>
          </div>

          {/* Z축 레이어 슬라이서 */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-400 whitespace-nowrap">Z층</span>
            <button
              type="button"
              onClick={handleToggleAllSlice}
              className={`px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                ui.sliceLayer === 'all'
                  ? 'border-sky-400/50 bg-sky-500/20 text-sky-300'
                  : 'border-slate-700 text-slate-400 hover:text-slate-100'
              }`}
            >
              전체
            </button>
            <input
              type="range"
              min={1}
              max={ui.size}
              step={1}
              disabled={ui.sliceLayer === 'all'}
              value={ui.sliceLayer === 'all' ? 1 : ui.sliceLayer + 1}
              onChange={(e) => handleSliceSlider(Number(e.target.value))}
              className="z-slicer w-24 sm:w-28"
              aria-label="Z축 레이어 슬라이서"
            />
            <span className="font-mono-num text-xs text-slate-300 w-9 text-right whitespace-nowrap">
              {ui.sliceLayer === 'all' ? 'ALL' : `Z${ui.sliceLayer + 1}`}
            </span>
          </div>

          {/* 대국 제어 및 유틸리티 */}
          <div className="flex items-center gap-1.5 ml-auto">
            <button
              type="button"
              disabled={!ui.canUndo}
              onClick={() => controllerRef.current?.undo()}
              className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-lg border border-slate-700/70 text-slate-200 hover:border-sky-400/50 disabled:opacity-35 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              title="무르기"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">무르기</span>
            </button>
            <button
              type="button"
              disabled={ui.gameOver}
              onClick={() => controllerRef.current?.passTurn()}
              className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-lg border border-slate-700/70 text-slate-200 hover:border-violet-400/50 disabled:opacity-35 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              title="패스 (2연속 패스 시 종료)"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">패스</span>
            </button>
            <button
              type="button"
              disabled={ui.gameOver}
              onClick={() => controllerRef.current?.resign()}
              className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-lg border border-slate-700/70 text-slate-200 hover:border-amber-400/50 disabled:opacity-35 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              title="기권"
            >
              <Flag className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">기권</span>
            </button>
            <button
              type="button"
              onClick={() => controllerRef.current?.reset()}
              className="p-1.5 rounded-lg border border-slate-700/70 text-slate-200 hover:border-rose-400/50 transition-colors"
              title="리셋"
              aria-label="리셋"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => controllerRef.current?.recorder.takeScreenshot()}
              className="p-1.5 rounded-lg border border-slate-700/70 text-slate-300 hover:text-white hover:border-sky-400/40 transition-colors"
              title="현재 화면 PNG 캡처"
              aria-label="스크린샷 캡처"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => controllerRef.current?.setCameraPreset('iso')}
              className="p-1.5 rounded-lg border border-slate-700/70 text-slate-300 hover:text-white hover:border-sky-400/40 transition-colors"
              title="기본 시점 복귀"
              aria-label="기본 시점 복귀"
            >
              <Compass className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => controllerRef.current?.toggleSound()}
              className="p-1.5 rounded-lg border border-slate-700/70 text-slate-300 hover:text-white transition-colors"
              title={ui.soundEnabled ? '효과음 끄기' : '효과음 켜기'}
              aria-label={ui.soundEnabled ? '효과음 끄기' : '효과음 켜기'}
            >
              {ui.soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-slate-500" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* 대국 종료 및 결과 모달 */}
      {ui.gameOver && ui.score && !scoreDismissed && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(2, 6, 23, 0.74)' }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-700 p-6"
            style={{ backgroundColor: '#0f172a' }}
          >
            <h2 className="font-display text-xl font-semibold text-white">
              {ui.score.winner === 1
                ? `${ui.match.playerNames[1]} 승리`
                : ui.score.winner === 2
                ? `${ui.match.playerNames[2]} 승리`
                : '무승부'}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {ui.score.reason === 'resign'
                ? '기권 종료'
                : ui.score.reason === 'timeout'
                ? '시간 초과 종료'
                : '양측 연속 패스 · 3차원 면적 기반(Area) 계가 결과'}
            </p>
            <div className="mt-4 space-y-2.5 text-sm font-mono-num border-y border-slate-800 py-3.5">
              <div className="flex items-center justify-between text-sky-300">
                <span>
                  {ui.match.playerNames[1]} (돌 {ui.score.p1Stones} + 집 {ui.score.p1Territory})
                </span>
                <span className="font-semibold">{ui.score.p1Total}</span>
              </div>
              <div className="flex items-center justify-between text-violet-300">
                <span>
                  {ui.match.playerNames[2]} (돌 {ui.score.p2Stones} + 집 {ui.score.p2Territory} + 덤 {ui.score.komi})
                </span>
                <span className="font-semibold">{ui.score.p2Total}</span>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setScoreDismissed(true)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-300 hover:text-white transition-colors"
              >
                보드 확인
              </button>
              <button
                type="button"
                onClick={() => controllerRef.current?.reset()}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors"
              >
                새 대국 시작
              </button>
            </div>
          </div>
        </div>
      )}

      <MatchModal
        open={matchOpen}
        initialTab={matchInitialTab}
        ui={ui}
        onClose={() => setMatchOpen(false)}
        onStartLocal={(names, clock) => controllerRef.current?.configureLocalMatch(names, clock)}
        onStartAI={(name, seat, diff, clock) =>
          controllerRef.current?.configureAIMatch(name, seat, diff, clock)
        }
        onCreateRoom={(name, seat, clock) =>
          controllerRef.current?.createRoom(name, seat, clock) ?? ''
        }
        onJoinRoom={(code, name, seat) => controllerRef.current?.joinRoom(code, name, seat)}
        onLeaveRoom={() => controllerRef.current?.leaveRoom()}
        onLoadSampleGame={(game, autoPlay) =>
          controllerRef.current?.loadSampleGame(game, autoPlay)
        }
      />

      <ClipModal
        clip={ui.recordedClip}
        onClose={() => controllerRef.current?.clearRecordedClip()}
      />

      <RulesModal open={rulesOpen} onClose={() => setRulesOpen(false)} />
      <SourceModal open={sourceOpen} onClose={() => setSourceOpen(false)} />
    </div>
  );
}
