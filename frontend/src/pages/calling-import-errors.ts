export type CallingImportStage = 'upload' | 'validation preview' | 'import history' | 'commit';

type ApiErrorShape = {
  message?: unknown;
  response?: { status?: number; data?: unknown };
  code?: string;
};

const genericMessages = new Set(['the request could not be completed.', 'an unexpected error occurred']);

function responseMessage(data: unknown): string | undefined {
  if (typeof data === 'string' && data.trim()) return data.trim();
  if (!data || typeof data !== 'object') return undefined;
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

export function callingImportFailureMessage(error: unknown, stage: CallingImportStage): string {
  const failure = (error && typeof error === 'object' ? error : {}) as ApiErrorShape;
  const status = failure.response?.status;
  const serverMessage = responseMessage(failure.response?.data);
  if (serverMessage && !genericMessages.has(serverMessage.toLowerCase())) return serverMessage;

  if (status === undefined) {
    const detail = failure.code === 'ECONNABORTED' || failure.code === 'ETIMEDOUT' ? 'timed out' : 'could not reach the CRM API';
    const nextStep = stage === 'validation preview'
      ? 'The upload may already be staged; check Import history before uploading again.'
      : 'Check that the local CRM API is running, then retry.';
    return `The ${stage} ${detail}. ${nextStep}`;
  }
  if (status >= 500) {
    const stagedHint = stage === 'validation preview' ? ' The upload may already be staged; check Import history before retrying.' : '';
    return `The CRM server failed during ${stage} (HTTP ${status}). Check the backend error log for the request.${stagedHint}`;
  }
  if (status === 413) return 'The import exceeds an upload safety limit. Keep the file under 5 MB, use at most 32 columns, and include no more than 20,000 data rows.';
  if (status === 401) return 'Your CRM session expired. Sign in again, then reopen the import batch.';
  if (status === 403) return 'Your account is not authorized to use this campaign import.';
  if (status === 409) return 'This import is no longer ready for that action. Refresh Import history and reopen the batch.';
  if (status === 429) return 'The import service is busy. Wait briefly and retry the same file.';
  if (status === 400) return `The import API rejected the ${stage} request (HTTP 400). Check the file and column mapping, then retry.`;
  return `The ${stage} request failed (HTTP ${status}). Retry or contact your CRM administrator.`;
}
