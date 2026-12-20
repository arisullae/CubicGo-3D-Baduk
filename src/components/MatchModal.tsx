import { useEffect, useState } from 'react';
import { Check, Copy, Download, LogOut, Play, Users, X } from 'lucide-react';
import {
  SAMPLE_GAMES_ALL,
  SampleGame,
  downloadSampleGameJson,
} from '../data/sampleGames';
import {
  AIDifficulty,
  GameUIState,
  ParticipantSeat,
  Player,
  TurnClockOption,
  formatCoordLabel,
} from '../engine/types';

export type MatchModalTab = 'local' | 'ai' | 'room' | 'history';

interface MatchModalProps {
  open: boolean;
  initialTab?: MatchModalTab;
  ui: GameUIState;
  onClose: () => void;
  onStartLocal: (names: { 1: string; 2: string }, clock: TurnClockOption) => void;
  onStartAI: (humanName: string, aiSeat: Player, diff: AIDifficulty, clock: TurnClockOption) => void;
  onCreateRoom: (hostName: string, seat: ParticipantSeat, clock: TurnClockOption) => string;
  onJoinRoom: (roomCode: string, name: string, seat: ParticipantSeat) => void;
  onLeaveRoom: () => void;
  onLoadSampleGame: (game: SampleGame, autoPlay: boolean) => void;
}

const CLOCK_OPTIONS: Array<{ value: TurnClockOption; label: string }> = [
  { value: 0, label: '무제한' },
  { value: 30, label: '30초' },
  { value: 60, label: '1분' },
  { value: 180, label: '3분' },
  { value: 300, label: '5분' },
];

