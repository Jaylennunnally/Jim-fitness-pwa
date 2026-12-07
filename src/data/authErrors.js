// Maps Supabase Auth errors to short copy for the sign-in screen.
// The message never includes a key.

export function friendlyAuthError(error) {
  const message = String(error && error.message ? error.message : error || '');
  const code = String(error && error.code || '');
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
    return 'That email and password don’t match.';
  }
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
    return 'Confirm your email first, then sign in. The link is in your inbox.';
  }
  if (code === 'user_already_exists' || /already registered|already been registered|user already exists/i.test(message)) {
    return 'That email already has an account. Sign in instead.';
  }
  if (code === 'weak_password' || /password should be at least|at least 6 characters/i.test(message)) {
    return 'Use a password of at least 6 characters.';
  }
  if (code === 'over_request_rate_limit' || /rate limit|too many requests|only request this after/i.test(message)) {
    return 'Too many emails just now. Wait a minute and try again.';
  }
  if (code === 'otp_expired' || /expired|invalid.*link/i.test(message)) {
    return 'That link expired. Request a new one.';
  }
  return message || 'Something went wrong. Try again.';
}
