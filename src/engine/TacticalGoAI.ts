/**
 * TacticalGoAI — 3차원 바둑용 내장 전술 휴리스틱 AI 플러그인.
 *
 * [19×19×19 성능 설계]
 * - 보드 크기가 커질수록 전체 교차점을 모두 검사하는 대신,
 *   기존 착수 지점 주변(반경 2) + 중심부 후보를 우선 샘플링하여
 *   19×19×19에서도 브라우저 멈춤 없이 수십 ms 내로 응수합니다.
 */

import { BoardState } from './BoardState';
import { RuleEngine } from './RuleEngine';
import {
  AIAgent,
  AIDifficulty,
  Coord3D,
  GameMode,
  Player,
  opponentOf,
} from './types';

export class TacticalGoAI implements AIAgent {
  public readonly name: string;
  public readonly difficulty: AIDifficulty;

  constructor(difficulty: AIDifficulty = 'medium') {
    this.difficulty = difficulty;
    const label =
      difficulty === 'easy' ? '입문' : difficulty === 'hard' ? '고수' : '중급';
    this.name = `CubicBot (${label})`;
  }

  private gatherCandidates(
    board: BoardState,
    ruleEngine: RuleEngine,
    mode: GameMode
  ): Coord3D[] {
    const size = board.size;
    const candidateSet = new Set<number>();
    const addCandidate = (x: number, y: number, z: number) => {
      if (!board.isInBounds(x, y, z)) return;
      if (mode === 'gravity') {
        const dz = ruleEngine.resolveDropZ(board, x, y);
        if (dz >= 0) candidateSet.add(board.toIndex(x, y, dz));
      } else if (board.get(x, y, z) === 0) {
        candidateSet.add(board.toIndex(x, y, z));
      }
    };

    // 중력 모드 또는 소형 보드는 전체 후보를 빠르게 수집
    if (mode === 'gravity' || board.totalCells <= 343) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (mode === 'gravity') {
            addCandidate(x, y, 0);
          } else {
            for (let z = 0; z < size; z++) {
              if (board.get(x, y, z) === 0) {
                candidateSet.add(board.toIndex(x, y, z));
              }
            }
          }
        }
      }
      return Array.from(candidateSet, (idx) => board.fromIndex(idx));
    }

    // 9×9×9 ~ 19×19×19 자유 착수: 기존 돌 주변 국지 후보 + 중심/화점 후보 샘플링
    const c = Math.floor(size / 2);
    const radius = size >= 13 ? 1 : 2;

    if (board.stoneCount === 0) {
      addCandidate(c, c, c);
      addCandidate(c, c, Math.max(0, c - 1));
      addCandidate(Math.max(1, Math.floor(size * 0.25)), Math.max(1, Math.floor(size * 0.25)), c);
      addCandidate(Math.min(size - 2, Math.floor(size * 0.75)), Math.min(size - 2, Math.floor(size * 0.75)), c);
    } else {
      for (let i = 0; i < board.totalCells; i++) {
        if (board.cells[i] === 0) continue;
        const p = board.fromIndex(i);
        for (let dz = -radius; dz <= radius; dz++) {
          for (let dy = -radius; dy <= radius; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {
              if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > radius + 1) continue;
              addCandidate(p.x + dx, p.y + dy, p.z + dz);
            }
          }
        }
      }
      // 중심부 영향력 확보를 위한 소수의 무작위 빈 공간 추가
      const extra = 28;
      for (let k = 0; k < extra; k++) {
        const rx = Math.floor(Math.random() * size);
        const ry = Math.floor(Math.random() * size);
        const rz = Math.floor(Math.random() * size);
        addCandidate(rx, ry, rz);
      }
    }

    const list = Array.from(candidateSet, (idx) => board.fromIndex(idx));
    const maxEval = this.difficulty === 'hard' ? 180 : this.difficulty === 'medium' ? 110 : 60;
    if (list.length <= maxEval) return list;

    // 셔플 후 상위 maxEval개만 평가
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list.slice(0, maxEval);
  }

  private scoreCandidate(
    board: BoardState,
    ruleEngine: RuleEngine,
    mode: GameMode,
    player: Player,
    coord: Coord3D
  ): number {
    const insp = ruleEngine.inspectMove(board, coord.x, coord.y, coord.z, player, mode);
    if (!insp.legal) return -1e9;

    const opp = opponentOf(player);
    const t = insp.target;
    const tIdx = board.toIndex(t.x, t.y, t.z);
    const center = (board.size - 1) / 2;

    let score = 0;

    // 1. 즉시 포획 보너스 (최우선)
    if (insp.captures.length > 0) {
      score += 45 + insp.captures.length * 38;
    }

    // 2. 인접 상대 단수(활로 1) 공격 & 아군 단수 구출 판단
    const neighbors = board.getNeighborIndices(tIdx);
    let friendlyAdj = 0;
    let oppAdj = 0;
    let savesOwnAtari = false;
    let putsOppInAtari = false;

    for (let i = 0; i < neighbors.length; i++) {
      const nIdx = neighbors[i];
      const v = board.cells[nIdx];
      if (v === 0) continue;
      const nc = board.fromIndex(nIdx);
      const grp = ruleEngine.getGroupAndLiberties(board, nc.x, nc.y, nc.z);
      if (!grp) continue;

      if (v === player) {
        friendlyAdj++;
        if (grp.libertyCount === 1 && insp.resultingLiberties > 1) {
          savesOwnAtari = true;
          score += 22 + grp.stoneIndices.length * 5;
        }
      } else if (v === opp) {
        oppAdj++;
        if (grp.libertyCount === 2) {
          putsOppInAtari = true;
          score += 18 + grp.stoneIndices.length * 4;
        }
      }
    }

    // 3. 자기 자신의 활로 수 평가 (자충수 회피)
    if (insp.resultingLiberties === 1 && insp.captures.length === 0) {
      score -= 26;
    } else {
      score += Math.min(insp.resultingLiberties, 8) * 2.2;
    }

    // 4. 과도한 뭉침(자신의 집 메우기) 회피
    if (friendlyAdj >= 4 && oppAdj === 0) {
      score -= 18;
    } else if (friendlyAdj >= 1 && oppAdj >= 1) {
      score += 6; // 접전/끊기·연결 지점 선호
    }

    // 5. 중심 지향(3D 체비쇼프/유클리드 거리)
    const dist = Math.hypot(t.x - center, t.y - center, t.z - center);
    const maxDist = Math.max(1, center * Math.sqrt(3));
    score += (1 - dist / maxDist) * 10;

    if (savesOwnAtari || putsOppInAtari) {
      score += 4;
    }

    // 6. 난이도별 무작위 노이즈
    const noiseAmp =
      this.difficulty === 'easy' ? 28 : this.difficulty === 'medium' ? 6.5 : 1.2;
    score += (Math.random() - 0.5) * noiseAmp;

    return score;
  }

  public async selectMove(
    boardRaw: unknown,
    ruleEngineRaw: unknown,
    mode: GameMode,
    player: Player
  ): Promise<Coord3D | null> {
    const board = boardRaw as BoardState;
    const ruleEngine = ruleEngineRaw as RuleEngine;

    // UI 렌더링이 멈추지 않도록 짧은 지연 부여
    await new Promise((resolve) => window.setTimeout(resolve, 260));

    const candidates = this.gatherCandidates(board, ruleEngine, mode);
    if (candidates.length === 0) return null;

    let bestMove: Coord3D | null = null;
    let bestScore = -1e9 + 1;

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const sc = this.scoreCandidate(board, ruleEngine, mode, player, c);
      if (sc > bestScore) {
        bestScore = sc;
        bestMove = c;
      }
    }

    // 너무 불리한 수뿐이라면 패스 고려
    if (bestMove === null || bestScore < -35) return null;
    return bestMove;
  }
}
