import assert from 'node:assert/strict';
import test from 'node:test';
import { parseStaffAccessArguments, parseStaffCheckArguments } from './staffAccessCli';
test('staff diagnostic accepts only a registered email lookup or help, never mutation flags', () => {
  assert.deepEqual(parseStaffCheckArguments(['--email', ' Person@Example.test ']), { help: false, email: 'person@example.test' });
  assert.equal(parseStaffCheckArguments(['--help']).help, true);
  for (const args of [[], ['--apply'], ['--email', 'invalid'], ['--email', 'p@example.test', '--grant'], ['--help', '--apply']]) assert.throws(() => parseStaffCheckArguments(args));
});

test('staff:set accepts an email and explicit revocation for any role, with an optional read-only preview', () => {
  assert.deepEqual(parseStaffAccessArguments(['--email', ' Person@Example.test ', '--revoke']), { help: false, email: 'person@example.test', dryRun: false });
  assert.deepEqual(parseStaffAccessArguments(['--dry-run', '--revoke', '--email', 'person@example.test']), { help: false, email: 'person@example.test', dryRun: true });
  for (const help of ['--help', '-h']) assert.equal(parseStaffAccessArguments([help]).help, true);
});

test('staff:set rejects missing revocation, invalid/duplicate arguments, UIDs and role or grant flags', () => {
  for (const args of [[], ['--email', 'p@example.test'], ['--revoke'], ['--revoke', '--dry-run'], ['--email', '--revoke'],
    ['--email', 'invalid', '--revoke'], ['--email', 'p\0@example.test', '--revoke'], ['--email', 'x'.repeat(250) + '@example.test', '--revoke'],
    ['--email', 'p@example.test', '--revoke', '--revoke'], ['--email', 'p@example.test', '--revoke', '--email', 'other@example.test'],
    ['--email', 'p@example.test', '--revoke', '--dry-run', '--dry-run'], ['--email', 'p@example.test', '--revoke', '--role', 'designer'],
    ['--email', 'p@example.test', '--grant'], ['--uid', 'employee', '--revoke'], ['--help', '--revoke'], ['--apply']])
    assert.throws(() => parseStaffAccessArguments(args));
});
