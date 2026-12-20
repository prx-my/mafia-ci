/** Thrown by the step that meets a stop request: the case run halts there, to be resumed later. */
export class NightStopped extends Error {
  constructor() {
    super("the night shift was called in");
    this.name = "NightStopped";
  }
}

/**
 * A clean stop for the night (SIGTERM, the early edition): once requested, no new experiment and
 * no new step starts. Experiments already running finish and are recorded, so a later resume serves
 * them instead of running them again.
 */
export class NightStop {
  private stoppedAt: number | undefined;
  private readonly running = new Set<Promise<unknown>>();

  get requested(): boolean {
    return this.stoppedAt !== undefined;
  }

  /** When the stop was requested (epoch ms). */
  get at(): number | undefined {
    return this.stoppedAt;
  }

  request(now = Date.now()): void {
    this.stoppedAt ??= now;
  }

  /** Throws `NightStopped` once a stop is requested. */
  check(): void {
    if (this.requested) throw new NightStopped();
  }

  /** Starts `run` unless a stop was requested (then throws); keeps it until it settles. */
  guard<T>(run: () => Promise<T>): Promise<T> {
    this.check();
    const promise = run();
    this.running.add(promise);
    const forget = () => this.running.delete(promise);
    promise.then(forget, forget);
    return promise;
  }

  /** Waits for every guarded experiment still running. */
  async settled(): Promise<void> {
    while (this.running.size) await Promise.allSettled([...this.running]);
  }
}

/** Requests `stop` on SIGTERM (once), logging it; returns a function that removes the handler. */
export function stopOnSigterm(stop: NightStop, log: (line: string) => void = console.log): () => void {
  const handler = () => {
    if (!stop.requested) log("SIGTERM: the night shift is called in; stopping after the experiments in progress");
    stop.request();
  };
  process.on("SIGTERM", handler);
  return () => void process.off("SIGTERM", handler);
}
