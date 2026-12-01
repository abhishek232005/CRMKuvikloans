type CallingRefetchers = {
  queue: () => Promise<unknown>;
  callbacks: () => Promise<unknown>;
  report: () => Promise<unknown>;
};

/** Refresh only API views available to this role after a result was saved. */
export async function refreshCallingViews(refetchers: CallingRefetchers, canReport: boolean) {
  const requests = [refetchers.queue(), refetchers.callbacks()];
  if (canReport) requests.push(refetchers.report());
  const results = await Promise.allSettled(requests);
  return results.some(result => result.status === 'rejected');
}
