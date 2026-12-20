/**
 * RuleEngine — 3차원 바둑의 연결성(String/Group), 활로(Liberty), 포획(Capture),
 * 자살 수 금지(No Suicide), Positional Superko 및 중력 착수(Gravity Go) 규칙 엔진.
 *
 * [19×19×19 최적화]
 * - 매 탐색마다 `Set`을 생성하지 않고, `Int32Array` 스탬프 버퍼(visitStamp / libStamp / queue)를
 *   재사용하여 6,859개 교차점 보드에서도 GC 부하 없이 즉시 계산합니다.
 */

import { BoardState } from './BoardState';
import {
  Coord3D,
  GameMode,
  GroupInfo,
  MoveInspection,
  MoveRecord,
  Player,
  ScoreBreakdown,
  opponentOf,
} from './types';

export interface RuleOptions {
  allowSuicide?: boolean;
  useSuperko?: boolean;
  komi?: number;
}

export class RuleEngine {
  public readonly allowSuicide: boolean;
  public readonly useSuperko: boolean;
  public readonly komi: number;

  // 재사용 BFS 버퍼 (19×19×19 최적화)
  private visitStamp = new Int32Array(0);
  private libStamp = new Int32Array(0);
  private bfsQueue = new Int32Array(0);
  private stampGen = 1;

  constructor(options: RuleOptions = {}) {
    this.allowSuicide = options.allowSuicide ?? false;
    this.useSuperko = options.useSuperko ?? true;
    this.komi = options.komi ?? 2.5;
  }

  private ensureBuffers(totalCells: number): void {
    if (this.visitStamp.length < totalCells) {
      this.visitStamp = new Int32Array(totalCells);
      this.libStamp = new Int32Array(totalCells);
      this.bfsQueue = new Int32Array(totalCells);
      this.stampGen = 1;
    }
    this.stampGen += 1;
    if (this.stampGen >= 0x7ffffff0) {
      this.visitStamp.fill(0);
      this.libStamp.fill(0);
      this.stampGen = 1;
    }
  }

  /**
   * 중력 바둑 모드(Gravity Go)에서 (x, y) 열의 가장 낮은 비어있는 Z좌표를 찾습니다.
   * 열이 가득 차 있으면 -1을 반환합니다.
   */
  public resolveDropZ(board: BoardState, x: number, y: number): number {
    for (let z = 0; z < board.size; z++) {
      if (board.get(x, y, z) === 0) return z;
    }
    return -1;
  }

  /**
   * 내부 고속 그룹/활로 탐색 (외부 할당 최소화)
   */
  private scanGroup(
    board: BoardState,
    startIdx: number,
    collectLiberties: boolean
  ): { player: Player; stoneIndices: number[]; liberties: number[]; libertyCount: number } | null {
    const player = board.getByIndex(startIdx);
    if (player === 0) return null;

    this.ensureBuffers(board.totalCells);
    const vStamp = this.stampGen;
    const visit = this.visitStamp;
    const lib = this.libStamp;
    const q = this.bfsQueue;

    visit[startIdx] = vStamp;
    q[0] = startIdx;
    let head = 0;
    let tail = 1;
    const stoneIndices: number[] = [];
    const liberties: number[] = [];
    let libertyCount = 0;

    while (head < tail) {
      const curr = q[head++];
      stoneIndices.push(curr);
      const neighbors = board.getNeighborIndices(curr);
      for (let i = 0; i < neighbors.length; i++) {
        const nIdx = neighbors[i];
        const val = board.cells[nIdx];
        if (val === 0) {
          if (lib[nIdx] !== vStamp) {
            lib[nIdx] = vStamp;
            libertyCount++;
            if (collectLiberties) liberties.push(nIdx);
          }
        } else if (val === player && visit[nIdx] !== vStamp) {
          visit[nIdx] = vStamp;
          q[tail++] = nIdx;
        }
      }
    }

    return { player, stoneIndices, liberties, libertyCount };
  }

