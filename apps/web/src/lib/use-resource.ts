import { useCallback, useEffect, useState } from "react";

type State<T> = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: T };

/** Loads data on mount. `load` must be a stable function. */
export function useResource<T>(load: (signal: AbortSignal) => Promise<T>): State<T> & { retry: () => void } {
  const [state, setState] = useState<State<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    load(abort.signal).then(
      (data) => setState({ status: "ready", data }),
      (error: unknown) => {
        if (!abort.signal.aborted) setState({ status: "error", message: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => abort.abort();
  }, [load, attempt]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  return { ...state, retry };
}
