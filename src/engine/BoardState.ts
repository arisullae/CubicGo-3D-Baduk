/**
 * BoardState — 최대 19×19×19(6,859 교차점)까지 확장 가능한 3차원 바둑판 상태 관리 클래스.
 *
 * [성능 최적화]
 * - 평탄화된 `Int8Array` 보드 배열과 O(1) 증분 64비트 Zobrist 해시.
 * - Undo 스냅샷을 전체 보드 복제 대신 Delta(변경분) 기반으로 저장하여 19×19×19 장기 대국에서도
 *   메모리 사용량을 최소화합니다.
 */

import {
  BoardSize,
  CellValue,
  Coord3D,
  DeltaUndoRecord,
  LatticeTopology,
  MoveRecord,
  Player,
  opponentOf,
} from './types';

/** 기본 입방 격자(Cubic Lattice): 상·하·좌·우·전·후 최대 6개의 이웃(활로) */
export const CubicLattice: LatticeTopology = {
  name: 'Cubic Lattice (6-way)',
  maxDegree: 6,
  getNeighbors(x: number, y: number, z: number, size: number): Coord3D[] {
    const out: Coord3D[] = [];
    if (x > 0) out.push({ x: x - 1, y, z });
    if (x + 1 < size) out.push({ x: x + 1, y, z });
    if (y > 0) out.push({ x, y: y - 1, z });
    if (y + 1 < size) out.push({ x, y: y + 1, z });
    if (z > 0) out.push({ x, y, z: z - 1 });
    if (z + 1 < size) out.push({ x, y, z: z + 1 });
    return out;
  },
};

function createZobristTable(totalCells: number): BigUint64Array {
  const table = new BigUint64Array(totalCells * 2);
  let state = 0x9e3779b97f4a7c15n;
  const mask = (1n << 64n) - 1n;

  for (let i = 0; i < table.length; i++) {
    state = (state + 0x9e3779b97f4a7c15n) & mask;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & mask;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & mask;
    z = z ^ (z >> 31n);
    table[i] = z;
  }
  return table;
}

export class BoardState {
  public readonly size: BoardSize;
  public readonly planeSize: number;
  public readonly totalCells: number;
  public readonly topology: LatticeTopology;
  public cells: Int8Array;
  public currentPlayer: Player = 1;
  public captures: { 1: number; 2: number } = { 1: 0, 2: 0 };
  public lastMove: MoveRecord | null = null;
  public moveCount = 0;
  public consecutivePasses = 0;
  public gameOver = false;
  public resignedBy: Player | null = null;
  public zobristHash = 0n;
  public positionHistory: Set<bigint> = new Set();
  public history: MoveRecord[] = [];
  public stoneCount = 0;

  private readonly zobristTable: BigUint64Array;
  private readonly undoStack: DeltaUndoRecord[] = [];
  private readonly neighborCache: Int32Array[];

  // 기본 입방 격자 여부 (고속 경로 판단용)
  public readonly isCubic: boolean;

