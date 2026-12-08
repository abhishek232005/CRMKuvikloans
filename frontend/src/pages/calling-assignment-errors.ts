type CallingAssignmentErrorShape = {
  code?: string;
  response?: { status?: number; data?: unknown };
};

function responseMessage(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return typeof data === 'string' && data.trim() ? data.trim() : undefined;
  const body = data as { message?: unknown; error?: unknown; detail?: unknown };
  for (const candidate of [body.message, body.detail, body.error]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    if (candidate && typeof candidate === 'object' && 'message' in candidate) {
      const nested = (candidate as { message?: unknown }).message;
      if (typeof nested === 'string' && nested.trim()) return nested.trim();
    }
  }
  return undefined;
}

export function callingAssignmentFailureMessage(error: unknown): string {
  const failure = (error && typeof error === 'object' ? error : {}) as CallingAssignmentErrorShape;
  const status = failure.response?.status;
  const serverMessage = responseMessage(failure.response?.data);
  if (serverMessage && !['the request could not be completed.', 'an unexpected error occurred'].includes(serverMessage.toLowerCase())) return serverMessage;
  if (status !== undefined) return `Calling assignment API failed with HTTP ${status}. No customers in this transaction were confirmed; refresh the assignment list before retrying.`;
  const reason = failure.code === 'ECONNABORTED' || failure.code === 'ETIMEDOUT' ? 'timed out' : 'did not return a response';
  return `Calling assignment ${reason} (${failure.code ?? 'network error'}). Its result is unconfirmed; the list will be refreshed before retrying.`;
}
