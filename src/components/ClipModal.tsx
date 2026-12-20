import { Download, X } from 'lucide-react';
import { RecordedClip } from '../engine/types';

interface ClipModalProps {
  clip: RecordedClip | null;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ClipModal({ clip, onClose }: ClipModalProps) {
  if (!clip) return null;

  const handleDownload = () => {
    const a = document.createElement('a');
    a.href = clip.url;
    a.download = clip.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(2, 6, 23, 0.82)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="clip-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-2xl border border-slate-700/80 overflow-hidden flex flex-col"
        style={{ backgroundColor: '#0f172a' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
          <div>
            <h2 id="clip-modal-title" className="font-display text-base font-semibold text-white">
              촬영 완료 영상 미리보기
            </h2>
            <p className="text-xs text-slate-400 font-mono-num">
              {clip.filename} · {formatDuration(clip.durationMs)} · {formatBytes(clip.sizeBytes)}
            </p>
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

        <div className="p-4 bg-slate-950 flex items-center justify-center">
          <video
            src={clip.url}
            controls
            playsInline
            className="w-full max-h-[60vh] rounded-lg border border-slate-800 bg-black"
          />
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-700 text-slate-300 hover:text-white transition-colors"
          >
            닫기
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            영상 다운로드
          </button>
        </div>
      </div>
    </div>
  );
}
