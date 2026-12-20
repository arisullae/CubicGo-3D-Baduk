import { useEffect, useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';

interface SourceModalProps {
  open: boolean;
  onClose: () => void;
}

export function SourceModal({ open, onClose }: SourceModalProps) {
  const [source, setSource] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || source) return;
    setLoading(true);
    setError(null);
    fetch('/3d-go-standalone.html')
      .then((res) => {
        if (!res.ok) throw new Error('단일 HTML 파일을 불러오지 못했습니다.');
        return res.text();
      })
      .then((text) => setSource(text))
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [open, source]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!source) return;
    try {
      await navigator.clipboard.writeText(source);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('클립보드 복사에 실패했습니다. 다운로드 버튼을 이용해 주세요.');
    }
  };

  const handleDownload = () => {
    if (!source) return;
    const blob = new Blob([source], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cubicgo-3d.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(2, 6, 23, 0.78)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="source-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[84vh] flex flex-col rounded-2xl border border-slate-700/80 overflow-hidden"
        style={{ backgroundColor: '#0f172a' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-800">
          <div className="min-w-0">
            <h2 id="source-modal-title" className="font-display text-base font-semibold text-slate-100 truncate">
              단일 HTML 파일 (cubicgo-3d.html)
            </h2>
            <p className="text-xs text-slate-400 truncate">
              Tailwind CSS CDN · Three.js CDN Import Map · BoardState / RuleEngine / Renderer3D / GameController
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!source}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 text-slate-200 hover:border-sky-400/60 hover:text-white disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-sky-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? '복사됨' : '전체 복사'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={!source}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              다운로드
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
              aria-label="닫기"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto code-scroll p-4 bg-slate-950/80">
          {loading && <div className="text-xs text-slate-400 py-8 text-center">소스 코드를 불러오는 중...</div>}
          {error && <div className="text-xs text-rose-400 py-8 text-center">{error}</div>}
          {!loading && !error && source && (
            <pre className="font-mono-num text-[11px] leading-5 text-slate-300 whitespace-pre">
              {source}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
