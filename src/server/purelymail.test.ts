import test from 'node:test';
import assert from 'node:assert/strict';
import { createPurelymailMailbox, PurelymailError, verifyPurelymailMailbox, listPurelymailUsers, checkPurelymailDomain, deletePurelymailMailbox } from './purelymail.js';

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

test('HTTP 200 with the Purelymail error envelope reports the diagnostic without sensitive text', async () => {
  await assert.rejects(createPurelymailMailbox('test-private-key','gblgrafica.com.br','test','Aa1!Secret12345', async () =>
    Response.json({ type: 'error', code: 'invalidToken', message: 'private message containing test-private-key' })), (error: unknown) =>
    error instanceof PurelymailError && !error.uncertain && error.message.includes('HTTP 200') && error.message.includes('invalidToken') && !error.message.includes('test-private-key') && !error.message.includes('private message'));
  await assert.rejects(createPurelymailMailbox('test-private-key','gblgrafica.com.br','test','Aa1!Secret12345', async () =>
    Response.json({ type: 'error', code: 'internalError', message: 'internal failure' })), (error: unknown) => error instanceof PurelymailError && error.uncertain);
});

test('read endpoints check exact mailbox, owned domain and list; delete uses full address', async () => {
  const email = 'ana@gblgrafica.com.br';
  const result = { enableSearchIndexing: true, recoveryEnabled: false, requireTwoFactorAuthentication: false, enableSpamFiltering: true, resetMethods: [] };
  await verifyPurelymailMailbox('key', email, async (url, options) => {
    assert.equal(url, 'https://purelymail.com/api/v0/getUser');
    assert.deepEqual(JSON.parse(String(options?.body)), { userName: email });
    return Response.json({ result });
  });
  await assert.rejects(verifyPurelymailMailbox('key', email, async () => Response.json({ result: {} })));
  await assert.rejects(verifyPurelymailMailbox('key', email, async () => Response.json({ type: 'error', code: 'userNotFound' })));
  assert.deepEqual(await listPurelymailUsers('key', async (url, options) => {
    assert.equal(url, 'https://purelymail.com/api/v0/listUser');
    assert.deepEqual(JSON.parse(String(options?.body)), {});
    return Response.json({ result: { users: [email] } });
  }), [email]);
  assert.deepEqual(await checkPurelymailDomain('key', 'gblgrafica.com.br', async (url, options) => {
    assert.equal(url, 'https://purelymail.com/api/v0/listDomains');
    assert.deepEqual(JSON.parse(String(options?.body)), { includeShared: false });
    return Response.json({ result: { domains: [{ name: 'gblgrafica.com.br', isShared: false, symbolicSubaddressing: true }] } });
  }), { symbolicSubaddressing: true });
  await assert.rejects(checkPurelymailDomain('key', 'gblgrafica.com.br', async () => Response.json({ result: { domains: [] } })));
  await deletePurelymailMailbox('key', email, async (url, options) => {
    assert.equal(url, 'https://purelymail.com/api/v0/deleteUser');
    assert.deepEqual(JSON.parse(String(options?.body)), { userName: email });
    return Response.json({ result: {} });
  });
});

test('invalidUserName identifies the mailbox address and does not blame the manually chosen password', async () => {
  await assert.rejects(createPurelymailMailbox('token','gblgrafica.com.br','teste','SenhaManual1#Teste', async () =>
    Response.json({ type: 'error', code: 'invalidUserName', message: 'private detail' })),
    (error: unknown) => error instanceof PurelymailError && !error.uncertain &&
      error.message.includes('nome de usuário da caixa') && !error.message.includes('senha') && !error.message.includes('private detail'));
});
