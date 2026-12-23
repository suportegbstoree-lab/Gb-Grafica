import test from 'node:test';
import assert from 'node:assert/strict';
import { createPurelymailMailbox, PurelymailError } from './purelymail.js';

test('Purelymail uses the fixed API endpoint, authentication header and dedicated mailbox payload', async () => {
  await createPurelymailMailbox('test-token', 'gblgrafica.com.br', 'funcionario', 'TestMailbox1!1234', async (url, options) => {
    assert.equal(url, 'https://purelymail.com/api/v0/createUser');
    assert.equal(options?.method, 'POST');
    assert.equal(options?.redirect, 'error');
    assert.equal(new Headers(options?.headers).get('Purelymail-Api-Token'), 'test-token');
    assert.deepEqual(JSON.parse(String(options?.body)), { userName: 'funcionario', domainName: 'gblgrafica.com.br', password: 'TestMailbox1!1234', enablePasswordReset: false, sendWelcomeEmail: false });
    return Response.json({ result: {} });
  });
});

test('Purelymail failures are sanitized and uncertain results do not imply a safe retry', async () => {
  for (const [status, body, uncertain] of [
    [400, { error: { code: 'duplicate', message: 'secret data' } }, false],
    [200, { error: { code: 'duplicate', message: 'secret data' } }, false],
    [429, {}, true], [503, {}, true], [200, {}, true],
  ] as const) {
    await assert.rejects(createPurelymailMailbox('token','gblgrafica.com.br','test','secret', async () => Response.json(body, { status })), (error: unknown) =>
      error instanceof PurelymailError && error.uncertain === uncertain && !error.message.includes('secret'));
  }
  await assert.rejects(createPurelymailMailbox('token','gblgrafica.com.br','test','secret', async () => { throw new Error('secret'); }), (error: unknown) =>
    error instanceof PurelymailError && error.uncertain && !error.message.includes('secret'));
});
