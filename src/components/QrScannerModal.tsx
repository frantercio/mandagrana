import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ImageUp, X } from 'lucide-react';

interface QrScannerModalProps {
  title?: string;
  hint?: string;
  onScan: (value: string) => void;
  onClose: () => void;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

export function QrScannerModal({
  title = 'Ler QR Code',
  hint = 'Aponte a câmera para o QR Code ou escolha uma imagem da galeria.',
  onScan,
  onClose,
}: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const doneRef = useRef(false);

  const [cameraError, setCameraError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);

  function emitResult(raw: string) {
    const clean = raw.trim();
    if (!clean || doneRef.current) return;
    doneRef.current = true;
    try {
      navigator.vibrate?.(60);
    } catch {
      // ignore
    }
    onScan(clean);
  }

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    let lastCheck = 0;

    const BarcodeCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
      }
    ).BarcodeDetector;
    const detector = BarcodeCtor ? new BarcodeCtor({ formats: ['qr_code'] }) : null;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Câmera não disponível neste navegador. Use a opção de imagem abaixo.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setCameraReady(true);
        }
        rafId = requestAnimationFrame(scanLoop);
      } catch {
        setCameraError(
          'Não foi possível abrir a câmera. Permita o acesso à câmera ou escolha uma foto do QR Code abaixo.',
        );
      }
    }

    async function scanLoop(now: number) {
      if (cancelled || doneRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState >= 2 && now - lastCheck > 140) {
        lastCheck = now;
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (w > 0 && h > 0) {
          if (detector) {
            try {
              const found = await detector.detect(video);
              const val = found.find((f) => f.rawValue)?.rawValue;
              if (val) {
                emitResult(val);
                return;
              }
            } catch {
              // fallback to jsQR below
            }
          }
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, w, h);
            const imgData = ctx.getImageData(0, 0, w, h);
            const code = jsQR(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
            if (code?.data) {
              emitResult(code.data);
              return;
            }
          }
        }
      }
      rafId = requestAnimationFrame(scanLoop);
    }

    void startCamera();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handlePickImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCameraError('');

    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxSide = 1200;
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas indisponível');
          ctx.drawImage(img, 0, 0, w, h);
          const data = ctx.getImageData(0, 0, w, h);
          const decoded = jsQR(data.data, w, h, { inversionAttempts: 'attemptBoth' });
          if (decoded?.data) {
            emitResult(decoded.data);
          } else {
            setCameraError('Não encontrei nenhum QR Code nítido nessa imagem.');
          }
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        setCameraError('Não foi possível abrir essa imagem.');
      };
      img.src = url;
    } catch {
      setCameraError('Falha ao ler a imagem selecionada.');
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <p className="muted" style={{ marginTop: 0 }}>
          {hint}
        </p>

        <div className="scanner-box">
          <video ref={videoRef} className="scanner-video" playsInline muted />
          {!cameraReady && !cameraError && (
            <div className="scanner-overlay">
              <Camera size={28} />
              <span>Abrindo câmera...</span>
            </div>
          )}
          <div className="scanner-frame" aria-hidden="true" />
          <canvas ref={canvasRef} style={{ display: 'none' }} />
        </div>

        {cameraError && (
          <div className="alert alert-warning" style={{ marginTop: 12 }}>
            <span>{cameraError}</span>
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handlePickImage}
        />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 12 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Digitar / Colar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => fileRef.current?.click()}
          >
            <ImageUp size={17} />
            Ler de imagem
          </button>
        </div>
      </div>
    </div>
  );
}
