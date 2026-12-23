"use client";

import dynamic from "next/dynamic";
import { useCallback, useMemo, useState } from "react";
import type { Garment, HealthResponse, Job } from "@contract";
import { assetUrl, deleteScanData, getAvatars, getGarments, getHealth } from "@/lib/api";
import { toggleGarment, type Outfit } from "@/lib/outfit";
import { setScanOwner, useScanOwner } from "@/lib/scan-owner";
import { useResource } from "@/lib/use-resource";
import { GarmentPanel } from "./GarmentPanel";
import { ScanModal } from "./ScanModal";
import type { CameraPreset } from "./Viewport";

const Viewport = dynamic(() => import("./Viewport"), { ssr: false });

const PRESETS: { preset: CameraPreset; label: string }[] = [
  { preset: "full-body", label: "Full Body" },
  { preset: "portrait", label: "Portrait" },
  { preset: "reset", label: "Reset" },
];

const NO_GARMENTS: Garment[] = [];

export function Studio() {
  const health = useResource(getHealth);
  const avatars = useResource(getAvatars);
  const garments = useResource(getGarments);
  const scanOwner = useScanOwner();

  const [outfit, setOutfit] = useState<Outfit>({});
  const [view, setView] = useState<{ preset: CameraPreset }>({ preset: "reset" });
  const [scanOpen, setScanOpen] = useState(false);
  const [scannedJob, setScannedJob] = useState<Job | null>(null);
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const catalogAvatar = avatars.status === "ready" ? avatars.data.find((avatar) => avatar.available) : undefined;
  const avatarPath = scannedJob?.glbPath ?? catalogAvatar?.glbPath;
  const avatarUrl = avatarPath ? assetUrl(avatarPath) : null;
  const avatarMissing = avatarUrl ? brokenUrl === avatarUrl : avatars.status === "ready";

  const garmentList = garments.status === "ready" ? garments.data : NO_GARMENTS;
  const wearable = useMemo(() => garmentList.filter((garment) => garment.available), [garmentList]);
  const preloadUrls = useMemo(() => wearable.map((garment) => assetUrl(garment.glbPath)), [wearable]);
  const garmentUrls = wearable
    .filter((garment) => outfit[garment.category] === garment.id)
    .map((garment) => assetUrl(garment.glbPath));

  const reconnect = () => [health, avatars, garments].forEach((resource) => resource.status === "error" && resource.retry());

  const closeScan = useCallback(() => setScanOpen(false), []);
  const showResult = useCallback((job: Job) => {
    setScannedJob(job);
    setScanOpen(false);
    setView({ preset: "reset" });
    setNotice(null);
  }, []);

  async function deleteMyData() {
    if (!scanOwner || !window.confirm("Delete your photos and avatars? This cannot be undone.")) return;
    setDeleting(true);
    try {
      await deleteScanData(scanOwner);
      setScanOwner(null);
      setScannedJob(null);
      setNotice("Your photos and avatars were deleted.");
    } catch (error) {
      setNotice(`Your data was not deleted. ${error instanceof Error ? error.message : ""}`);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line bg-panel px-4 py-3 sm:px-6">
        <h1 className="text-lg font-semibold tracking-tight">Avatar Studio</h1>
        <EngineStatus health={health} onRetry={reconnect} />
        <div className="ml-auto flex gap-2">
          {scanOwner && (
            <button className="btn-quiet" onClick={deleteMyData} disabled={deleting}>
              {deleting ? "Deleting…" : "Delete my data"}
            </button>
          )}
          <button className="btn-primary" onClick={() => setScanOpen(true)}>
            Create avatar
          </button>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section aria-label="Viewer" className="studio-backdrop relative h-[62dvh] min-h-80 lg:h-auto lg:flex-1">
          <Viewport
            avatarUrl={avatarUrl}
            garmentUrls={garmentUrls}
            preloadUrls={preloadUrls}
            view={view}
            onAvatarError={() => setBrokenUrl(avatarUrl)}
          />

          <div role="status" className="pointer-events-none absolute inset-x-4 top-4 flex flex-col items-start gap-2 text-sm">
            {scannedJob?.engine === "mock" && (
              <p className="max-w-md rounded-md bg-ground/85 px-3 py-2">
                Simulated result: the mock engine returned the sample avatar. Your photo was not turned into 3D.
              </p>
            )}
            {avatars.status === "loading" && <p className="rounded-md bg-ground/85 px-3 py-2 text-muted">Loading avatar…</p>}
            {avatarMissing && (
              <p className="max-w-md rounded-md bg-ground/85 px-3 py-2">
                No avatar model to show. Add a .glb file to <code>public/models/avatars</code>, or run{" "}
                <code>npm run samples</code>, then reload.
              </p>
            )}
            {notice && <p className="rounded-md bg-ground/85 px-3 py-2">{notice}</p>}
          </div>

          <div
            role="group"
            aria-label="Camera"
            className="absolute bottom-4 left-1/2 flex -translate-x-1/2 divide-x divide-line overflow-hidden rounded-md border border-line bg-panel/90"
          >
            {PRESETS.map(({ preset, label }) => (
              <button
                key={preset}
                onClick={() => setView({ preset })}
                className="px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-colors -outline-offset-2 hover:bg-raised"
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        <GarmentPanel
          garments={garments}
          onRetry={reconnect}
          outfit={outfit}
          onToggle={(garment) => setOutfit((current) => toggleGarment(current, garment))}
          onClear={() => setOutfit({})}
        />
      </main>

      {scanOpen && <ScanModal onClose={closeScan} onComplete={showResult} />}
    </div>
  );
}

function EngineStatus({ health, onRetry }: { health: ReturnType<typeof useResource<HealthResponse>>; onRetry: () => void }) {
  if (health.status === "loading") return <p className="text-sm text-muted">Connecting…</p>;
  if (health.status === "error") {
    return (
      <p className="text-sm text-alert">
        API offline.{" "}
        <button className="underline underline-offset-2" onClick={onRetry}>
          Check again
        </button>
      </p>
    );
  }
  const { engine, engineReady, engineMessage } = health.data;
  if (!engineReady) {
    return (
      <p className="text-sm text-alert" title={engineMessage ?? undefined}>
        {engine} engine is not configured
      </p>
    );
  }
  return <p className="text-sm text-muted">{engine === "mock" ? "Mock engine (no AI)" : "TRELLIS.2 engine"}</p>;
}
