/**
 * GameController — 19×19×19 확장 보드, 대국 참여 모드(로컬 2인 / AI 대국 / 멀티탭 방),
 * 타이머, 기보/리플레이 및 영상 촬영(MatchRecorder)을 통합 제어합니다.
 */

import { AudioSynth } from './AudioSynth';
import { BoardState, CubicLattice } from './BoardState';
import { MatchRecorder } from './MatchRecorder';
import { Renderer3D } from './Renderer3D';
import {
  RoomEvent,
  RoomSync,
  generateRoomCode,
  loadRoomSnapshot,
  saveRoomSnapshot,
} from './RoomSync';
import { RuleEngine } from './RuleEngine';
import { TacticalGoAI } from './TacticalGoAI';
import { SampleGame } from '../data/sampleGames';
import {
  AIAgent,
  AIDifficulty,
  BoardSize,
  CameraPreset,
  Coord3D,
  GameMode,
  GameUIState,
  MatchConfig,
  ParticipantSeat,
  Player,
  RecordedClip,
  RecorderState,
  ReplayState,
  RoomPeer,
  TurnClockOption,
  formatCoordLabel,
} from './types';

export class GameController {
  public board: BoardState;
  public readonly ruleEngine: RuleEngine;
  public readonly renderer: Renderer3D;
  public readonly audio: AudioSynth;
  public readonly recorder: MatchRecorder;
  public readonly roomSync: RoomSync;

  private mode: GameMode = 'free';
  private sliceLayer: number | 'all' = 'all';
  private hoveredCoord: Coord3D | null = null;
  private statusMessage: string | null = null;
  private statusTimer: number | null = null;
  private clockTimer: number | null = null;
  private readonly onStateChange: (state: GameUIState) => void;

  private match: MatchConfig = {
    matchType: 'local',
    playerNames: { 1: 'Player 1', 2: 'Player 2' },
    localSeat: 1,
    aiSeat: 2,
    aiDifficulty: 'medium',
    roomCode: null,
    turnClockSeconds: 0,
  };
  private peers: RoomPeer[] = [];
  private clocks: { 1: number; 2: number } = { 1: 0, 2: 0 };
  private timeoutReason: 'score' | 'resign' | 'timeout' = 'score';

  private aiAgent: AIAgent | null = null;
  private aiPlayer: Player | null = null;
  private isAIThinking = false;
  private recordedClip: RecordedClip | null = null;
  private latestUIState: GameUIState | null = null;
  private activeSample: SampleGame | null = null;
  private replayStepIndex = 0;
  private replayPlaying = false;
  private replaySpeedMs = 700;
  private replayTimer: number | null = null;
  private recorderState: RecorderState = {
    status: 'idle',
    elapsedMs: 0,
    includeHud: true,
    includeMic: false,
    autoOrbit: false,
    mimeType: '',
  };

  constructor(container: HTMLElement, onStateChange: (state: GameUIState) => void) {
    this.onStateChange = onStateChange;
    this.ruleEngine = new RuleEngine({ allowSuicide: false, useSuperko: true, komi: 2.5 });
    this.board = new BoardState(5, CubicLattice);
    this.audio = new AudioSynth();

    this.renderer = new Renderer3D(container, {
      onHoverChange: (coord) => this.handleHover(coord),
      onCellClick: (coord) => this.handleCellClick(coord),
    });

    this.roomSync = new RoomSync(
      (ev) => this.handleRoomEvent(ev),
      (peers) => {
        this.peers = peers;
        this.emitState();
      }
    );

    this.recorder = new MatchRecorder({
      getSourceCanvas: () => this.renderer.getCanvas(),
      getStateSnapshot: () => this.latestUIState ?? this.buildUIState(),
      renderNow: () => this.renderer.renderSync(),
      onStateChange: (st) => {
        this.recorderState = st;
        this.renderer.setAutoOrbit(st.autoOrbit && st.status === 'recording');
        this.emitState();
      },
      onClipReady: (clip) => {
        if (this.recordedClip) URL.revokeObjectURL(this.recordedClip.url);
        this.recordedClip = clip;
        this.flashStatus('영상 녹화가 완료되었습니다. 미리보기 창에서 확인 및 저장하세요.', 3500);
        this.emitState();
      },
      onError: (msg) => this.flashStatus(msg, 3200),
    });
    this.recorderState = { ...this.recorder.state };

    this.renderer.syncBoard(this.board);
    this.startClockLoop();

    // URL 쿼리(?room=GO-XXXX)가 있으면 자동으로 관전/참여 안내
    try {
      const params = new URLSearchParams(window.location.search);
      const qRoom = params.get('room');
      if (qRoom) {
        this.joinRoom(qRoom.toUpperCase(), '참가자', 2);
      }
    } catch {
      // 무시
    }

    this.emitState();
  }

