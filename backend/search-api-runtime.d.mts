export interface AbortableDeadlineOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  label?: string;
}
export declare function withAbortableDeadline<T>(
  task: (signal: AbortSignal) => Promise<T> | T,
  options: AbortableDeadlineOptions
): Promise<T>;
export declare function normalizeProviderFetchError(
  error: any,
  parentSignal: AbortSignal | undefined,
  provider: string,
  timeoutMs: number
): any;