export function MatchModal({
  open,
  initialTab,
  ui,
  onClose,
  onStartLocal,
  onStartAI,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onLoadSampleGame,
}: MatchModalProps) {
  const [tab, setTab] = useState<MatchModalTab>(
    initialTab ?? (ui.match.matchType === 'room' ? 'room' : ui.match.matchType === 'ai' ? 'ai' : 'local')
  );

  useEffect(() => {
    if (open && initialTab) {
      setTab(initialTab);
    }
  }, [open, initialTab]);
  const [p1Name, setP1Name] = useState(ui.match.playerNames[1]);
  const [p2Name, setP2Name] = useState(ui.match.playerNames[2]);
  const [humanName, setHumanName] = useState('도전자');
  const [aiSeat, setAiSeat] = useState<Player>(2);
  const [aiDiff, setAiDiff] = useState<AIDifficulty>(ui.match.aiDifficulty);
  const [clockSec, setClockSec] = useState<TurnClockOption>(ui.match.turnClockSeconds);

  const [roomName, setRoomName] = useState('참가자');
  const [roomSeat, setRoomSeat] = useState<ParticipantSeat>(1);
  const [joinCode, setJoinCode] = useState(ui.match.roomCode ?? '');
  const [joinSeat, setJoinSeat] = useState<ParticipantSeat>(2);
  const [copiedCode, setCopiedCode] = useState(false);

  if (!open) return null;

  const copyRoomLink = async () => {
    if (!ui.match.roomCode) return;
    try {
      const url = `${window.location.origin}${window.location.pathname}?room=${ui.match.roomCode}`;
      await navigator.clipboard.writeText(url);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // 클립보드 권한 없음 무시
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(2, 6, 23, 0.78)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="match-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-slate-700/80 overflow-hidden flex flex-col max-h-[85vh]"
        style={{ backgroundColor: '#0f172a' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-sky-400" />
            <h2 id="match-modal-title" className="font-display text-base font-semibold text-slate-100">
              대국 참여 및 기보
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 탭 메뉴 */}
        <div className="px-5 pt-3 flex items-center gap-1 border-b border-slate-800">
          {(
            [
              ['local', '로컬 2인'],
              ['ai', 'AI 대국'],
              ['room', '대국 방 참여'],
              ['history', `기보 (${ui.history.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                tab === key
                  ? 'border-sky-400 text-sky-300'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="p-5 overflow-y-auto code-scroll text-sm text-slate-200 space-y-4">
          {/* 공통 제한 시간 선택 (기보 탭 제외) */}
          {tab !== 'history' && (
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">대국 제한 시간 (1인당)</label>
              <div className="flex flex-wrap gap-1.5">
                {CLOCK_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setClockSec(opt.value)}
                    className={`px-2.5 py-1 text-xs rounded-lg border transition-colors ${
                      clockSec === opt.value
                        ? 'border-sky-400/60 bg-sky-500/20 text-sky-300'
                        : 'border-slate-700 text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'local' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-sky-300 mb-1">Player 1 (블루 · 선공)</label>
                  <input
                    type="text"
                    maxLength={18}
                    value={p1Name}
                    onChange={(e) => setP1Name(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-sky-400"
                    placeholder="Player 1"
                  />
                </div>
                <div>
                  <label className="block text-xs text-violet-300 mb-1">Player 2 (퍼플 · 후공)</label>
                  <input
                    type="text"
                    maxLength={18}
                    value={p2Name}
                    onChange={(e) => setP2Name(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-violet-400"
                    placeholder="Player 2"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onStartLocal({ 1: p1Name, 2: p2Name }, clockSec);
                  onClose();
                }}
                className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-medium text-xs transition-colors"
              >
                로컬 2인 대국 시작
              </button>
            </div>
          )}

          {tab === 'ai' && (
            <div className="space-y-3.5">
              <div>
                <label className="block text-xs text-slate-400 mb-1">참가자 이름</label>
                <input
                  type="text"
                  maxLength={18}
                  value={humanName}
                  onChange={(e) => setHumanName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white focus:outline-none focus:border-sky-400"
                  placeholder="도전자"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">내 진영 선택</label>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAiSeat(2)}
                      className={`flex-1 py-1.5 text-xs rounded-lg border transition-colors ${
                        aiSeat === 2
                          ? 'border-sky-400/60 bg-sky-500/20 text-sky-300'
                          : 'border-slate-700 text-slate-400'
                      }`}
                    >
                      P1 (선공)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAiSeat(1)}
                      className={`flex-1 py-1.5 text-xs rounded-lg border transition-colors ${
                        aiSeat === 1
                          ? 'border-violet-400/60 bg-violet-500/20 text-violet-300'
                          : 'border-slate-700 text-slate-400'
                      }`}
                    >
                      P2 (후공)
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">AI 난이도</label>
                  <div className="flex gap-1">
                    {(
                      [
                        ['easy', '입문'],
                        ['medium', '중급'],
                        ['hard', '고수'],
                      ] as const
                    ).map(([d, label]) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setAiDiff(d)}
                        className={`flex-1 py-1.5 text-xs rounded-lg border transition-colors ${
                          aiDiff === d
                            ? 'border-sky-400/60 bg-sky-500/20 text-sky-300'
                            : 'border-slate-700 text-slate-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  onStartAI(humanName, aiSeat, aiDiff, clockSec);
                  onClose();
                }}
                className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-medium text-xs transition-colors"
              >
                AI 대국 시작
              </button>
            </div>
          )}

          {tab === 'room' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-400 leading-relaxed">
                동일 브라우저의 여러 탭/창 간에 BroadcastChannel로 실시간 착수·관전을 동기화합니다. 방 코드를 다른 탭에 입력하거나 초대 링크를 열어 참여하세요.
              </p>

              {ui.match.matchType === 'room' && ui.match.roomCode && (
                <div className="p-3.5 rounded-xl border border-sky-400/35 bg-sky-500/10 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs text-sky-300">활성 대국 방</div>
                      <div className="font-mono-num text-base font-semibold text-white">
                        {ui.match.roomCode}
                        <span className="ml-2 text-xs font-normal text-slate-300">
                          내 좌석: {ui.match.localSeat === 'spectator' ? '관전' : `P${ui.match.localSeat}`}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={copyRoomLink}
                        className="flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-sky-400/40 text-sky-200 hover:bg-sky-500/20 transition-colors"
                      >
                        {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedCode ? '복사됨' : '링크 복사'}
                      </button>
                      <button
                        type="button"
                        onClick={onLeaveRoom}
                        className="flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-700 text-slate-300 hover:text-rose-300 hover:border-rose-400/40 transition-colors"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        나가기
                      </button>
                    </div>
                  </div>
                  <div className="text-xs text-slate-300 flex flex-wrap gap-x-3 gap-y-1">
                    {ui.peers.map((p) => (
                      <span key={p.clientId} className="font-mono-num">
                        {p.name} ({p.seat === 'spectator' ? '관전' : `P${p.seat}`})
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* 새 방 만들기 */}
              <div className="pt-2 border-t border-slate-800 space-y-2.5">
                <div className="text-xs font-medium text-slate-200">새 대국 방 만들기</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    maxLength={18}
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="방장 닉네임"
                    className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                  <select
                    value={roomSeat}
                    onChange={(e) =>
                      setRoomSeat(
                        e.target.value === 'spectator' ? 'spectator' : (Number(e.target.value) as Player)
                      )
                    }
                    className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-sky-400"
                  >
                    <option value={1}>P1 (블루 · 선공) 좌석</option>
                    <option value={2}>P2 (퍼플 · 후공) 좌석</option>
                    <option value="spectator">관전 좌석</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const code = onCreateRoom(roomName, roomSeat, clockSec);
                    setJoinCode(code);
                  }}
                  className="w-full py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-medium text-xs transition-colors"
                >
                  방 생성하기
                </button>
              </div>

              {/* 기존 방 참여하기 */}
              <div className="pt-2 border-t border-slate-800 space-y-2.5">
                <div className="text-xs font-medium text-slate-200">방 코드로 참여 / 관전</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    maxLength={10}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="예: GO-4821"
                    className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono-num text-white focus:outline-none focus:border-violet-400"
                  />
                  <select
                    value={joinSeat}
                    onChange={(e) =>
                      setJoinSeat(
                        e.target.value === 'spectator' ? 'spectator' : (Number(e.target.value) as Player)
                      )
                    }
                    className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-violet-400"
                  >
                    <option value={2}>P2 참여</option>
                    <option value={1}>P1 참여</option>
                    <option value="spectator">관전 참여</option>
                  </select>
                  <button
                    type="button"
                    disabled={!joinCode.trim()}
                    onClick={() => {
                      onJoinRoom(joinCode, roomName, joinSeat);
                      onClose();
                    }}
                    className="py-2 rounded-lg bg-violet-500 hover:bg-violet-400 disabled:opacity-40 text-white font-medium text-xs transition-colors"
                  >
                    참여하기
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'history' && (
            <div className="space-y-4">
              {/* AI 예시 대국 기보 (9×9×9 · 19×19×19) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-sky-300">
                    AI 간 예시 대국 기보 ({SAMPLE_GAMES_ALL.length}국 · 9×9×9 / 19×19×19)
                  </h3>
                  <span className="text-[11px] text-slate-400">규칙 검증 완료</span>
                </div>
                <div className="space-y-2">
                  {SAMPLE_GAMES_ALL.map((g) => (
                    <div
                      key={g.id}
                      className="rounded-xl border border-slate-700/80 bg-slate-900/70 p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-100">{g.title}</div>
                          <div className="text-[11px] font-mono-num text-sky-300/90 mt-0.5">
                            {g.subtitle}
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                          {g.winnerSummary}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-relaxed">{g.description}</p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            onLoadSampleGame(g, true);
                            onClose();
                          }}
                          className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          자동 재생
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onLoadSampleGame(g, false);
                            onClose();
                          }}
                          className="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-slate-700 text-slate-200 hover:border-sky-400/50 transition-colors"
                        >
                          전체 불러오기
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadSampleGameJson(g)}
                          className="flex items-center gap-1 px-2 py-1 text-[11px] rounded-lg border border-slate-700 text-slate-400 hover:text-slate-100 transition-colors ml-auto"
                          title="JSON 기보 파일 다운로드"
                        >
                          <Download className="w-3 h-3" />
                          JSON
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 현재 대국 수순 */}
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="text-xs font-medium text-slate-300">
                  현재 대국 수순 ({ui.history.length}수)
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto code-scroll">
                  {ui.history.length === 0 ? (
                    <div className="text-xs text-slate-500 py-5 text-center">
                      아직 착수 기록이 없습니다. 위 예시 기보를 불러오거나 직접 착수해 보세요.
                    </div>
                  ) : (
                    ui.history
                      .slice()
                      .reverse()
                      .map((m) => (
                        <div
                          key={m.moveNumber}
                          className="flex items-center justify-between px-3 py-1.5 rounded-lg border border-slate-800 bg-slate-900/60 text-xs font-mono-num"
                        >
                          <div className="flex items-center gap-2">
                            <span className="text-slate-500 w-7">#{m.moveNumber}</span>
                            <span className={m.player === 1 ? 'text-sky-300' : 'text-violet-300'}>
                              {m.playerName || `P${m.player}`}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-slate-300">
                            <span>{m.coord ? formatCoordLabel(m.coord) : '패스'}</span>
                            {m.captured.length > 0 && (
                              <span className="text-amber-300">포획 {m.captured.length}</span>
                            )}
                          </div>
                        </div>
                      ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
