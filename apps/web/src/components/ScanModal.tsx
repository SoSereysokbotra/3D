"use client";

import { useEffect, useRef, useState } from "react";
import type { Job } from "@contract";
import { ApiError, giveConsent, startGeneration, waitForJob } from "@/lib/api";
import { CONSENT_POLICY } from "@/lib/consent-policy";
import { setScanOwner, useScanOwner } from "@/lib/scan-owner";
import { PhotoStep } from "./PhotoStep";

type Step =
  | { name: "consent" }
  | { name: "photo"; consentToken: string }
  | { name: "generating"; consentToken: string; job: Job | null };

const TITLES: Record<Step["name"], string> = {
  consent: "Before we start",
  photo: "Add your photo",
  generating: "Creating your avatar",
};

export function ScanModal({ onClose, onComplete }: { onClose: () => void; onComplete: (job: Job) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController>(null);
  const scanOwner = useScanOwner();
  const [step, setStep] = useState<Step>({ name: "consent" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    const element = dialog.current;
    element?.showModal();
    return () => {
      controller.abort();
      element?.close();
    };
  }, []);

  async function submitConsent() {
    const { signal } = abort.current!;
    setError(null);
    try {
      const { consentToken, userId } = await giveConsent(scanOwner, signal);
      setScanOwner(userId);
      setStep({ name: "photo", consentToken });
    } catch (cause) {
      if (!signal.aborted) setError(messageOf(cause));
    }
  }

  async function submitPhoto(consentToken: string, photo: File) {
    const { signal } = abort.current!;
    setError(null);
    setStep({ name: "generating", consentToken, job: null });
    try {
      const { jobId } = await startGeneration(consentToken, photo, signal);
      onComplete(await waitForJob(jobId, (job) => setStep({ name: "generating", consentToken, job }), signal));
    } catch (cause) {
      if (signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 403) {
        setError("Your consent has expired. Please confirm it again.");
        setStep({ name: "consent" });
      } else {
        setError(messageOf(cause));
        setStep({ name: "photo", consentToken });
      }
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="scan-title"
      onCancel={(event) => {
        event.preventDefault(); // Escape: let React unmount the dialog
        onClose();
      }}
      className="m-auto max-h-[92dvh] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-line bg-panel p-6 text-ink"
    >
      <div className="mb-5 flex items-center justify-between gap-4">
        <h2 id="scan-title" className="text-xl font-semibold tracking-tight">
          {TITLES[step.name]}
        </h2>
        <button className="rounded px-2 py-1 text-sm text-muted hover:text-ink" onClick={onClose}>
          Close
        </button>
      </div>

      {error && (
        <p role="alert" className="mb-4 rounded-md border border-alert/50 px-3 py-2 text-sm text-alert">
          {error}
        </p>
      )}

      {step.name === "consent" && <ConsentStep onAgree={submitConsent} />}
      {step.name === "photo" && <PhotoStep onSubmit={(photo) => submitPhoto(step.consentToken, photo)} />}
      {step.name === "generating" && <Progress job={step.job} />}
    </dialog>
  );
}

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : "Something went wrong. Please try again.");

function ConsentStep({ onAgree }: { onAgree: () => Promise<void> }) {
  const [agreed, setAgreed] = useState(false);
  const [sending, setSending] = useState(false);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        setSending(true);
        await onAgree();
        setSending(false);
      }}
    >
      <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted">
        {CONSENT_POLICY.points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      <label className="my-6 flex cursor-pointer items-start gap-3 rounded-md border border-line p-4 text-sm leading-relaxed has-checked:border-lamp">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(event) => setAgreed(event.target.checked)}
          className="mt-0.5 size-5 shrink-0 accent-lamp"
        />
        {CONSENT_POLICY.agreement}
      </label>
      <button type="submit" className="btn-primary w-full" disabled={!agreed || sending}>
        {sending ? "Saving…" : "Agree and continue"}
      </button>
    </form>
  );
}

function Progress({ job }: { job: Job | null }) {
  const label = !job ? "Sending your photo…" : job.status === "queued" ? "Waiting for a free slot…" : "Building the 3D model…";
  const percent = job?.progress ?? 0;
  return (
    <div className="py-4">
      <div className="mb-3 flex justify-between text-sm">
        <span role="status">{label}</span>
        <span className="text-muted tabular-nums">{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Avatar progress"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 overflow-hidden rounded-full bg-raised"
      >
        <div className="h-full rounded-full bg-lamp transition-[width] duration-500" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-4 text-sm text-muted">Keep this window open until it finishes.</p>
    </div>
  );
}