  constructor(size: BoardSize = 5, topology: LatticeTopology = CubicLattice) {
    this.size = size;
    this.planeSize = size * size;
    this.totalCells = size * size * size;
    this.topology = topology;
    this.isCubic = topology === CubicLattice;
    this.cells = new Int8Array(this.totalCells);
    this.zobristTable = createZobristTable(this.totalCells);

    // 19×19×19(6,859셀)에서도 메모리·캐시 친화적인 Int32Array 이웃 테이블
    this.neighborCache = new Array(this.totalCells);
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const idx = this.toIndex(x, y, z);
          const coords = this.topology.getNeighbors(x, y, z, size);
          const arr = new Int32Array(coords.length);
          for (let k = 0; k < coords.length; k++) {
            arr[k] = this.toIndex(coords[k].x, coords[k].y, coords[k].z);
          }
          this.neighborCache[idx] = arr;
        }
      }
    }

    this.positionHistory.add(0n);
  }

  public isInBounds(x: number, y: number, z: number): boolean {
    return (
      x >= 0 &&
      x < this.size &&
      y >= 0 &&
      y < this.size &&
      z >= 0 &&
      z < this.size
    );
  }

  public toIndex(x: number, y: number, z: number): number {
    return z * this.planeSize + y * this.size + x;
  }

  public fromIndex(index: number): Coord3D {
    const z = (index / this.planeSize) | 0;
    const rem = index - z * this.planeSize;
    const y = (rem / this.size) | 0;
    const x = rem - y * this.size;
    return { x, y, z };
  }

  public getNeighborIndices(index: number): Int32Array {
    return this.neighborCache[index];
  }

  public get(x: number, y: number, z: number): CellValue {
    if (!this.isInBounds(x, y, z)) return 0;
    return this.cells[this.toIndex(x, y, z)] as CellValue;
  }

  public getByIndex(index: number): CellValue {
    return this.cells[index] as CellValue;
  }

  public getZobristKey(index: number, player: Player): bigint {
    return this.zobristTable[index * 2 + (player - 1)];
  }

  /** 내부 셀 값을 갱신하며 Zobrist 해시와 돌 개수를 O(1)로 업데이트합니다. */
  public setCellRaw(index: number, nextValue: CellValue): void {
    const prevValue = this.cells[index] as CellValue;
    if (prevValue === nextValue) return;
    if (prevValue !== 0) {
      this.zobristHash ^= this.getZobristKey(index, prevValue);
      this.stoneCount -= 1;
    }
    this.cells[index] = nextValue;
    if (nextValue !== 0) {
      this.zobristHash ^= this.getZobristKey(index, nextValue);
      this.stoneCount += 1;
    }
  }

  /** Delta Undo 기록을 스택에 저장합니다. */
  public pushDelta(delta: DeltaUndoRecord): void {
    this.undoStack.push(delta);
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** Delta 기록으로 직전 상태를 O(포획 수)로 복원합니다. */
  public popDelta(): DeltaUndoRecord | null {
    const d = this.undoStack.pop();
    if (!d) return null;

    if (d.placedIndex >= 0) {
      const opp = opponentOf(d.placedPlayer);
      this.setCellRaw(d.placedIndex, 0);
      for (let i = 0; i < d.capturedIndices.length; i++) {
        this.setCellRaw(d.capturedIndices[i], opp);
      }
      this.captures[d.placedPlayer] -= d.capturedIndices.length;
    }

    if (d.addedHash !== null) {
      this.positionHistory.delete(d.addedHash);
    }

    this.zobristHash = d.prevHash;
    this.currentPlayer = d.prevCurrentPlayer;
    this.lastMove = d.prevLastMove;
    this.moveCount = d.prevMoveCount;
    this.consecutivePasses = d.prevConsecutivePasses;
    this.gameOver = d.prevGameOver;
    this.resignedBy = d.prevResignedBy;
    this.history.pop();
    return d;
  }

  public advanceTurn(): void {
    this.currentPlayer = opponentOf(this.currentPlayer);
  }

  /** 직렬화 가능한 기보 목록을 반환합니다 (리플레이 및 멀티탭 동기화용). */
  public serializeMoves(): Array<{ p: Player; c: Coord3D | null; n?: string }> {
    return this.history.map((m) => ({
      p: m.player,
      c: m.coord ? { x: m.coord.x, y: m.coord.y, z: m.coord.z } : null,
      n: m.playerName,
    }));
  }

  /** AI 탐색/시뮬레이션용 경량 복제본을 생성합니다. */
  public clone(): BoardState {
    const copy = new BoardState(this.size, this.topology);
    copy.cells = new Int8Array(this.cells);
    copy.stoneCount = this.stoneCount;
    copy.currentPlayer = this.currentPlayer;
    copy.captures = { 1: this.captures[1], 2: this.captures[2] };
    copy.moveCount = this.moveCount;
    copy.consecutivePasses = this.consecutivePasses;
    copy.gameOver = this.gameOver;
    copy.resignedBy = this.resignedBy;
    copy.zobristHash = this.zobristHash;
    copy.positionHistory = new Set(this.positionHistory);
    return copy;
  }
}
