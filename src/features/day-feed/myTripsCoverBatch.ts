type CoverBatch = {
  generation: number;
  ready: ReadonlySet<string>;
  revealed: ReadonlySet<string>;
};

// A discovery refresh can remove the last waiting cover without generating a load event.
export function revealReadyCovers(
  state: CoverBatch | null,
  generation: number,
  batch: readonly string[],
) {
  if (!state || state.generation !== generation) return state;
  const allReady = batch.every(key => state.ready.has(key));
  const newlyVisible = [...state.ready].filter(key =>
    !state.revealed.has(key) && (allReady || !batch.includes(key)),
  );
  return newlyVisible.length
    ? { ...state, revealed: new Set([...state.revealed, ...newlyVisible]) }
    : state;
}

export function recordCoverReady(
  state: CoverBatch | null,
  generation: number,
  batch: readonly string[],
  cover: string,
): CoverBatch {
  const current = state?.generation === generation ? state : null;
  const next = current?.ready.has(cover) ? current : {
    generation,
    ready: new Set(current?.ready).add(cover),
    revealed: current?.revealed ?? new Set<string>(),
  };
  return revealReadyCovers(next, generation, batch) ?? next;
}

export function isCoverWaiting(
  state: CoverBatch | null,
  generation: number,
  batch: readonly string[],
  cover: string,
) {
  if (!batch.includes(cover)) return false;
  return state?.generation !== generation || !state.revealed.has(cover);
}
