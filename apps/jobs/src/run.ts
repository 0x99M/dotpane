// Run a job once with a hard timeout (TDD §18: Railway cron runs each job as a process that must
// finish). Exit codes: 0 done, 1 failed, 2 timed out (TC-JOB-004).
import type { Logger } from 'pino';

export const EXIT = { done: 0, failed: 1, timedOut: 2 } as const;

class JobTimeout extends Error {}

export async function runOnce(
  name: string,
  timeoutMs: number,
  logger: Logger,
  job: () => Promise<object>,
): Promise<number> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new JobTimeout());
    }, timeoutMs);
  });
  const started = Date.now();
  try {
    const result = await Promise.race([job(), timeout]);
    logger.info({ job: name, durationMs: Date.now() - started, ...result }, 'job done');
    return EXIT.done;
  } catch (error) {
    if (error instanceof JobTimeout) {
      logger.error({ job: name, timeoutMs }, 'job timed out');
      return EXIT.timedOut;
    }
    logger.error({ job: name, err: error }, 'job failed');
    return EXIT.failed;
  } finally {
    clearTimeout(timer);
  }
}
