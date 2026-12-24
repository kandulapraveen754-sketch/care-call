import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  Check,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";

interface CameraCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onUsePhoto: (file: File) => void;
}

export function CameraCaptureModal({
  open,
  onClose,
  onUsePhoto,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [starting, setStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedFile, setCapturedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (mode: "environment" | "user") => {
      stopStream();
      setCameraError(null);
      setStarting(true);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setStarting(false);
        setCameraError(
          "Live camera API is unavailable in this browser context. On mobile, try the native camera button below or Choose from Gallery.",
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (err) {
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraError(
            "Camera permission was denied. Enable camera access in your browser settings or use Choose from Gallery.",
          );
        } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
          setCameraError(
            "No camera device was found. You can still attach a photo from your gallery or submit without a photo.",
          );
        } else if (name === "NotReadableError" || name === "TrackStartError") {
          setCameraError(
            "Camera is already in use by another app. Close it and tap Retry.",
          );
        } else {
          setCameraError(
            "Unable to open camera. Use the native camera fallback or Choose from Gallery.",
          );
        }
      } finally {
        setStarting(false);
      }
    },
    [stopStream],
  );

  useEffect(() => {
    if (!open) {
      stopStream();
      return;
    }
    if (!capturedFile) {
      void startCamera(facingMode);
    }
    return () => {
      stopStream();
    };
  }, [open, facingMode, capturedFile, startCamera, stopStream]);

  useEffect(() => {
    if (!capturedFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(capturedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [capturedFile]);

  if (!open) return null;

  const handleCaptureFrame = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth || !video.videoHeight) {
      setCameraError("Camera feed is not ready yet. Please wait a moment and try again.");
      return;
    }

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError("Failed to capture photo frame. Please retry.");
          return;
        }
        const file = new File([blob], `scene-capture-${Date.now()}.jpg`, {
          type: "image/jpeg",
        });
        stopStream();
        setCapturedFile(file);
      },
      "image/jpeg",
      0.86,
    );
  };

  const handleNativeFallback = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopStream();
    setCapturedFile(file);
  };

  const handleRetake = () => {
    setCapturedFile(null);
    setCameraError(null);
  };

  const handleRemoveAndClose = () => {
    setCapturedFile(null);
    setCameraError(null);
    stopStream();
    onClose();
  };

  const handleConfirmUse = () => {
    if (!capturedFile) return;
    const confirmed = capturedFile;
    setCapturedFile(null);
    stopStream();
    onUsePhoto(confirmed);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-capture-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 backdrop-blur-sm"
    >
      <div className="flex w-full max-w-[420px] flex-col overflow-hidden rounded-3xl border border-charcoal-700 bg-charcoal-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-charcoal-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-coral-400" aria-hidden="true" />
            <h2 id="camera-capture-title" className="text-sm font-semibold text-ash-100">
              {capturedFile ? "Review Captured Photo" : "Capture at Scene"}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleRemoveAndClose}
            aria-label="Close camera"
            className="rounded-full p-1.5 text-ash-400 transition hover:bg-charcoal-800 hover:text-ash-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Live video or captured preview */}
        <div className="relative flex aspect-[4/3] w-full items-center justify-center bg-charcoal-950">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt="Captured emergency scene preview"
              className="h-full w-full object-contain"
            />
          ) : cameraError ? (
            <div className="flex flex-col items-center gap-3 px-5 text-center">
              <ShieldAlert className="h-8 w-8 text-ember-400" aria-hidden="true" />
              <p className="text-xs leading-relaxed text-ash-200">{cameraError}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void startCamera(facingMode)}
                  className="rounded-xl border border-charcoal-700 bg-charcoal-850 px-3 py-1.5 text-xs font-medium text-ash-200 hover:bg-charcoal-800"
                >
                  Retry Camera
                </button>
                <label className="cursor-pointer rounded-xl border border-coral-500/40 bg-coral-500/15 px-3 py-1.5 text-xs font-semibold text-coral-200 hover:bg-coral-500/25">
                  Native Camera
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    onChange={handleNativeFallback}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="h-full w-full object-cover"
              />
              {starting && (
                <div className="absolute inset-0 flex items-center justify-center bg-charcoal-950/70 text-xs text-ash-300">
                  Starting camera…
                </div>
              )}
            </>
          )}
          <canvas ref={canvasRef} className="hidden" />
        </div>

        {/* Footer controls */}
        <div className="border-t border-charcoal-800 bg-charcoal-900 p-4">
          {capturedFile ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between font-mono text-[10px] text-ash-400">
                <span className="truncate">{capturedFile.name}</span>
                <span>{Math.round(capturedFile.size / 1024)} KB</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleRetake}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-charcoal-700 bg-charcoal-850 px-3 py-2.5 text-xs font-medium text-ash-200 hover:bg-charcoal-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retake</span>
                </button>
                <button
                  type="button"
                  onClick={handleRemoveAndClose}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-coral-500/35 bg-coral-500/10 px-3 py-2.5 text-xs font-medium text-coral-300 hover:bg-coral-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
                <button
                  type="button"
                  onClick={handleConfirmUse}
                  className="inline-flex items-center justify-center gap-1 rounded-xl bg-gradient-to-r from-emerald-500 to-violet-500 px-3 py-2.5 text-xs font-semibold text-ash-100 hover:brightness-110"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Use Photo</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() =>
                  setFacingMode((prev) =>
                    prev === "environment" ? "user" : "environment",
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-charcoal-700 bg-charcoal-850 px-3 py-2 text-xs font-medium text-ash-200 hover:bg-charcoal-800"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{facingMode === "environment" ? "Rear" : "Front"}</span>
              </button>

              <button
                type="button"
                disabled={starting || Boolean(cameraError)}
                onClick={handleCaptureFrame}
                aria-label="Capture photo now"
                className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-coral-400 bg-coral-500 text-ash-100 shadow-glow-coral transition hover:scale-105 disabled:opacity-40"
              >
                <Camera className="h-6 w-6" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleRemoveAndClose}
                className="rounded-xl border border-charcoal-700 bg-charcoal-850 px-3 py-2 text-xs font-medium text-ash-300 hover:bg-charcoal-800"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
