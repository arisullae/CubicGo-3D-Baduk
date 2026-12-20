import { X } from 'lucide-react';

interface RulesModalProps {
  open: boolean;
  onClose: () => void;
}

export function RulesModal({ open, onClose }: RulesModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(2, 6, 23, 0.74)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="rules-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-slate-700/80 p-6 text-sm text-slate-300 leading-relaxed"
        style={{ backgroundColor: '#0f172a' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <h2 id="rules-modal-title" className="font-display text-lg font-semibold text-slate-100">
            3차원 바둑 규칙 및 오픈소스 확장 안내
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
            aria-label="닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3.5">
          <div>
            <h3 className="text-xs font-semibold text-sky-300 mb-1">가변 격자(3~19)와 활로</h3>
            <p className="text-slate-300">
              최소 3×3×3부터 최대 19×19×19(6,859 교차점)까지 지원하며, 각 교차점은 상·하·좌·우·전·후 최대 6개의 이웃(활로)을 가집니다. 11 이상 대형 판은 GPU 인스턴싱으로 렌더링되며, 자유 착수 전환 시 내부 확인을 위해 Z1 층 슬라이스가 자동으로 켜집니다.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-violet-300 mb-1">포획, 자살 수 및 동형반복 금지</h3>
            <p className="text-slate-300">
              활로가 0이 된 상대방 무리는 즉시 포획되어 제거됩니다. 착수 후 자신의 무리 활로가 0이 되는 자살 수와 이전 국면을 그대로 반복하는 수(64비트 Zobrist Positional Superko)는 금지되며, 연속 패스·기권·시간 패로 대국이 종료됩니다.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-slate-100 mb-1">게임 모드와 Z축 슬라이서</h3>
            <p className="text-slate-300">
              자유 착수 모드에서는 Z층 슬라이서를 이용해 원하는 층만 선명하게 띄우고 내부 교차점을 정확히 클릭할 수 있습니다. 중력 바둑 모드에서는 (X, Y) 열의 가장 낮은 비어있는 Z층으로 돌이 낙하합니다.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-emerald-300 mb-1">대국 참여 및 영상 촬영</h3>
            <p className="text-slate-300">
              로컬 2인, 내장 전술 AI(초급·중급·고급), 같은 브라우저 멀티탭 대국 방(참가자/관전·초대 링크) 모드를 지원하며 대국별 초시계 설정이 가능합니다. 상단 영상 촬영 메뉴로 HUD 오버레이·마이크 음성 포함 녹화(WebM/MP4) 및 PNG 스크린샷 저장이 가능합니다.
            </p>
          </div>

          <div className="pt-2 border-t border-slate-800">
            <h3 className="text-xs font-semibold text-slate-200 mb-1">오픈소스 모듈 구조</h3>
            <p className="text-xs text-slate-400 font-mono-num leading-relaxed">
              BoardState (Int8Array/Zobrist/Delta Undo) · RuleEngine (무할당 BFS/포획/Superko/계가) · Renderer3D (InstancedMesh/슬라이서) · TacticalGoAI · RoomSync · MatchRecorder · GameController
            </p>
          </div>

          <div className="text-xs text-slate-400">
            단축키: <span className="font-mono-num text-sky-300">H</span> 하단 컨트롤 숨기기 · 드래그 회전 · 스크롤 확대/축소 · 우클릭 드래그 이동
          </div>
        </div>
      </div>
    </div>
  );
}
