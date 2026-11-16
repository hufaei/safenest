import { expect, it } from 'vitest';
import { classifyRejection } from '../scripts/enforcement-result';

// Controlled protocol samples, not recorded cloud results.
it.each([
  { status: 401, message: 'Firebase App Check token is invalid.', expected: 'token-rejected' },
  { status: 403, message: 'Request is missing a valid App Check token.', expected: 'token-rejected' },
  { status: 403, message: 'To access this model, you must enforce Firebase App Check.', expected: 'project-not-ready' },
  { status: 403, message: 'Project deactivated. Enable App Check.', expected: 'project-not-ready' },
  { status: 403, message: 'Permission denied. See https://firebase.google.com/docs/ai-logic/app-check', expected: 'unknown' },
  { status: 403, message: 'App Check quota unavailable.', expected: 'unknown' },
  { status: 500, message: 'Firebase App Check token is invalid.', expected: 'unknown' },
  { status: undefined, message: 'Firebase App Check token is invalid.', expected: 'unknown' },
])('classifies only explicit token rejection, preserving project and unknown failures ($status $expected)', ({ status, message, expected }) => {
  expect(classifyRejection(status, { error: { message } })).toBe(expected);
});
