// Setting a new password with the link from the email. It has a client of its own, so nothing changes for whoever is
// signed in until the new password is saved.
import { useSyncExternalStore } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { separateClient } from './sync';

const REQUESTED = 'kauz.reset';

let client: SupabaseClient | null = null;
let link: string | null = null;
const listeners = new Set<() => void>();

function setLink(next: string | null) {
  link = next;
  listeners.forEach((f) => f());
}

/** kauz://reset#… after the link in the email was opened. */
export const openResetLink = (url: string) => setLink(url);
export const useResetLink = () =>
  useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => link
  );

export type Proof = { access_token: string; refresh_token: string } | { token_hash: string } | { token: string } | { error: string };

/** Reads the link that opened Kauz, the link from the email pasted as text, or a code. */
export function readProof(input: string): Proof | null {
  const text = input.trim();
  const digits = text.replace(/[\s-]/g, '');
  if (/^\d{6,10}$/.test(digits)) return { token: digits };
  const start = text.search(/[?#]/);
  if (start < 0) return null;
  const p = new URLSearchParams(text.slice(start + 1));
  const [access_token, refresh_token, token_hash, error] = ['access_token', 'refresh_token', 'token', 'error_code'].map((k) => p.get(k));
  if (access_token && refresh_token) return { access_token, refresh_token };
  if (token_hash) return { token_hash };
  return error ? { error } : null;
}

export async function requestReset(email: string) {
  const { error } = await separateClient().auth.resetPasswordForEmail(email, { redirectTo: 'kauz://reset' });
  if (error) throw error;
  localStorage.setItem(REQUESTED, email.toLowerCase());
}

/** Whoever asked for the email on this device is signed in right after saving. A link from elsewhere never signs in by itself. */
export const requestedHere = (email: string) => localStorage.getItem(REQUESTED) === email.toLowerCase();

/** Checks the link or code. Returns the account and, if it has an authenticator app, its ID: the server wants that code as well. */
export async function startReset(input: string, email: string): Promise<{ email: string; factor: string | null }> {
  const proof = readProof(input);
  if (!proof || 'error' in proof) throw new Error('otp_expired');
  client = separateClient();
  const { data, error } =
    'access_token' in proof
      ? await client.auth.setSession(proof)
      : await client.auth.verifyOtp('token_hash' in proof ? { ...proof, type: 'recovery' } : { ...proof, email, type: 'recovery' });
  if (error) throw error;
  const factors = (await client.auth.mfa.listFactors()).data?.totp ?? [];
  return { email: data.user?.email ?? email, factor: factors.find((f) => f.status === 'verified')?.id ?? null };
}

export async function confirmReset(factorId: string, code: string) {
  const { error } = await client!.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) throw error;
}

export async function finishReset(password: string) {
  const { error } = await client!.auth.updateUser({ password });
  if (error) throw error;
  await client!.auth.signOut({ scope: 'local' }).catch(() => {});
}

export function closeReset() {
  client = null;
  localStorage.removeItem(REQUESTED);
  if (link) setLink(null);
}