  /**
   * [오픈소스 확장 API] 외부 AI 에이전트(MCTS/GNN 등)를 연결합니다.
   */
  public registerAI(agent: AIAgent | null, forPlayer: Player = 2): void {
    this.aiAgent = agent;
    this.aiPlayer = agent ? forPlayer : null;
    this.emitState();
  }

  private flashStatus(message: string, durationMs = 2600): void {
    this.statusMessage = message;
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer);
    this.emitState();
    this.statusTimer = window.setTimeout(() => {
      this.statusMessage = null;
      this.statusTimer = null;
      this.emitState();
    }, durationMs);
  }

  private startClockLoop(): void {
    if (this.clockTimer !== null) window.clearInterval(this.clockTimer);
    this.clockTimer = window.setInterval(() => {
      if (
        this.match.turnClockSeconds <= 0 ||
        this.board.gameOver ||
        this.board.moveCount === 0
      ) {
        return;
      }
      const p = this.board.currentPlayer;
      if (this.clocks[p] > 0) {
        this.clocks[p] -= 1;
        if (this.clocks[p] <= 0) {
          this.timeoutReason = 'timeout';
          this.ruleEngine.applyResign(this.board, p);
          this.flashStatus(`시간 초과로 ${this.match.playerNames[p]}가 패배했습니다.`, 4200);
        }
        this.emitState();
      }
    }, 1000);
  }

  private resetClocks(): void {
    const s = this.match.turnClockSeconds;
    this.clocks = { 1: s, 2: s };
    this.timeoutReason = 'score';
  }

  /** 현재 클라이언트가 이 턴을 직접 둘 수 있는 권한이 있는지 판별합니다. */
  private canLocalControlCurrentTurn(): boolean {
    if (this.activeSample || this.isAIThinking || this.board.gameOver) return false;
    if (this.match.matchType === 'local') return true;
    if (this.match.matchType === 'ai') {
      return this.board.currentPlayer !== this.match.aiSeat;
    }
    // room 멀티탭 모드
    if (this.match.localSeat === 'spectator') return false;
    return this.board.currentPlayer === this.match.localSeat;
  }

  private handleHover(coord: Coord3D | null): void {
    this.hoveredCoord = coord;
    if (!coord) {
      this.renderer.updateHoverPreview(null, this.board.currentPlayer, this.mode);
      this.emitState();
      return;
    }
    const inspection = this.ruleEngine.inspectMove(
      this.board,
      coord.x,
      coord.y,
      coord.z,
      this.board.currentPlayer,
      this.mode
    );
    this.renderer.updateHoverPreview(inspection, this.board.currentPlayer, this.mode);
    this.emitState();
  }

  private handleCellClick(coord: Coord3D): void {
    if (this.board.gameOver) {
      this.flashStatus('대국이 종료되었습니다. 새 대국을 시작하려면 리셋을 누르세요.');
      return;
    }
    if (!this.canLocalControlCurrentTurn()) {
      if (this.activeSample) {
        this.flashStatus('기보 감상 모드입니다. 직접 착수하려면 기보 바를 닫으세요.', 2200);
      } else if (this.match.matchType === 'room') {
        const msg =
          this.match.localSeat === 'spectator'
            ? '관전 모드에서는 착수할 수 없습니다.'
            : `상대방(Player ${this.board.currentPlayer}) 차례입니다.`;
        this.flashStatus(msg, 2000);
      } else if (this.isAIThinking) {
        this.flashStatus('AI가 수읽기 중입니다...', 1500);
      }
      return;
    }
    this.placeMove(coord.x, coord.y, coord.z, false);
  }

  public placeMove(x: number, y: number, z: number, fromRemote = false): boolean {
    const player = this.board.currentPlayer;
    const pName = this.match.playerNames[player];
    const result = this.ruleEngine.applyMove(this.board, x, y, z, this.mode, player, pName);

    if (!result.ok) {
      if (!fromRemote) {
        this.audio.playInvalid();
        this.flashStatus(result.reason, 2200);
      }
      return false;
    }

    const dropAnim = this.mode === 'gravity';
    this.renderer.syncBoard(this.board, result.record.captured, dropAnim);

    if (result.record.captured.length > 0) {
      this.audio.playCapture(result.record.captured.length);
      this.flashStatus(
        `${pName}가 상대 돌 ${result.record.captured.length}개를 포획했습니다.`,
        2800
      );
    } else {
      this.audio.playPlace(player, dropAnim);
    }

    if (this.hoveredCoord) {
      const nextInsp = this.ruleEngine.inspectMove(
        this.board,
        this.hoveredCoord.x,
        this.hoveredCoord.y,
        this.hoveredCoord.z,
        this.board.currentPlayer,
        this.mode
      );
      this.renderer.updateHoverPreview(nextInsp, this.board.currentPlayer, this.mode);
    }

    if (this.match.matchType === 'room' && !fromRemote) {
      this.persistRoomState();
      this.roomSync.broadcast({
        type: 'move',
        player,
        coord: result.record.coord!,
        name: pName,
        from: this.roomSync.clientId,
      });
    }

    this.emitState();
    this.maybeTriggerAI();
    return true;
  }

  private async maybeTriggerAI(): Promise<void> {
    if (
      this.match.matchType !== 'ai' ||
      !this.aiAgent ||
      this.aiPlayer !== this.board.currentPlayer ||
      this.board.gameOver
    ) {
      return;
    }
    this.isAIThinking = true;
    this.emitState();
    try {
      const move = await this.aiAgent.selectMove(
        this.board.clone(),
        this.ruleEngine,
        this.mode,
        this.board.currentPlayer
      );
      if (this.board.gameOver) return;
      if (move) {
        this.placeMove(move.x, move.y, move.z, false);
      } else {
        this.passTurn(false);
      }
    } finally {
      this.isAIThinking = false;
      this.emitState();
    }
  }

  // ===== 대국 참여 설정 (로컬 2인 / AI / 멀티탭 방) =====

  public configureLocalMatch(names: { 1: string; 2: string }, turnClockSeconds: TurnClockOption): void {
    this.stopReplayInternal();
    this.roomSync.leave();
    this.registerAI(null);
    this.match = {
      matchType: 'local',
      playerNames: {
        1: names[1].trim() || 'Player 1',
        2: names[2].trim() || 'Player 2',
      },
      localSeat: 1,
      aiSeat: 2,
      aiDifficulty: this.match.aiDifficulty,
      roomCode: null,
      turnClockSeconds,
    };
    this.resetInternal(false);
    this.flashStatus('로컬 2인 대국 모드로 설정되었습니다.');
  }

  public configureAIMatch(
    humanName: string,
    aiSeat: Player,
    difficulty: AIDifficulty,
    turnClockSeconds: TurnClockOption
  ): void {
    this.stopReplayInternal();
    this.roomSync.leave();
    const bot = new TacticalGoAI(difficulty);
    this.registerAI(bot, aiSeat);
    const humanSeat: Player = aiSeat === 1 ? 2 : 1;
    this.match = {
      matchType: 'ai',
      playerNames: {
        1: humanSeat === 1 ? humanName.trim() || '도전자' : bot.name,
        2: humanSeat === 2 ? humanName.trim() || '도전자' : bot.name,
      },
      localSeat: humanSeat,
      aiSeat,
      aiDifficulty: difficulty,
      roomCode: null,
      turnClockSeconds,
    };
    this.resetInternal(false);
    this.flashStatus(`AI 대국 시작: ${bot.name} (P${aiSeat})`);
    this.maybeTriggerAI();
  }

  public createRoom(
    hostName: string,
    hostSeat: ParticipantSeat,
    turnClockSeconds: TurnClockOption
  ): string {
    this.stopReplayInternal();
    this.registerAI(null);
    const code = generateRoomCode();
    const cleanName = hostName.trim() || '방장';
    this.match = {
      matchType: 'room',
      playerNames: {
        1: hostSeat === 1 ? cleanName : '대기 중 (P1)',
        2: hostSeat === 2 ? cleanName : '대기 중 (P2)',
      },
      localSeat: hostSeat,
      aiSeat: 2,
      aiDifficulty: this.match.aiDifficulty,
      roomCode: code,
      turnClockSeconds,
    };
    this.resetInternal(false);
    this.roomSync.join(code, cleanName, hostSeat);
    this.persistRoomState();
    this.flashStatus(`대국 방 ${code} 생성 완료. 다른 탭에서 같은 코드로 참여하세요.`, 4000);
    return code;
  }

  public joinRoom(roomCode: string, myName: string, seat: ParticipantSeat): boolean {
    const code = roomCode.trim().toUpperCase();
    if (!code) return false;
    this.stopReplayInternal();
    this.registerAI(null);
    const cleanName = myName.trim() || (seat === 'spectator' ? '관전자' : `Player ${seat}`);

    this.match = {
      ...this.match,
      matchType: 'room',
      roomCode: code,
      localSeat: seat,
      playerNames: {
        1: seat === 1 ? cleanName : this.match.playerNames[1],
        2: seat === 2 ? cleanName : this.match.playerNames[2],
      },
    };

    const snap = loadRoomSnapshot(code);
    if (snap) {
      this.hydrateFromRoomSnapshot(snap);
      if (seat === 1 || seat === 2) {
        this.match.playerNames[seat] = cleanName;
      }
      this.persistRoomState();
    }

    this.roomSync.join(code, cleanName, seat);
    if (seat === 1 || seat === 2) {
      this.roomSync.broadcast({
        type: 'config',
        playerNames: { ...this.match.playerNames },
        from: this.roomSync.clientId,
      });
    }
    this.flashStatus(
      `방 ${code}에 ${seat === 'spectator' ? '관전자' : `Player ${seat}`}로 참여했습니다.`,
      3500
    );
    this.emitState();
    return true;
  }

  public leaveRoom(): void {
    this.roomSync.leave();
    this.match = {
      ...this.match,
      matchType: 'local',
      roomCode: null,
      localSeat: 1,
    };
    this.flashStatus('대국 방에서 나왔습니다.');
    this.emitState();
  }

  private persistRoomState(): void {
    if (this.match.matchType !== 'room' || !this.match.roomCode) return;
    saveRoomSnapshot({
      roomCode: this.match.roomCode,
      size: this.board.size,
      mode: this.mode,
      turnClockSeconds: this.match.turnClockSeconds,
      playerNames: { ...this.match.playerNames },
      moves: this.board.serializeMoves(),
      resignedBy: this.board.resignedBy,
      updatedAt: Date.now(),
    });
  }

  private hydrateFromRoomSnapshot(snap: {
    size: BoardSize;
    mode: GameMode;
    turnClockSeconds: number;
    playerNames: { 1: string; 2: string };
    moves: Array<{ p: Player; c: Coord3D | null; n?: string }>;
    resignedBy: Player | null;
  }): void {
    this.mode = snap.mode;
    this.match.turnClockSeconds = snap.turnClockSeconds as TurnClockOption;
    this.match.playerNames = { ...snap.playerNames };
    this.board = new BoardState(snap.size, CubicLattice);
    this.sliceLayer = snap.size >= 11 ? 0 : 'all';
    this.renderer.setMode(this.mode);
    this.renderer.setSliceLayer(this.sliceLayer);
    this.renderer.buildBoard(snap.size);

    for (const m of snap.moves) {
      if (m.c) {
        this.ruleEngine.applyMove(this.board, m.c.x, m.c.y, m.c.z, this.mode, m.p, m.n);
      } else {
        this.ruleEngine.applyPass(this.board, m.n);
      }
    }
    if (snap.resignedBy) {
      this.ruleEngine.applyResign(this.board, snap.resignedBy);
    }
    this.resetClocks();
    this.renderer.syncBoard(this.board);
    this.emitState();
  }

  private handleRoomEvent(ev: RoomEvent): void {
    if ('from' in ev && ev.from === this.roomSync.clientId) return;

    if (ev.type === 'request_sync') {
      if (this.match.matchType === 'room' && this.match.roomCode) {
        this.roomSync.broadcast({
          type: 'sync_state',
          state: {
            roomCode: this.match.roomCode,
            size: this.board.size,
            mode: this.mode,
            turnClockSeconds: this.match.turnClockSeconds,
            playerNames: { ...this.match.playerNames },
            moves: this.board.serializeMoves(),
            resignedBy: this.board.resignedBy,
            updatedAt: Date.now(),
          },
          from: this.roomSync.clientId,
        });
      }
      return;
    }

    if (ev.type === 'sync_state') {
      if (ev.state.moves.length > this.board.moveCount) {
        this.hydrateFromRoomSnapshot(ev.state);
      }
      return;
    }

    if (ev.type === 'config') {
      this.match.playerNames = { ...ev.playerNames };
      this.emitState();
      return;
    }

    if (ev.type === 'move') {
      this.placeMove(ev.coord.x, ev.coord.y, ev.coord.z, true);
      return;
    }

    if (ev.type === 'pass') {
      this.passTurn(true);
      return;
    }

    if (ev.type === 'resign') {
      this.timeoutReason = 'resign';
      this.ruleEngine.applyResign(this.board, ev.player);
      this.flashStatus(`${ev.name}가 기권했습니다.`, 3500);
      this.emitState();
      return;
    }

    if (ev.type === 'undo') {
      if (this.board.popDelta()) {
        this.renderer.syncBoard(this.board);
        this.emitState();
      }
      return;
    }

    if (ev.type === 'reset') {
      this.mode = ev.mode;
      this.match.turnClockSeconds = ev.turnClockSeconds as TurnClockOption;
      this.board = new BoardState(ev.size, CubicLattice);
      this.sliceLayer = ev.size >= 11 ? 0 : 'all';
      this.renderer.setMode(this.mode);
      this.renderer.setSliceLayer(this.sliceLayer);
      this.renderer.buildBoard(ev.size);
      this.renderer.syncBoard(this.board);
      this.resetClocks();
      this.flashStatus('상대방이 대국을 초기화했습니다.');
      this.emitState();
    }
  }

  // ===== 보드 / 모드 / 대국 제어 =====

  public setBoardSize(size: BoardSize): void {
    this.stopReplayInternal();
    this.board = new BoardState(size, CubicLattice);
    // 11×11×11 ~ 19×19×19 대형 보드는 내부 가독성 및 고속 클릭을 위해 Z1 슬라이스로 기본 진입
    this.sliceLayer = size >= 11 && this.mode === 'free' ? 0 : 'all';
    this.hoveredCoord = null;
    this.resetClocks();
    this.renderer.setSliceLayer(this.sliceLayer);
    this.renderer.buildBoard(size);
    this.renderer.syncBoard(this.board);
    this.renderer.updateHoverPreview(null, this.board.currentPlayer, this.mode);

    if (this.match.matchType === 'room') {
      this.persistRoomState();
      this.roomSync.broadcast({
        type: 'reset',
        size,
        mode: this.mode,
        turnClockSeconds: this.match.turnClockSeconds,
        from: this.roomSync.clientId,
      });
    }

    const hint =
      size >= 11 && this.mode === 'free'
        ? ' (가독성을 위해 Z1 층으로 자동 슬라이스)'
        : '';
    this.flashStatus(`${size}×${size}×${size} 입방 격자로 새 대국을 시작합니다.${hint}`, 3200);
    this.emitState();
    this.maybeTriggerAI();
  }

  public setMode(mode: GameMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.renderer.setMode(mode);
    if (this.hoveredCoord) this.handleHover(this.hoveredCoord);
    this.flashStatus(
      mode === 'gravity'
        ? '중력 바둑 모드: (X, Y) 열의 가장 낮은 빈 Z층으로 돌이 낙하합니다.'
        : '자유 착수 모드: 3차원 빈 공간 어디든 직접 클릭해 착수할 수 있습니다.'
    );
    this.emitState();
  }

  public setSliceLayer(layer: number | 'all'): void {
    const clamped =
      layer === 'all' ? 'all' : Math.max(0, Math.min(this.board.size - 1, layer));
    this.sliceLayer = clamped;
    this.renderer.setSliceLayer(clamped);
    this.emitState();
  }

  public undo(): void {
    if (!this.board.canUndo()) {
      this.flashStatus('되돌릴 수 있는 착수가 없습니다.');
      return;
    }
    this.board.popDelta();
    // AI 대국 중에는 사용자 턴까지 2수 되돌림
    if (
      this.match.matchType === 'ai' &&
      this.board.currentPlayer === this.match.aiSeat &&
      this.board.canUndo()
    ) {
      this.board.popDelta();
    }
    this.renderer.syncBoard(this.board);
    if (this.hoveredCoord) this.handleHover(this.hoveredCoord);

    if (this.match.matchType === 'room') {
      this.persistRoomState();
      this.roomSync.broadcast({ type: 'undo', from: this.roomSync.clientId });
    }
    this.flashStatus('직전 수를 물렀습니다.');
    this.emitState();
  }

  public passTurn(fromRemote = false): void {
    if (this.board.gameOver) return;
    if (!fromRemote && !this.canLocalControlCurrentTurn()) return;

    const pName = this.match.playerNames[this.board.currentPlayer];
    const record = this.ruleEngine.applyPass(this.board, pName);
    this.renderer.syncBoard(this.board);
    this.renderer.updateHoverPreview(null, this.board.currentPlayer, this.mode);

    if (this.match.matchType === 'room' && !fromRemote) {
      this.persistRoomState();
      this.roomSync.broadcast({
        type: 'pass',
        player: record.player,
        name: pName,
        from: this.roomSync.clientId,
      });
    }

    if (this.board.gameOver) {
      this.flashStatus('양측 연속 패스로 대국이 종료되었습니다. 계가 결과를 확인하세요.', 4000);
    } else {
      this.flashStatus(`${pName}가 패스했습니다.`);
    }
    this.emitState();
    this.maybeTriggerAI();
  }

  public resign(): void {
    if (this.board.gameOver) return;
    const loser: Player =
      this.match.matchType === 'room' && (this.match.localSeat === 1 || this.match.localSeat === 2)
        ? this.match.localSeat
        : this.board.currentPlayer;
    const name = this.match.playerNames[loser];
    this.timeoutReason = 'resign';
    this.ruleEngine.applyResign(this.board, loser);

    if (this.match.matchType === 'room') {
      this.persistRoomState();
      this.roomSync.broadcast({
        type: 'resign',
        player: loser,
        name,
        from: this.roomSync.clientId,
      });
    }

    this.flashStatus(`${name}가 기권했습니다.`, 3500);
    this.emitState();
  }

  private resetInternal(broadcast: boolean): void {
    this.board = new BoardState(this.board.size, CubicLattice);
    this.hoveredCoord = null;
    this.resetClocks();
    this.renderer.syncBoard(this.board);
    this.renderer.updateHoverPreview(null, this.board.currentPlayer, this.mode);
    if (broadcast && this.match.matchType === 'room') {
      this.persistRoomState();
      this.roomSync.broadcast({
        type: 'reset',
        size: this.board.size,
        mode: this.mode,
        turnClockSeconds: this.match.turnClockSeconds,
        from: this.roomSync.clientId,
      });
    }
    this.emitState();
  }

  public reset(): void {
    this.stopReplayInternal();
    this.resetInternal(true);
    this.flashStatus('대국이 초기화되었습니다.');
    this.maybeTriggerAI();
  }

  // ===== 9×9×9 AI 예시 대국 기보 감상 및 자동 재생 =====

  private clearReplayTimer(): void {
    if (this.replayTimer !== null) {
      window.clearInterval(this.replayTimer);
      this.replayTimer = null;
    }
  }

  private stopReplayInternal(): void {
    this.clearReplayTimer();
    this.replayPlaying = false;
    this.activeSample = null;
    this.replayStepIndex = 0;
  }

  public loadSampleGame(game: SampleGame, autoPlay = false): void {
    this.stopReplayInternal();
    this.roomSync.leave();
    this.registerAI(null);

    this.activeSample = game;
    this.mode = game.mode;
    this.match = {
      matchType: 'local',
      playerNames: { ...game.playerNames },
      localSeat: 1,
      aiSeat: 2,
      aiDifficulty: this.match.aiDifficulty,
      roomCode: null,
      turnClockSeconds: 0,
    };
    this.sliceLayer = 'all';
    this.hoveredCoord = null;
    this.renderer.setMode(game.mode);
    this.renderer.setSliceLayer('all');
    this.renderer.buildBoard(game.size);
    this.resetClocks();

    const startStep = autoPlay ? 0 : game.moves.length;
    this.replaySeek(startStep, true);
    if (autoPlay) {
      this.replayPlaying = true;
      this.startReplayInterval();
      this.flashStatus(`${game.title} 자동 재생 시작 (${game.moves.length}수)`, 2800);
    } else {
      this.flashStatus(`${game.title} 기보 불러오기 완료 (${game.moves.length}수)`, 2800);
    }
    this.emitState();
  }

  public replaySeek(targetStep: number, silent = false): void {
    if (!this.activeSample) return;
    const game = this.activeSample;
    const clamped = Math.max(0, Math.min(game.moves.length, targetStep));
    const prevStep = this.replayStepIndex;

    // 보드를 재구성하여 포획/자살/Superko가 정확히 반영된 상태 유지
    this.board = new BoardState(game.size, CubicLattice);
    let lastCaptured: Coord3D[] = [];
    for (let i = 0; i < clamped; i++) {
      const [x, y, z] = game.moves[i];
      const player: Player = (i % 2 === 0 ? 1 : 2) as Player;
      const res = this.ruleEngine.applyMove(
        this.board,
        x,
        y,
        z,
        game.mode,
        player,
        game.playerNames[player]
      );
      if (res.ok && i === clamped - 1) {
        lastCaptured = res.record.captured;
      }
    }

    this.replayStepIndex = clamped;
    const isForwardOne = clamped === prevStep + 1;
    this.renderer.syncBoard(
      this.board,
      isForwardOne ? lastCaptured : undefined,
      isForwardOne && game.mode === 'gravity'
    );

    if (!silent && isForwardOne && clamped > 0) {
      const lastPlayer: Player = ((clamped - 1) % 2 === 0 ? 1 : 2) as Player;
      if (lastCaptured.length > 0) {
        this.audio.playCapture(lastCaptured.length);
        this.flashStatus(
          `${clamped}수: ${game.playerNames[lastPlayer]} · ${lastCaptured.length}개 포획!`,
          2200
        );
      } else {
        this.audio.playPlace(lastPlayer, game.mode === 'gravity');
      }
    }

    if (clamped >= game.moves.length && this.replayPlaying) {
      this.replayPlaying = false;
      this.clearReplayTimer();
      this.flashStatus(`기보 끝 도달 · ${game.winnerSummary}`, 3500);
    }
    this.emitState();
  }

  public replayStep(delta: number): void {
    if (!this.activeSample) return;
    if (this.replayPlaying) {
      this.replayPlaying = false;
      this.clearReplayTimer();
    }
    this.replaySeek(this.replayStepIndex + delta, false);
  }

  private startReplayInterval(): void {
    this.clearReplayTimer();
    this.replayTimer = window.setInterval(() => {
      if (!this.activeSample || !this.replayPlaying) {
        this.clearReplayTimer();
        return;
      }
      this.replaySeek(this.replayStepIndex + 1, false);
    }, this.replaySpeedMs);
  }

  public replayTogglePlay(): void {
    if (!this.activeSample) return;
    if (this.replayPlaying) {
      this.replayPlaying = false;
      this.clearReplayTimer();
      this.emitState();
      return;
    }
    if (this.replayStepIndex >= this.activeSample.moves.length) {
      this.replaySeek(0, true);
    }
    this.replayPlaying = true;
    this.startReplayInterval();
    this.emitState();
  }

  public replaySetSpeed(speedMs: number): void {
    this.replaySpeedMs = speedMs;
    if (this.replayPlaying) this.startReplayInterval();
    this.emitState();
  }

  public exitReplay(): void {
    if (!this.activeSample) return;
    this.stopReplayInternal();
    this.flashStatus('기보 감상 모드를 종료했습니다. 현재 국면에서 계속 대국할 수 있습니다.', 2600);
    this.emitState();
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.renderer.setCameraPreset(preset);
  }

  public toggleSound(): void {
    this.audio.enabled = !this.audio.enabled;
    this.emitState();
  }

  public clearRecordedClip(): void {
    if (this.recordedClip) {
      URL.revokeObjectURL(this.recordedClip.url);
      this.recordedClip = null;
      this.emitState();
    }
  }

  private buildUIState(): GameUIState {
    let hoveredInfo: GameUIState['hoveredInfo'] = null;
    if (this.hoveredCoord) {
      const existing = this.board.get(
        this.hoveredCoord.x,
        this.hoveredCoord.y,
        this.hoveredCoord.z
      );
      const insp = this.ruleEngine.inspectMove(
        this.board,
        this.hoveredCoord.x,
        this.hoveredCoord.y,
        this.hoveredCoord.z,
        this.board.currentPlayer,
        this.mode
      );

      if (existing !== 0 && this.mode === 'free') {
        const grp = this.ruleEngine.getGroupAndLiberties(
          this.board,
          this.hoveredCoord.x,
          this.hoveredCoord.y,
          this.hoveredCoord.z
        );
        hoveredInfo = {
          coord: this.hoveredCoord,
          label: formatCoordLabel(this.hoveredCoord),
          legal: false,
          reason: insp.reason,
          captures: 0,
          liberties: grp ? grp.libertyCount : 0,
          groupSize: grp ? grp.stoneIndices.length : 1,
          existingOwner: existing,
        };
      } else {
        hoveredInfo = {
          coord: insp.target,
          label: formatCoordLabel(insp.target),
          legal: insp.legal,
          reason: insp.reason,
          captures: insp.captures.length,
          liberties: insp.resultingLiberties,
          groupSize: insp.groupSize,
        };
      }
    }

    const score = this.board.gameOver
      ? this.ruleEngine.computeScore(this.board, this.timeoutReason)
      : null;

    const replay: ReplayState | null = this.activeSample
      ? {
          gameId: this.activeSample.id,
          title: this.activeSample.title,
          mode: this.activeSample.mode,
          totalMoves: this.activeSample.moves.length,
          currentStep: this.replayStepIndex,
          isPlaying: this.replayPlaying,
          speedMs: this.replaySpeedMs,
          captureMoves: this.activeSample.captureMoves,
        }
      : null;

    return {
      size: this.board.size,
      mode: this.mode,
      match: {
        ...this.match,
        playerNames: { ...this.match.playerNames },
      },
      peers: this.peers.slice(),
      currentPlayer: this.board.currentPlayer,
      captures: { 1: this.board.captures[1], 2: this.board.captures[2] },
      moveCount: this.board.moveCount,
      lastMove: this.board.lastMove,
      history: this.board.history.slice(),
      consecutivePasses: this.board.consecutivePasses,
      gameOver: this.board.gameOver,
      score,
      canUndo: this.board.canUndo(),
      sliceLayer: this.sliceLayer,
      clocks: { 1: this.clocks[1], 2: this.clocks[2] },
      hoveredInfo,
      statusMessage: this.statusMessage,
      soundEnabled: this.audio.enabled,
      isAIThinking: this.isAIThinking,
      recorder: { ...this.recorderState },
      recordedClip: this.recordedClip,
      replay,
    };
  }

  private emitState(): void {
    const state = this.buildUIState();
    this.latestUIState = state;
    this.onStateChange(state);
  }

  public dispose(): void {
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer);
    if (this.clockTimer !== null) window.clearInterval(this.clockTimer);
    this.clearReplayTimer();
    if (this.recordedClip) URL.revokeObjectURL(this.recordedClip.url);
    this.recorder.dispose();
    this.roomSync.leave();
    this.renderer.dispose();
  }
}
