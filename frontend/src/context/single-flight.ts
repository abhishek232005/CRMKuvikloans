/** Share one in-flight session refresh across React StrictMode's repeated effects. */
export function createSingleFlight<T>(operation: () => Promise<T>) {
  let pending: Promise<T> | null = null;
  return () => {
    if (!pending) {
      pending = operation().finally(() => { pending = null; });
    }
    return pending;
  };
}
