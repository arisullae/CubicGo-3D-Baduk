/**
 * 오픈소스 확장형 3차원 바둑 (CubicGo 3D) 공통 타입 및 인터페이스 정의
 *
 * [오픈소스 기여자 확장 가이드]
 * 1. 가변 격자(3 ~ 19, 최대 19×19×19 = 6,859 교차점) 지원.
 * 2. 새로운 격자(다이아몬드, FCC, BCC 등) 추가:
 *    - `LatticeTopology` 인터페이스를 구현한 객체를 생성하여 `BoardState` 생성자에 전달하세요.
 * 3. AI 에이전트(MCTS / GNN / AlphaZero) 연동:
 *    - `AIAgent` 인터페이스를 구현하여 `GameController.registerAI(agent, player)`로 등록하세요.
 */

export type Player = 1 | 2;
export type CellValue = 0 | Player;
export type GameMode = 'free' | 'gravity';
export type BoardSize = 3 | 5 | 7 | 9 | 11 | 13 | 15 | 17 | 19;
export type CameraPreset = 'iso' | 'top' | 'side' | 'reset';

export type MatchType = 'local' | 'ai' | 'room';
export type ParticipantSeat = 1 | 2 | 'spectator';
export type AIDifficulty = 'easy' | 'medium' | 'hard';
export type TurnClockOption = 0 | 30 | 60 | 180 | 300; // 초 (0 = 무제한)

export interface Coord3D {
  x: number;
  y: number;
  z: number;
}

export interface LatticeTopology {
  readonly name: string;
  readonly maxDegree: number;
  getNeighbors(x: number, y: number, z: number, size: number): Coord3D[];
}

export interface GroupInfo {
  player: Player;
  stones: Coord3D[];
  stoneIndices: number[];
  liberties: number[];
  libertyCount: number;
}

export interface MoveInspection {
  legal: boolean;
  reason?: string;
  target: Coord3D;
  captures: Coord3D[];
  captureIndices: number[];
  resultingLiberties: number;
  groupSize: number;
}

export interface MoveRecord {
  player: Player;
  coord: Coord3D | null; // null이면 패스(Pass)
  captured: Coord3D[];
  moveNumber: number;
  timestamp: number;
  playerName?: string;
}

export interface DeltaUndoRecord {
  placedIndex: number; // -1이면 패스(Pass)
  placedPlayer: Player;
  capturedIndices: number[];
  prevCurrentPlayer: Player;
  prevLastMove: MoveRecord | null;
  prevMoveCount: number;
  prevConsecutivePasses: number;
  prevGameOver: boolean;
  prevResignedBy: Player | null;
  prevHash: bigint;
  addedHash: bigint | null; // positionHistory에 추가된 해시 (제거용)
}

export interface ScoreBreakdown {
  p1Stones: number;
  p2Stones: number;
  p1Territory: number;
  p2Territory: number;
  p1Captures: number;
  p2Captures: number;
  komi: number;
  p1Total: number;
  p2Total: number;
  winner: Player | 0;
  reason: 'score' | 'resign' | 'timeout';
  resignedBy?: Player;
}

export interface AIAgent {
  readonly name: string;
  selectMove(
    board: unknown,
    ruleEngine: unknown,
    mode: GameMode,
    player: Player
  ): Coord3D | null | Promise<Coord3D | null>;
}

export interface MatchConfig {
  matchType: MatchType;
  playerNames: { 1: string; 2: string };
  localSeat: ParticipantSeat; // 'local'에서는 양측 조작 가능
  aiSeat: Player; // 'ai' 모드에서 AI가 담당할 진영
  aiDifficulty: AIDifficulty;
  roomCode: string | null;
  turnClockSeconds: TurnClockOption;
}

export interface RoomPeer {
  clientId: string;
  name: string;
  seat: ParticipantSeat;
  lastSeen: number;
}

export interface RecorderState {
  status: 'idle' | 'recording' | 'paused';
  elapsedMs: number;
  includeHud: boolean;
  includeMic: boolean;
  autoOrbit: boolean;
  mimeType: string;
}

export interface RecordedClip {
  url: string;
  blob: Blob;
  sizeBytes: number;
  durationMs: number;
  mimeType: string;
  filename: string;
}

export interface ReplayState {
  gameId: string;
  title: string;
  mode: GameMode;
  totalMoves: number;
  currentStep: number;
  isPlaying: boolean;
  speedMs: number;
  captureMoves: number[];
}

export interface GameUIState {
  size: BoardSize;
  mode: GameMode;
  match: MatchConfig;
  peers: RoomPeer[];
  currentPlayer: Player;
  captures: { 1: number; 2: number };
  moveCount: number;
  lastMove: MoveRecord | null;
  history: MoveRecord[];
  consecutivePasses: number;
  gameOver: boolean;
  score: ScoreBreakdown | null;
  canUndo: boolean;
  sliceLayer: number | 'all';
  clocks: { 1: number; 2: number }; // 남은 초
  hoveredInfo: {
    coord: Coord3D;
    label: string;
    legal: boolean;
    reason?: string;
    captures: number;
    liberties: number;
    groupSize: number;
    existingOwner?: Player;
  } | null;
  statusMessage: string | null;
  soundEnabled: boolean;
  isAIThinking: boolean;
  recorder: RecorderState;
  recordedClip: RecordedClip | null;
  replay: ReplayState | null;
}

export const BOARD_SIZES: readonly BoardSize[] = [3, 5, 7, 9, 11, 13, 15, 17, 19];

// 국제 바둑 표준 열 표기 (I 제외, 19열 지원)
export const COLUMN_LABELS = [
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K',
  'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T',
] as const;

export function formatCoordLabel(coord: Coord3D): string {
  const col = COLUMN_LABELS[coord.x] ?? String(coord.x + 1);
  return `${col}${coord.y + 1} · Z${coord.z + 1}`;
}

export function opponentOf(player: Player): Player {
  return player === 1 ? 2 : 1;
}
