/**
 * RoomSync — 동일 브라우저 내 멀티탭/멀티창 실시간 대국 참여 동기화 모듈.
 *
 * 별도의 외부 서버 없이 브라우저 표준 `BroadcastChannel`과 `localStorage` 스냅샷을
 * 활용해 방 생성, 코드 기반 참여(P1/P2/관전), 실시간 착수/패스/기권/리셋 동기화를 지원합니다.
 */

import { BoardSize, Coord3D, GameMode, ParticipantSeat, Player, RoomPeer } from './types';

export interface RoomStatePayload {
  roomCode: string;
  size: BoardSize;
  mode: GameMode;
  turnClockSeconds: number;
  playerNames: { 1: string; 2: string };
  moves: Array<{ p: Player; c: Coord3D | null; n?: string }>;
  resignedBy: Player | null;
  updatedAt: number;
}

export type RoomEvent =
  | { type: 'hello'; clientId: string; name: string; seat: ParticipantSeat }
  | { type: 'bye'; clientId: string }
  | { type: 'request_sync'; clientId: string }
  | { type: 'sync_state'; state: RoomStatePayload; from: string }
  | { type: 'move'; player: Player; coord: Coord3D; name: string; from: string }
  | { type: 'pass'; player: Player; name: string; from: string }
  | { type: 'resign'; player: Player; name: string; from: string }
  | { type: 'undo'; from: string }
  | { type: 'reset'; size: BoardSize; mode: GameMode; turnClockSeconds: number; from: string }
  | { type: 'config'; playerNames: { 1: string; 2: string }; from: string };

const STORAGE_PREFIX = 'cubicgo_room_';

export function generateRoomCode(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `GO-${num}`;
}

export function saveRoomSnapshot(state: RoomStatePayload): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + state.roomCode, JSON.stringify(state));
  } catch {
    // localStorage 용량 초과 무시
  }
}

export function loadRoomSnapshot(roomCode: string): RoomStatePayload | null {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + roomCode);
    if (!raw) return null;
    return JSON.parse(raw) as RoomStatePayload;
  } catch {
    return null;
  }
}

export class RoomSync {
  public readonly clientId: string;
  public roomCode: string | null = null;
  private channel: BroadcastChannel | null = null;
  private heartbeatTimer: number | null = null;
  private readonly peers = new Map<string, RoomPeer>();
  private readonly onEvent: (ev: RoomEvent) => void;
  private readonly onPeersChange: (peers: RoomPeer[]) => void;

  private myName = '참가자';
  private mySeat: ParticipantSeat = 1;

  constructor(
    onEvent: (ev: RoomEvent) => void,
    onPeersChange: (peers: RoomPeer[]) => void
  ) {
    this.clientId = `c_${Math.random().toString(36).slice(2, 10)}`;
    this.onEvent = onEvent;
    this.onPeersChange = onPeersChange;
  }

  public join(roomCode: string, name: string, seat: ParticipantSeat): void {
    this.leave();
    this.roomCode = roomCode.trim().toUpperCase();
    this.myName = name;
    this.mySeat = seat;
    this.peers.clear();

    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(`cubicgo-room:${this.roomCode}`);
      this.channel.onmessage = (msg: MessageEvent<RoomEvent>) => {
        const ev = msg.data;
        if (!ev) return;

        if (ev.type === 'hello') {
          this.peers.set(ev.clientId, {
            clientId: ev.clientId,
            name: ev.name,
            seat: ev.seat,
            lastSeen: Date.now(),
          });
          this.pruneAndEmitPeers();
        } else if (ev.type === 'bye') {
          this.peers.delete(ev.clientId);
          this.pruneAndEmitPeers();
        }
        this.onEvent(ev);
      };
    }

    this.sendHello();
    this.broadcast({ type: 'request_sync', clientId: this.clientId });

    // 주기적 존재 신호(프레즌스) 갱신
    this.heartbeatTimer = window.setInterval(() => {
      this.sendHello();
      this.pruneAndEmitPeers();
    }, 3500);

    this.pruneAndEmitPeers();
  }

  public updateIdentity(name: string, seat: ParticipantSeat): void {
    this.myName = name;
    this.mySeat = seat;
    if (this.roomCode) {
      this.sendHello();
      this.pruneAndEmitPeers();
    }
  }

  private sendHello(): void {
    this.peers.set(this.clientId, {
      clientId: this.clientId,
      name: this.myName,
      seat: this.mySeat,
      lastSeen: Date.now(),
    });
    this.broadcast({
      type: 'hello',
      clientId: this.clientId,
      name: this.myName,
      seat: this.mySeat,
    });
  }

  private pruneAndEmitPeers(): void {
    const cutoff = Date.now() - 10000;
    for (const [id, peer] of this.peers.entries()) {
      if (id !== this.clientId && peer.lastSeen < cutoff) {
        this.peers.delete(id);
      }
    }
    this.onPeersChange(Array.from(this.peers.values()));
  }

  public broadcast(event: RoomEvent): void {
    if (!this.channel) return;
    try {
      this.channel.postMessage(event);
    } catch {
      // 닫힌 채널 무시
    }
  }

  public leave(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.channel) {
      this.broadcast({ type: 'bye', clientId: this.clientId });
      this.channel.close();
      this.channel = null;
    }
    this.roomCode = null;
    this.peers.clear();
    this.onPeersChange([]);
  }
}
