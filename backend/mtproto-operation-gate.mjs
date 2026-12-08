// Serializes ownership of MTProto client lifecycles within one process.
// This does not coordinate multiple Railway replicas or teleproto's internal tasks.
export function createMtprotoOperationGate() {
  let tail = Promise.resolve();
  let pending = 0;

  return {
    get pending() { return pending; },
    run(operation) {
      if (typeof operation !== "function") {
        return Promise.reject(new TypeError("MTProto operation must be a function"));
      }
      pending += 1;
      const current = tail.then(() => operation());
      tail = current.then(
        () => { pending -= 1; },
        () => { pending -= 1; }
      );
      return current;
    }
  };
}
