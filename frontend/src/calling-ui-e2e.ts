// Disposable-only browser harness: the user and Calling data still come from the live test API.
import './main';

declare global {
  interface Window { __kuvikCrmAuthRuntime?: { accessToken: string | null } }
}

const role = new URLSearchParams(window.location.search).get('role') || 'master_admin';
const testApi = import.meta.env.VITE_CALLING_UI_TEST_API || 'http://localhost:5001';
const sessionResponse = await fetch(`${testApi}/__test/calling-session/${encodeURIComponent(role)}`);
if (!sessionResponse.ok) throw new Error(`No disposable browser fixture for role ${role} (${sessionResponse.status}).`);
const session = await sessionResponse.json() as { accessToken: string; user: { id: string; email: string; roles: string[]; permissions: string[] } };
window.__kuvikCrmAuthRuntime ??= { accessToken: null };
window.__kuvikCrmAuthRuntime.accessToken = session.accessToken;
await new Promise(resolve => window.setTimeout(resolve, 100));
window.dispatchEvent(new CustomEvent('kuvik:auth-refreshed', { detail: session.user }));
