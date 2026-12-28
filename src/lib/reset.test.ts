import { describe, expect, it, vi } from 'vitest';

vi.mock('./sync', () => ({}));
import { readProof } from './reset';

describe('link or code from the email for a new password', () => {
  it('reads the link that opened Kauz', () => {
    expect(readProof('kauz://reset#access_token=a.b.c&expires_in=3600&refresh_token=r1&token_type=bearer&type=recovery')).toEqual({
      access_token: 'a.b.c',
      refresh_token: 'r1'
    });
  });
  it('reads the link from the email', () => {
    expect(readProof(' https://x.supabase.co/auth/v1/verify?token=abc123&type=recovery&redirect_to=kauz://reset ')).toEqual({ token_hash: 'abc123' });
  });
  it('reads a code', () => {
    expect(readProof('123 456')).toEqual({ token: '123456' });
  });
  it('knows when a link has expired', () => {
    expect(readProof('kauz://reset#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired')).toEqual({
      error: 'otp_expired'
    });
    expect(readProof('')).toBeNull();
    expect(readProof('hallo')).toBeNull();
  });
});