  /** 지정 좌표가 속한 돌 무리와 활로 정보를 반환합니다. */
  public getGroupAndLiberties(
    board: BoardState,
    x: number,
    y: number,
    z: number
  ): GroupInfo | null {
    if (!board.isInBounds(x, y, z)) return null;
    const res = this.scanGroup(board, board.toIndex(x, y, z), true);
    if (!res) return null;
    return {
      player: res.player,
      stoneIndices: res.stoneIndices,
      stones: res.stoneIndices.map((idx) => board.fromIndex(idx)),
      liberties: res.liberties,
      libertyCount: res.libertyCount,
    };
  }

  /**
   * 착수를 커밋하지 않고 합법성, 포획 예정 돌, 결과 활로 수를 시뮬레이션합니다.
   */
  public inspectMove(
    board: BoardState,
    x: number,
    y: number,
    z: number,
    player: Player,
    mode: GameMode
  ): MoveInspection {
    const rawTarget: Coord3D = { x, y, z };

    if (board.gameOver) {
      return {
        legal: false,
        reason: '대국이 종료되었습니다',
        target: rawTarget,
        captures: [],
        captureIndices: [],
        resultingLiberties: 0,
        groupSize: 0,
      };
    }

    if (!board.isInBounds(x, y, z)) {
      return {
        legal: false,
        reason: '보드 범위를 벗어났습니다',
        target: rawTarget,
        captures: [],
        captureIndices: [],
        resultingLiberties: 0,
        groupSize: 0,
      };
    }

    let targetZ = z;
    if (mode === 'gravity') {
      targetZ = this.resolveDropZ(board, x, y);
      if (targetZ === -1) {
        return {
          legal: false,
          reason: '해당 (X, Y) 열이 가득 찼습니다',
          target: { x, y, z: board.size - 1 },
          captures: [],
          captureIndices: [],
          resultingLiberties: 0,
          groupSize: 0,
        };
      }
    } else if (board.get(x, y, z) !== 0) {
      return {
        legal: false,
        reason: '이미 돌이 놓인 자리입니다',
        target: rawTarget,
        captures: [],
        captureIndices: [],
        resultingLiberties: 0,
        groupSize: 0,
      };
    }

    const target: Coord3D = { x, y, z: targetZ };
    const targetIdx = board.toIndex(x, y, targetZ);
    const opponent = opponentOf(player);

    const prevHash = board.zobristHash;
    board.setCellRaw(targetIdx, player);

    const captureIndices: number[] = [];
    const checkedOpp = new Set<number>();
    const neighbors = board.getNeighborIndices(targetIdx);

    for (let i = 0; i < neighbors.length; i++) {
      const nIdx = neighbors[i];
      if (board.cells[nIdx] !== opponent || checkedOpp.has(nIdx)) continue;
      const grp = this.scanGroup(board, nIdx, false);
      if (!grp) continue;
      for (let j = 0; j < grp.stoneIndices.length; j++) {
        checkedOpp.add(grp.stoneIndices[j]);
      }
      if (grp.libertyCount === 0) {
        for (let j = 0; j < grp.stoneIndices.length; j++) {
          captureIndices.push(grp.stoneIndices[j]);
        }
      }
    }

    for (let i = 0; i < captureIndices.length; i++) {
      board.setCellRaw(captureIndices[i], 0);
    }

    const selfGroup = this.scanGroup(board, targetIdx, false);
    const resultingLiberties = selfGroup ? selfGroup.libertyCount : 0;
    const groupSize = selfGroup ? selfGroup.stoneIndices.length : 1;
    const nextHash = board.zobristHash;

    // 보드 원상 복구
    for (let i = 0; i < captureIndices.length; i++) {
      board.setCellRaw(captureIndices[i], opponent);
    }
    board.setCellRaw(targetIdx, 0);
    board.zobristHash = prevHash;

    if (!this.allowSuicide && resultingLiberties === 0) {
      return {
        legal: false,
        reason: '자살 수 금지 (활로 0)',
        target,
        captures: [],
        captureIndices: [],
        resultingLiberties: 0,
        groupSize,
      };
    }

    if (this.useSuperko && board.positionHistory.has(nextHash)) {
      return {
        legal: false,
        reason: '동형반복(Superko) 금지',
        target,
        captures: [],
        captureIndices: [],
        resultingLiberties,
        groupSize,
      };
    }

    return {
      legal: true,
      target,
      captures: captureIndices.map((idx) => board.fromIndex(idx)),
      captureIndices,
      resultingLiberties,
      groupSize,
    };
  }

