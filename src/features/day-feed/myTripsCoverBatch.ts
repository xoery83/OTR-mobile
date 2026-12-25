type CoverBatch = {
  generation: number;
  ready: ReadonlySet<string>;
  revealed: ReadonlySet<string>;
};

export function recordCoverReady(
  state: CoverBatch | null,
  generation: number,
  batch: readonly string[],
  cover: string,
): CoverBatch {
  const current = state?.generation === generation ? state : null;
  if (current?.ready.has(cover)) return current;
  const ready = new Set(current?.ready).add(cover);
  return {
    generation,
    ready,
    revealed: batch.every(key => ready.has(key))
      ? new Set([...(current?.revealed ?? []), ...batch])
      : current?.revealed ?? new Set(),
  };
}

export function isCoverWaiting(
  state: CoverBatch | null,
  generation: number,
  batch: readonly string[],
  cover: string,
) {
  if (!batch.includes(cover)) return false;
  return state?.generation !== generation ||
    (!state.revealed.has(cover) && !batch.every(key => state.ready.has(key)));
}
