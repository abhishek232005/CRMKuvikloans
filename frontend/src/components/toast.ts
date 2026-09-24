export type ToastKind = 'success' | 'error';

export function showToast(message: string, kind: ToastKind) {
  window.dispatchEvent(new CustomEvent('crm:toast', { detail: { message, kind } }));
}