  /**
   * 착수를 실행하고 결과를 반환합니다.
   */
  public applyMove(
    board: BoardState,
    x: number,
    y: number,
    z: number,
    mode: GameMode,
    player: Player = board.currentPlayer,
    playerName?: string
  ): { ok: true; record: MoveRecord; inspection: MoveInspection } | { ok: false; reason: string } {
    const inspection = this.inspectMove(board, x, y, z, player, mode);
    if (!inspection.legal) {
      return { ok: false, reason: inspection.reason ?? '착수할 수 없는 위치입니다' };
    }

    const prevHash = board.zobristHash;
    const prevCurrentPlayer = board.currentPlayer;
    const prevLastMove = board.lastMove;
    const prevMoveCount = board.moveCount;
    const prevConsecutivePasses = board.consecutivePasses;
    const prevGameOver = board.gameOver;
    const prevResignedBy = board.resignedBy;

    const targetIdx = board.toIndex(
      inspection.target.x,
      inspection.target.y,
      inspection.target.z
    );
    board.setCellRaw(targetIdx, player);

    for (let i = 0; i < inspection.captureIndices.length; i++) {
      board.setCellRaw(inspection.captureIndices[i], 0);
    }

    board.captures[player] += inspection.captureIndices.length;
    board.moveCount += 1;
    board.consecutivePasses = 0;

    const record: MoveRecord = {
      player,
      coord: { ...inspection.target },
      captured: inspection.captures.map((c) => ({ ...c })),
      moveNumber: board.moveCount,
      timestamp: Date.now(),
      playerName,
    };

    const hadHash = board.positionHistory.has(board.zobristHash);
    if (!hadHash) {
      board.positionHistory.add(board.zobristHash);
    }

    board.pushDelta({
      placedIndex: targetIdx,
      placedPlayer: player,
      capturedIndices: inspection.captureIndices.slice(),
      prevCurrentPlayer,
      prevLastMove,
      prevMoveCount,
      prevConsecutivePasses,
      prevGameOver,
      prevResignedBy,
      prevHash,
      addedHash: hadHash ? null : board.zobristHash,
    });

    board.lastMove = record;
    board.history.push(record);
    board.advanceTurn();

    return { ok: true, record, inspection };
  }

  /** 패스(한 수 쉼) 처리: 2연속 패스 시 대국을 종료합니다. */
  public applyPass(board: BoardState, playerName?: string): MoveRecord {
    const player = board.currentPlayer;
    board.pushDelta({
      placedIndex: -1,
      placedPlayer: player,
      capturedIndices: [],
      prevCurrentPlayer: board.currentPlayer,
      prevLastMove: board.lastMove,
      prevMoveCount: board.moveCount,
      prevConsecutivePasses: board.consecutivePasses,
      prevGameOver: board.gameOver,
      prevResignedBy: board.resignedBy,
      prevHash: board.zobristHash,
      addedHash: null,
    });

    board.moveCount += 1;
    board.consecutivePasses += 1;

    const record: MoveRecord = {
      player,
      coord: null,
      captured: [],
      moveNumber: board.moveCount,
      timestamp: Date.now(),
      playerName,
    };
    board.lastMove = record;
    board.history.push(record);

    if (board.consecutivePasses >= 2) {
      board.gameOver = true;
    } else {
      board.advanceTurn();
    }

    return record;
  }

