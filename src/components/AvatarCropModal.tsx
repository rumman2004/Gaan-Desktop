/**
 * Interactive square avatar crop modal for Desktop.
 * Previews a square crop (with circular guide), resizes to 512x512 via Canvas
 * (stripping EXIF/location metadata), compresses to WebP/JPEG under 2 MB,
 * and shows upload progress, error, and retry states without blocking navigation.
 */
import { useEffect, useState } from "react";
import { Loader2, RotateCcw, Upload, X, ZoomIn } from "lucide-react";
import { Btn } from "./primitives";
import { defaultSquareCrop, loadAvatarSource, processAvatarCrop, type LoadedAvatarSource } from "../lib/avatarImage";

const PREVIEW_BOX = 260;

export function AvatarCropModal({
  file,
  onClose,
  onSaved,
}: {
  file: File;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [source, setSource] = useState<LoadedAvatarSource | null>(null);
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0); // -1..1
  const [panY, setPanY] = useState(0); // -1..1
  const [dragging, setDragging] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number; px: number; py: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let activeUrl: string | null = null;
    setError(null);
    setSource(null);
    setZoom(1);
    setPanX(0);
    setPanY(0);

    void loadAvatarSource(file)
      .then((loaded) => {
        if (cancelled) {
          URL.revokeObjectURL(loaded.objectUrl);
          return;
        }
        activeUrl = loaded.objectUrl;
        setSource(loaded);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load selected image.");
        }
      });

    return () => {
      cancelled = true;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [file]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const computeCrop = (src: LoadedAvatarSource) => {
    const base = defaultSquareCrop(src.width, src.height);
    const cropSize = Math.max(1, Math.round(base.size / zoom));
    const maxOffsetX = Math.max(0, src.width - cropSize);
    const maxOffsetY = Math.max(0, src.height - cropSize);
    const centerX = maxOffsetX / 2 + (panX * maxOffsetX) / 2;
    const centerY = maxOffsetY / 2 + (panY * maxOffsetY) / 2;
    return {
      originX: Math.max(0, Math.min(maxOffsetX, Math.round(centerX))),
      originY: Math.max(0, Math.min(maxOffsetY, Math.round(centerY))),
      size: cropSize,
    };
  };

  const handleSave = async () => {
    if (!source || busy) return;
    setBusy(true);
    setError(null);
    let previewUrlToRevoke: string | null = null;
    try {
      setStatusText("Cropping and compressing (512×512)...");
      const crop = computeCrop(source);
      const processed = await processAvatarCrop(source, crop);
      previewUrlToRevoke = processed.previewUrl;

      setStatusText("Uploading profile picture...");
      if (!window.GAAN?.authSetAvatar) {
        throw new Error("Profile picture upload requires the desktop app.");
      }
      await window.GAAN.authSetAvatar(processed.bytes, processed.contentType);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload profile picture.");
    } finally {
      if (previewUrlToRevoke) URL.revokeObjectURL(previewUrlToRevoke);
      setStatusText(null);
      setBusy(false);
    }
  };

  // Compute CSS display scale so the square crop fills PREVIEW_BOX cleanly
  const renderStyle = (() => {
    if (!source) return {};
    const baseScale = PREVIEW_BOX / Math.min(source.width, source.height);
    const scale = baseScale * zoom;
    const dispW = source.width * scale;
    const dispH = source.height * scale;
    const overflowX = Math.max(0, dispW - PREVIEW_BOX);
    const overflowY = Math.max(0, dispH - PREVIEW_BOX);
    const left = -overflowX / 2 - (panX * overflowX) / 2;
    const top = -overflowY / 2 - (panY * overflowY) / 2;
    return {
      width: `${dispW}px`,
      height: `${dispH}px`,
      left: `${left}px`,
      top: `${top}px`,
    };
  })();

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Crop profile picture"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="w-full max-w-[380px] rounded-2xl border border-hairline/15 bg-elevated p-5 shadow-2xl text-ink-hi"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[16px] font-bold">Adjust profile picture</h3>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="w-8 h-8 rounded-full grid place-items-center text-ink-dim hover:text-ink-hi hover:bg-ink-hi/[0.08]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-4">
          <div
            className={`relative overflow-hidden rounded-xl bg-black/60 border border-hairline/20 select-none ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
            style={{ width: PREVIEW_BOX, height: PREVIEW_BOX }}
            onPointerDown={(e) => {
              if (!source || busy) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(true);
              setDragStart({ x: e.clientX, y: e.clientY, px: panX, py: panY });
            }}
            onPointerMove={(e) => {
              if (!dragging || !dragStart) return;
              const dx = (dragStart.x - e.clientX) / 90;
              const dy = (dragStart.y - e.clientY) / 90;
              setPanX(Math.max(-1, Math.min(1, dragStart.px + dx)));
              setPanY(Math.max(-1, Math.min(1, dragStart.py + dy)));
            }}
            onPointerUp={() => {
              setDragging(false);
              setDragStart(null);
            }}
            onPointerCancel={() => {
              setDragging(false);
              setDragStart(null);
            }}
          >
            {source ? (
              <img
                src={source.objectUrl}
                alt="Avatar crop preview"
                draggable={false}
                className="absolute max-w-none select-none pointer-events-none"
                style={renderStyle}
              />
            ) : (
              <div className="w-full h-full grid place-items-center text-ink-dim text-[13px]">
                {error ? "Could not preview file" : "Loading image..."}
              </div>
            )}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-full border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
            />
          </div>

          {source && (
            <div className="w-full flex items-center gap-3 px-1">
              <ZoomIn className="w-4 h-4 text-ink-dim shrink-0" />
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                disabled={busy}
                onChange={(e) => setZoom(Number(e.target.value))}
                aria-label="Zoom"
                className="flex-1 accent-[rgb(var(--accent))]"
              />
              <span className="text-[12px] text-ink-dim w-10 text-right tabular-nums">{zoom.toFixed(1)}×</span>
            </div>
          )}

          {statusText && (
            <div className="flex items-center gap-2 text-[12.5px] text-ink-dim">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{statusText}</span>
            </div>
          )}

          {error && (
            <div className="w-full rounded-lg bg-red-500/15 border border-red-500/30 px-3 py-2 text-[12.5px] text-red-200 flex items-center justify-between gap-2">
              <span className="flex-1">{error}</span>
              {source && !busy && (
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[11.5px] font-semibold"
                >
                  <RotateCcw className="w-3 h-3" />
                  Retry
                </button>
              )}
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Btn variant="glass" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Btn>
          <Btn
            variant="white"
            size="sm"
            icon={busy ? Loader2 : Upload}
            onClick={() => void handleSave()}
            disabled={!source || busy}
          >
            {busy ? "Saving..." : "Save photo"}
          </Btn>
        </div>
      </div>
    </div>
  );
}
