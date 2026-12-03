export function snapshotReview({ findings, marks, customFields, measurementCalibrations }) {
  return structuredClone({ findings, marks, customFields, measurementCalibrations });
}

export function createReviewHistory(limit = 50, { recovered = false } = {}) {
  const past = [];
  const future = [];
  let current = {};
  let saved = recovered ? {} : current;

  function restore(review, source, destination) {
    const previous = source.pop();
    if (!previous) return false;
    destination.push({ state: snapshotReview(review), token: current });
    Object.assign(review, previous.state);
    current = previous.token;
    return true;
  }

  return {
    record(state) {
      past.push({ state, token: current });
      if (past.length > limit) past.shift();
      future.length = 0;
      current = {};
    },
    undo(review) {
      return restore(review, past, future);
    },
    redo(review) {
      return restore(review, future, past);
    },
    markSaved() {
      saved = current;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    get dirty() {
      return current !== saved;
    },
  };
}