  /** 기권(Resign) 처리 */
  public applyResign(board: BoardState, player: Player): void {
    board.gameOver = true;
    board.resignedBy = player;
  }

  /**
   * [AI 플러그인 인터페이스] 현재 국면에서 합법 수 목록을 반환합니다.
   * 19×19×19에서는 `maxSamples`를 지정하여 후보군을 고속으로 제한할 수 있습니다.
   */
  public getLegalMoves(
    board: BoardState,
    player: Player,
    mode: GameMode,
    maxSamples = Infinity
  ): Coord3D[] {
    const moves: Coord3D[] = [];
    if (board.gameOver) return moves;

    if (mode === 'gravity') {
      for (let y = 0; y < board.size; y++) {
        for (let x = 0; x < board.size; x++) {
          const z = this.resolveDropZ(board, x, y);
          if (z === -1) continue;
          const info = this.inspectMove(board, x, y, z, player, mode);
          if (info.legal) {
            moves.push(info.target);
            if (moves.length >= maxSamples) return moves;
          }
        }
      }
      return moves;
    }

    for (let z = 0; z < board.size; z++) {
      for (let y = 0; y < board.size; y++) {
        for (let x = 0; x < board.size; x++) {
          if (board.get(x, y, z) !== 0) continue;
          const info = this.inspectMove(board, x, y, z, player, mode);
          if (info.legal) {
            moves.push(info.target);
            if (moves.length >= maxSamples) return moves;
          }
        }
      }
    }
    return moves;
  }

  /**
   * 3차원 면적 기반(Area Scoring + Flood-Fill) 계가 함수.
   * 기권/시간초과 종료 시 즉시 승자를 확정하여 반환합니다.
   */
  public computeScore(
    board: BoardState,
    reason: 'score' | 'resign' | 'timeout' = 'score'
  ): ScoreBreakdown {
    let p1Stones = 0;
    let p2Stones = 0;
    let p1Territory = 0;
    let p2Territory = 0;

    const visited = new Uint8Array(board.totalCells);
    this.ensureBuffers(board.totalCells);
    const q = this.bfsQueue;

    for (let i = 0; i < board.totalCells; i++) {
      const val = board.cells[i];
      if (val === 1) {
        p1Stones++;
        continue;
      }
      if (val === 2) {
        p2Stones++;
        continue;
      }
      if (visited[i]) continue;

      let head = 0;
      let tail = 1;
      q[0] = i;
      visited[i] = 1;
      let regionSize = 0;
      let touchesP1 = false;
      let touchesP2 = false;

      while (head < tail) {
        const curr = q[head++];
        regionSize++;
        const neighbors = board.getNeighborIndices(curr);
        for (let j = 0; j < neighbors.length; j++) {
          const nIdx = neighbors[j];
          const nVal = board.cells[nIdx];
          if (nVal === 1) touchesP1 = true;
          else if (nVal === 2) touchesP2 = true;
          else if (!visited[nIdx]) {
            visited[nIdx] = 1;
            q[tail++] = nIdx;
          }
        }
      }

      if (touchesP1 && !touchesP2) p1Territory += regionSize;
      else if (touchesP2 && !touchesP1) p2Territory += regionSize;
    }

    const p1Total = p1Stones + p1Territory;
    const p2Total = p2Stones + p2Territory + this.komi;
    let winner: Player | 0 = p1Total > p2Total ? 1 : p2Total > p1Total ? 2 : 0;

    if (board.resignedBy !== null) {
      winner = opponentOf(board.resignedBy);
    }

    return {
      p1Stones,
      p2Stones,
      p1Territory,
      p2Territory,
      p1Captures: board.captures[1],
      p2Captures: board.captures[2],
      komi: this.komi,
      p1Total,
      p2Total,
      winner,
      reason: board.resignedBy !== null ? (reason === 'timeout' ? 'timeout' : 'resign') : reason,
      resignedBy: board.resignedBy ?? undefined,
    };
  }
}
