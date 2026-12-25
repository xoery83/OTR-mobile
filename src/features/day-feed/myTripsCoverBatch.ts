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
  if (!state || state.generation !== generation ||
      !batch.every(key => state.ready.has(key)) ||
      batch.every(key => state.revealed.has(key))) return state;
  return { ...state, revealed: new Set([...state.revealed, ...batch]) };
}

export function recordCoverReady(
  state: CoverBatch | null,
  generation: number,
  batch: readonly string[],
  cover: string,
): CoverBatch {
  const current = state?.generation === generation ? state : null;
  const visibleIndependently = !batch.includes(cover);
  if (current?.ready.has(cover) && (!visibleIndependently || current.revealed.has(cover)))
    return revealReadyCovers(current, generation, batch) ?? current;
  const next = {
    generation,
    ready: new Set(current?.ready).add(cover),
    revealed: visibleIndependently
      ? new Set(current?.revealed).add(cover)
      : current?.revealed ?? new Set<string>(),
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
