"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_PHOTO_BYTES } from "@/lib/api";

type Photo = { file: File; previewUrl: string };

export function PhotoStep({ onSubmit }: { onSubmit: (photo: File) => void }) {
  const [source, setSource] = useState<"upload" | "camera">("upload");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const previewUrl = photo?.previewUrl;
  useEffect(() => {
    if (previewUrl) return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  function choose(file: File | undefined) {
    if (!file) return;
    if (file.type !== "image/jpeg" && file.type !== "image/png") return setProblem("Choose a JPG or PNG photo.");
    if (file.size > MAX_PHOTO_BYTES) return setProblem("This photo is over 10 MB. Choose a smaller one.");
    setProblem(null);
    setPhoto({ file, previewUrl: URL.createObjectURL(file) });
  }

  if (photo) {
    return (
      <div>
        {/* A local object URL, which next/image cannot optimise. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo.previewUrl} alt="Your photo" className="mx-auto mb-5 max-h-[50dvh] rounded-md" />
        <div className="grid grid-cols-2 gap-3">
          <button className="btn-quiet" onClick={() => setPhoto(null)}>
            Choose another
          </button>
          <button className="btn-primary" onClick={() => onSubmit(photo.file)}>
            Create avatar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <p className="mb-4 text-sm leading-relaxed text-muted">
        Stand facing the camera with your whole body in view, arms slightly away from your sides, in fitted clothes.
      </p>
      <div role="group" aria-label="Photo source" className="mb-4 grid grid-cols-2 gap-1 rounded-md bg-ground p-1">
        {(["upload", "camera"] as const).map((option) => (
          <button
            key={option}
            aria-pressed={source === option}
            onClick={() => {
              setSource(option);
              setProblem(null);
            }}
            className="rounded px-3 py-2 text-sm font-medium text-muted aria-pressed:bg-raised aria-pressed:text-ink"
          >
            {option === "upload" ? "Upload a photo" : "Use camera"}
          </button>
        ))}
      </div>
      {source === "upload" ? <DropZone onFile={choose} /> : <Camera onCapture={choose} onProblem={setProblem} />}
      {problem && (
        <p role="alert" className="mt-3 text-sm text-alert">
          {problem}
        </p>
      )}
    </div>
  );
}

function DropZone({ onFile }: { onFile: (file: File | undefined) => void }) {
  const [over, setOver] = useState(false);
  return (
    <label
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        onFile(event.dataTransfer.files[0]);
      }}
      className={`flex h-56 cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed text-center text-sm transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-lamp ${
        over ? "border-lamp bg-raised" : "border-line hover:border-muted"
      }`}
    >
      <span className="font-medium">Drop a photo here, or click to browse</span>
      <span className="text-muted">JPG or PNG, up to 10 MB</span>
      <input
        type="file"
        accept="image/jpeg,image/png"
        className="sr-only"
        onChange={(event) => {
          onFile(event.target.files?.[0]);
          event.target.value = ""; // picking the same file again must fire a change
        }}
      />
    </label>
  );
}

function Camera({ onCapture, onProblem }: { onCapture: (file: File) => void; onProblem: (problem: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stream: MediaStream | undefined;
    let left = false;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());

    async function start() {
      try {
        // Undefined outside HTTPS and localhost, which lands in the catch below.
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (left) return stop();
        if (video.current) video.current.srcObject = stream;
      } catch {
        if (!left) onProblem("The camera could not be started. Allow camera access in your browser, or upload a photo instead.");
      }
    }
    void start();
    return () => {
      left = true;
      stop();
    };
  }, [onProblem]);

  function capture() {
    const source = video.current;
    if (!source) return;
    const canvas = document.createElement("canvas");
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    canvas.getContext("2d")?.drawImage(source, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (blob) onCapture(new File([blob], "camera.jpg", { type: "image/jpeg" }));
        else onProblem("The photo could not be taken. Please try again.");
      },
      "image/jpeg",
      0.92,
    );
  }

  return (
    <div>
      {/* Mirrored like a real mirror. The captured photo is not mirrored. */}
      <video
        ref={video}
        autoPlay
        playsInline
        muted
        onLoadedData={() => setReady(true)}
        className="mb-3 aspect-video w-full -scale-x-100 rounded-md bg-ground object-contain"
      />
      <button className="btn-primary w-full" onClick={capture} disabled={!ready}>
        Take photo
      </button>
    </div>
  );
}
