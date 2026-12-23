import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import {
	assertFails,
	assertSucceeds,
	initializeTestEnvironment,
	type RulesTestEnvironment,
	type TokenOptions,
} from '@firebase/rules-unit-testing';

const PROJECT_ID = 'demo-gb-grafica-rules';
const MAX_ARTWORK_BYTES = 50 * 1024 * 1024;
const MAX_CATALOG_IMAGE_BYTES = 50 * 1024 * 1024;
const MAX_ADMIN_FONT_BYTES = 16 * 1024 * 1024;

let testEnvironment: RulesTestEnvironment | undefined;

function environment(): RulesTestEnvironment {
	assert.ok(testEnvironment, 'O ambiente de testes do Firebase não foi inicializado.');
	return testEnvironment;
}

function authenticatedContext(uid: string, token: TokenOptions = {}) {
	return environment().authenticatedContext(uid, {
		email: `${uid}@example.com`,
		email_verified: true,
		...token,
	});
}

async function seedDocuments(
	entries: Array<[path: string, data: Record<string, unknown>]>,
): Promise<void> {
	await environment().withSecurityRulesDisabled(async (context) => {
		const firestore = context.firestore();
		for (const [documentPath, data] of entries) {
			await firestore.doc(documentPath).set(data);
		}
	});
}

async function seedStorageObject(
	objectPath: string,
	ownerId: string,
	contentType = 'application/pdf',
): Promise<void> {
	await environment().withSecurityRulesDisabled(async (context) => {
		await context.storage().ref(objectPath).put(new Uint8Array([1, 2, 3]), {
			contentType,
			customMetadata: { ownerId },
		});
	});
}

function artworkMetadata(
	ownerId: string,
	contentType: string,
	kind: 'source-artwork' | 'personalization-model' = 'source-artwork',
) {
	return {
		contentType,
		customMetadata: {
			ownerId,
			originalName: 'arte-do-cliente.pdf',
			kind,
		},
	};
}

function catalogImageMetadata(uploadedBy: string, contentType: string) {
	return {
		contentType,
		customMetadata: {
			uploadedBy,
			originalName: 'imagem-produto.png',
		},
	};
}

function assertUploadSucceeds<T>(upload: PromiseLike<T>): Promise<T> {
	return assertSucceeds(Promise.resolve(upload));
}

function assertUploadFails(upload: PromiseLike<unknown>): Promise<unknown> {
	return assertFails(Promise.resolve(upload));
}

function validProduct(overrides: Record<string, unknown> = {}) {
	return {
		nome: 'Carimbo',
		desc: 'Carimbo personalizado',
		categoria: 'Carimbos',
		imagem: 'https://example.com/carimbo.jpg',
		tipoInput: 'arte',
		...overrides,
	};
}

function validPromotion(overrides: Record<string, unknown> = {}) {
	return {
		titulo: 'Oferta',
		imagem: 'https://example.com/oferta.jpg',
		ativa: true,
		alvoTipo: 'produto',
		alvoId: 'produto-1',
		alvoNome: 'Carimbo',
		descontoTipo: 'percentual',
		descontoPercentual: 10,
		link: '#produto-produto-1',
		...overrides,
	};
}

function validOrder(userId: string, overrides: Record<string, unknown> = {}) {
	return {
		userId,
		data: '2026-09-17T12:00:00.000Z',
		total: '8,40',
		status: 'Pendente',
		itens: [],
		...overrides,
	};
}

before(async () => {
	const [firestoreRules, storageRules] = await Promise.all([
		readFile(path.resolve(process.cwd(), 'firestore.rules'), 'utf8'),
		readFile(path.resolve(process.cwd(), 'storage.rules'), 'utf8'),
	]);

	testEnvironment = await initializeTestEnvironment({
		projectId: PROJECT_ID,
		firestore: { rules: firestoreRules },
		storage: { rules: storageRules },
	});
});

beforeEach(async () => {
	await environment().clearFirestore();
	await seedDocuments(['admin-claim', 'admin-role', 'admin-legado', 'admin-primeiro-login'].map(uid => [`_adminAccess/${uid}`, { schemaVersion: 1, enabled: true, epoch: 'legacy' }]));
});

after(async () => {
	await testEnvironment?.cleanup();
});

test('Firestore: catálogo e configuração são públicos somente para leitura', async () => {
	await seedDocuments([
		['anuncios/produto-1', validProduct()],
		['categories/carimbos', { nome: 'Carimbos', ordem: 0 }],
		['promocoes/promocao-1', validPromotion()],
		['config/main', { telefone1: '(16) 99999-9999' }],
	]);

	const firestore = environment().unauthenticatedContext().firestore();
	await assertSucceeds(firestore.doc('anuncios/produto-1').get());
	await assertSucceeds(firestore.collection('categories').get());
	await assertSucceeds(firestore.doc('promocoes/promocao-1').get());
	await assertSucceeds(firestore.doc('config/main').get());
	await assertFails(firestore.doc('config/main').set({ telefone1: 'alterado' }));
});

test('Firestore: usuário comum não altera catálogo nem configuração', async () => {
	await seedDocuments([
		['anuncios/produto-1', validProduct()],
		['categories/carimbos', { nome: 'Carimbos' }],
	]);

	const firestore = authenticatedContext('alice').firestore();
	await assertFails(firestore.doc('anuncios/produto-2').set(validProduct()));
	await assertFails(firestore.doc('anuncios/produto-1').update({ desc: 'Alterada' }));
	await assertFails(firestore.doc('categories/carimbos').delete());
	await assertFails(firestore.doc('config/main').set({ telefone1: '(16) 98888-8888' }));
});

test('Firestore: catálogo administrativo exige a API, inclusive com claim administrativa', async () => {
	const firestore = authenticatedContext('admin-claim', { admin: true }).firestore();

	await assertFails(firestore.doc('anuncios/produto-1').set(validProduct()));
	await assertFails(firestore.doc('anuncios/produto-1').update({ desc: 'Descrição atualizada' }));
	await assertFails(firestore.doc('categories/carimbos').set({ nome: 'Carimbos', icon: '', ordem: 0 }));
	await assertFails(firestore.doc('promocoes/promocao-1').set(validPromotion()));
	await assertFails(firestore.doc('config/main').set({ telefone1: '(16) 99999-9999' }));
	await assertFails(firestore.doc('anuncios/produto-1').delete());
});

test('Firestore: perfil legado com role admin mantém o acesso administrativo', async () => {
	await seedDocuments([
		['users/admin-role', { uid: 'admin-role', email: 'admin-role@example.com', role: 'admin' }],
	]);

	const firestore = authenticatedContext('admin-role').firestore();
	await assertFails(firestore.doc('categories/cadernos').set({ nome: 'Cadernos' }));
});

test('Firestore: administrador não grava documentos de catálogo inválidos', async () => {
	const firestore = authenticatedContext('admin-claim', { admin: true }).firestore();

	await assertFails(firestore.doc('anuncios/invalido').set({ nome: 'Sem campos obrigatórios' }));
	await assertFails(firestore.doc('categories/invalida').set({ nome: '' }));
	await assertFails(firestore.doc('promocoes/invalida').set({
		titulo: '',
		imagem: 'https://example.com/oferta.jpg',
		ativa: true,
	}));
	await assertFails(firestore.doc('promocoes/desconto-invalido').set(validPromotion({ descontoPercentual: 100 })));
	await assertFails(firestore.doc('promocoes/desconto-fixo').set(validPromotion({
		descontoTipo: 'valor_fixo',
		descontoPercentual: null,
		descontoFixoCentavos: 500,
	})));
	await assertFails(firestore.doc('anuncios/texto-e-arte').set(validProduct({ tipoInput: 'texto_arte' })));
	await assertFails(firestore.doc('anuncios/tipo-invalido').set(validProduct({ tipoInput: 'inventado' })));
});

test('Firestore: pedido só pode ser lido pelo proprietário ou por administrador', async () => {
	await seedDocuments([
		['orders/pedido-alice', validOrder('alice')],
		['users/admin-role', { uid: 'admin-role', email: 'admin-role@example.com', role: 'admin' }],
	]);

	await assertSucceeds(authenticatedContext('alice').firestore().doc('orders/pedido-alice').get());
	await assertFails(authenticatedContext('bob').firestore().doc('orders/pedido-alice').get());
	await assertFails(environment().unauthenticatedContext().firestore().doc('orders/pedido-alice').get());
	await assertSucceeds(
		authenticatedContext('admin-claim', { admin: true }).firestore().doc('orders/pedido-alice').get(),
	);
	await assertSucceeds(authenticatedContext('admin-role').firestore().doc('orders/pedido-alice').get());
});

test('Firestore: consulta de pedidos exige filtro do proprietário para usuário comum', async () => {
	await seedDocuments([
		['orders/pedido-alice', validOrder('alice')],
		['orders/pedido-bob', validOrder('bob')],
	]);

	const alice = authenticatedContext('alice').firestore();
	const ownedOrders = await assertSucceeds(
		alice.collection('orders').where('userId', '==', 'alice').get(),
	);
	assert.equal(ownedOrders.size, 1);
	await assertFails(alice.collection('orders').get());

	const admin = authenticatedContext('admin-claim', { admin: true }).firestore();
	const allOrders = await assertSucceeds(admin.collection('orders').get());
	assert.equal(allOrders.size, 2);
});

test('Firestore: nenhum cliente altera pedidos diretamente, inclusive administrador', async () => {
	await seedDocuments([['orders/pedido-alice', validOrder('alice')]]);

	const alice = authenticatedContext('alice').firestore();
	const admin = authenticatedContext('admin-claim', { admin: true }).firestore();
	await assertFails(alice.doc('orders/novo-pedido').set(validOrder('alice')));
	await assertFails(admin.doc('orders/novo-pedido-admin').set(validOrder('alice')));
	await assertFails(alice.doc('orders/pedido-alice').update({ status: 'Pago' }));
	await assertFails(admin.doc('orders/pedido-alice').update({ status: 'Pago' }));
	await assertFails(admin.doc('orders/pedido-alice').delete());
});

test('Firestore: subcoleções de pedidos permanecem exclusivas do servidor', async () => {
	await seedDocuments([
		['orders/pedido-alice', validOrder('alice')],
		['orders/pedido-alice/events/evento-1', { status: 'Pago' }],
	]);

	const alice = authenticatedContext('alice').firestore();
	const admin = authenticatedContext('admin-claim', { admin: true }).firestore();
	await assertFails(alice.doc('orders/pedido-alice/events/evento-1').get());
	await assertFails(admin.doc('orders/pedido-alice/events/evento-1').get());
	await assertFails(alice.doc('orders/pedido-alice/events/evento-2').set({ status: 'Enviado' }));
	await assertFails(admin.doc('orders/pedido-alice/events/evento-2').set({ status: 'Enviado' }));
});

test('Firestore: usuário cria somente o próprio perfil básico', async () => {
	const alice = authenticatedContext('alice', { email: 'alice@gb.test' }).firestore();

	await assertSucceeds(alice.doc('users/alice').set({
		uid: 'alice',
		email: 'alice@gb.test',
		role: 'user',
	}));
	await assertFails(alice.doc('users/bob').set({
		uid: 'bob',
		email: 'alice@gb.test',
		role: 'user',
	}));
});

test('Firestore: usuário não pode se promover nem falsificar UID ou e-mail', async () => {
	const alice = authenticatedContext('alice', { email: 'alice@gb.test' }).firestore();

	await assertFails(alice.doc('users/alice').set({ uid: 'alice', email: 'alice@gb.test', role: 'admin' }));
	await assertFails(alice.doc('users/alice').set({ uid: 'bob', email: 'alice@gb.test', role: 'user' }));
	await assertFails(alice.doc('users/alice').set({ uid: 'alice', email: 'outra@gb.test', role: 'user' }));
});

test('Firestore: atualização do próprio perfil preserva campos de identidade e função', async () => {
	await seedDocuments([
		['users/alice', { uid: 'alice', email: 'alice@gb.test', role: 'user', nome: 'Alice' }],
	]);

	const alice = authenticatedContext('alice', { email: 'alice@gb.test' }).firestore();
	await assertSucceeds(alice.doc('users/alice').update({ nome: 'Alice Silva' }));
	await assertFails(alice.doc('users/alice').update({ uid: 'bob' }));
	await assertFails(alice.doc('users/alice').update({ email: 'outra@gb.test' }));
	await assertFails(alice.doc('users/alice').update({ role: 'admin' }));
});

test('Firestore: perfis alheios são privados e somente administrador pode gerenciá-los', async () => {
	await seedDocuments([
		['users/bob', { uid: 'bob', email: 'bob@gb.test', role: 'user', nome: 'Bob' }],
	]);

	const alice = authenticatedContext('alice').firestore();
	const admin = authenticatedContext('admin-claim', { admin: true }).firestore();
	await assertFails(alice.doc('users/bob').get());
	await assertFails(alice.doc('users/bob').update({ nome: 'Invadido' }));
	await assertFails(alice.doc('users/bob').delete());
	await assertSucceeds(admin.doc('users/bob').get());
	await assertSucceeds(admin.doc('users/bob').update({ nome: 'Bob atualizado' }));
	await assertFails(admin.doc('users/bob').update({ role: 'admin' }));
	await assertSucceeds(admin.doc('users/bob').delete());
});

test('Firestore: claim administrativa antiga não persiste privilégios no perfil', async () => {
	await seedDocuments([
		['users/ex-admin', { uid: 'ex-admin', email: 'ex-admin@example.com', role: 'user' }],
		['users/bob', { uid: 'bob', email: 'bob@example.com', role: 'user' }],
	]);
	const staleSession = authenticatedContext('ex-admin', { admin: true }).firestore();
	await assertFails(staleSession.doc('users/ex-admin').update({ role: 'admin' }));
	await assertFails(staleSession.doc('users/bob').update({ role: 'admin' }));
	const batch = staleSession.batch();
	batch.update(staleSession.doc('users/ex-admin'), { role: 'admin' });
	batch.set(staleSession.doc('categories/nao-gravar'), { nome: 'Teste' });
	await assertFails(batch.commit());
	await assertFails(staleSession.doc('users/bob').delete());
	await assertFails(staleSession.doc('users/bob').set({
		uid: 'bob', email: 'ex-admin@example.com', role: 'admin',
	}));
	await assertFails(staleSession.doc('users/ex-admin').delete());
	await assertFails(staleSession.doc('users/ex-admin').set({
		uid: 'ex-admin', email: 'ex-admin@example.com', role: 'admin',
	}));
	const refreshedSession = authenticatedContext('ex-admin', { admin: false }).firestore();
	await assertFails(refreshedSession.doc('categories/persistencia').set({ nome: 'Teste' }));
});

test('Firestore: claim administrativa permite primeiro login com perfil básico', async () => {
	const admin = authenticatedContext('admin-primeiro-login', { admin: true }).firestore();
	await assertSucceeds(admin.doc('users/admin-primeiro-login').set({
		uid: 'admin-primeiro-login', email: 'admin-primeiro-login@example.com', role: 'user',
	}));
	await assertFails(admin.doc('categories/primeiro-login').set({ nome: 'Teste' }));
	await assertFails(admin.doc('users/admin-primeiro-login').update({ role: 'admin' }));
});

test('Firestore: administrador legado não altera papéis pelo cliente', async () => {
	await seedDocuments([
		['users/admin-legado', { uid: 'admin-legado', email: 'admin-legado@example.com', role: 'admin' }],
		['users/bob', { uid: 'bob', email: 'bob@example.com', role: 'user' }],
	]);
	const admin = authenticatedContext('admin-legado').firestore();
	await assertFails(admin.doc('categories/legado').set({ nome: 'Teste' }));
	await assertFails(admin.doc('users/bob').update({ role: 'admin' }));
});

test('Firestore: coleções técnicas e caminhos desconhecidos são inacessíveis ao cliente', async () => {
	const admin = authenticatedContext('admin-claim', { admin: true }).firestore();
	const alice = authenticatedContext('alice').firestore();

	for (const documentPath of [
		'_rateLimits/alice',
		'_catalogTrash/removed',
		'_catalogAssetCleanup/file',
		'_catalogDocumentCleanup/item',
		'_catalogCleanupControl/main',
		'_checkoutRequests/tentativa-1',
		'_pagbankHomologation/captura-1',
		'internal/secreto',
	]) {
		await assertFails(admin.doc(documentPath).get());
		await assertFails(alice.doc(documentPath).set({ valor: 'proibido' }));
	}
});

test('Storage: usuário anônimo não envia, lê ou remove arte pendente', async () => {
	const objectPath = `artworks/alice/pending/${'a'.repeat(32)}.pdf`;
	const storageReference = environment().unauthenticatedContext().storage().ref(objectPath);

	await assertUploadFails(storageReference.put(
		new Uint8Array([1]),
		artworkMetadata('alice', 'application/pdf'),
	));
	await seedStorageObject(objectPath, 'alice');
	await assertFails(storageReference.getMetadata());
	await assertFails(storageReference.delete());
});

test('Storage: proprietário envia, lê e remove a própria arte pendente', async () => {
	const objectPath = `artworks/alice/pending/${'b'.repeat(32)}.pdf`;
	const storageReference = authenticatedContext('alice').storage().ref(objectPath);

	await assertUploadSucceeds(storageReference.put(
		new Uint8Array([1, 2, 3]),
		artworkMetadata('alice', 'application/pdf'),
	));
	const metadata = await assertSucceeds(storageReference.getMetadata());
	assert.equal(metadata.customMetadata?.ownerId, 'alice');
	await assertSucceeds(storageReference.delete());
});

test('Storage: um usuário não acessa a pasta pendente de outro', async () => {
	const objectPath = `artworks/alice/pending/${'c'.repeat(32)}.png`;
	const aliceReference = authenticatedContext('alice').storage().ref(objectPath);
	const bobReference = authenticatedContext('bob').storage().ref(objectPath);

	await assertUploadFails(bobReference.put(
		new Uint8Array([1]),
		artworkMetadata('bob', 'image/png'),
	));
	await assertUploadSucceeds(aliceReference.put(
		new Uint8Array([1]),
		artworkMetadata('alice', 'image/png'),
	));
	await assertFails(bobReference.getMetadata());
	await assertFails(bobReference.delete());
	await assertSucceeds(aliceReference.delete());
});

test('Storage: upload exige ownerId correspondente ao usuário autenticado', async () => {
	const aliceStorage = authenticatedContext('alice').storage();
	const missingOwnerPath = `artworks/alice/pending/${'d'.repeat(32)}.pdf`;
	const wrongOwnerPath = `artworks/alice/pending/${'e'.repeat(32)}.pdf`;

	await assertUploadFails(aliceStorage.ref(missingOwnerPath).put(new Uint8Array([1]), {
		contentType: 'application/pdf',
	}));
	await assertUploadFails(aliceStorage.ref(wrongOwnerPath).put(
		new Uint8Array([1]),
		artworkMetadata('bob', 'application/pdf'),
	));
});

test('Storage: modelo composto exige tipo raster e metadado técnico', async () => {
	const storage = authenticatedContext('alice').storage();
	const validModel = storage.ref(`artworks/alice/pending/${'0'.repeat(32)}.webp`);

	await assertUploadSucceeds(validModel.put(
		new Uint8Array([1]),
		artworkMetadata('alice', 'image/webp', 'personalization-model'),
	));
	await assertSucceeds(validModel.delete());

	await assertUploadFails(storage.ref(`artworks/alice/pending/${'a0'.repeat(16)}.pdf`).put(
		new Uint8Array([1]),
		artworkMetadata('alice', 'application/pdf', 'personalization-model'),
	));
	await assertUploadFails(storage.ref(`artworks/alice/pending/${'b0'.repeat(16)}.png`).put(
		new Uint8Array([1]),
		{
			contentType: 'image/png',
			customMetadata: { ownerId: 'alice' },
		},
	));
});

test('Storage: upload rejeita arquivo vazio, tipo proibido e limite excedido', async () => {
	const storage = authenticatedContext('alice').storage();

	await assertUploadFails(storage.ref(`artworks/alice/pending/${'f'.repeat(32)}.pdf`).put(
		new Uint8Array(),
		artworkMetadata('alice', 'application/pdf'),
	));
	await assertUploadFails(storage.ref(`artworks/alice/pending/${'1'.repeat(32)}.exe`).put(
		new Uint8Array([1]),
		artworkMetadata('alice', 'application/octet-stream'),
	));
	await assertUploadFails(storage.ref(`artworks/alice/pending/${'2'.repeat(32)}.pdf`).put(
		new Uint8Array(MAX_ARTWORK_BYTES + 1),
		artworkMetadata('alice', 'application/pdf'),
	));
});

test('Storage: limite exato de 50 MB continua permitido', async () => {
	const objectPath = `artworks/alice/pending/${'3'.repeat(32)}.pdf`;
	const storageReference = authenticatedContext('alice').storage().ref(objectPath);

	await assertUploadSucceeds(storageReference.put(
		new Uint8Array(MAX_ARTWORK_BYTES),
		artworkMetadata('alice', 'application/pdf'),
	));
	await assertSucceeds(storageReference.delete());
});

test('Storage: nome gerado e extensão precisam corresponder ao MIME', async () => {
	const storage = authenticatedContext('alice').storage();

	await assertUploadFails(storage.ref('artworks/alice/pending/arquivo-do-cliente.pdf').put(
		new Uint8Array([1]),
		artworkMetadata('alice', 'application/pdf'),
	));
	await assertUploadFails(storage.ref(`artworks/alice/pending/${'4'.repeat(32)}.jpg`).put(
		new Uint8Array([1]),
		artworkMetadata('alice', 'application/pdf'),
	));
});

test('Storage: PDF, JPG, PNG e WebP válidos permanecem aceitos', async () => {
	const storage = authenticatedContext('alice').storage();
	const formats = [
		['5', 'pdf', 'application/pdf'],
		['6', 'jpg', 'image/jpeg'],
		['7', 'png', 'image/png'],
		['8', 'webp', 'image/webp'],
	] as const;

	for (const [character, extension, contentType] of formats) {
		const reference = storage.ref(
			`artworks/alice/pending/${character.repeat(32)}.${extension}`,
		);
		await assertUploadSucceeds(reference.put(
			new Uint8Array([1]),
			artworkMetadata('alice', contentType),
		));
		await assertSucceeds(reference.delete());
	}
});

test('Storage: arquivo pendente existente não pode ser sobrescrito', async () => {
	const objectPath = `artworks/alice/pending/${'9'.repeat(32)}.pdf`;
	const storageReference = authenticatedContext('alice').storage().ref(objectPath);

	await assertUploadSucceeds(storageReference.put(
		new Uint8Array([1]),
		artworkMetadata('alice', 'application/pdf'),
	));
	await assertUploadFails(storageReference.put(
		new Uint8Array([2]),
		artworkMetadata('alice', 'application/pdf'),
	));
	await assertSucceeds(storageReference.delete());
});

test('Storage: originais de pedidos recusam acesso direto inclusive do proprietário', async () => {
	const objectPath = `artworks/alice/orders/GB-TESTE/item-1/${'a1'.repeat(16)}.pdf`;
	await seedStorageObject(objectPath, 'alice');

	const aliceReference = authenticatedContext('alice').storage().ref(objectPath);
	const bobReference = authenticatedContext('bob').storage().ref(objectPath);
	const adminReference = authenticatedContext('admin-claim', { admin: true }).storage().ref(objectPath);

	await assertFails(aliceReference.getMetadata());
	await assertFails(bobReference.getMetadata());
	await assertFails(adminReference.getMetadata());
	await assertUploadFails(aliceReference.put(
		new Uint8Array([2]),
		artworkMetadata('alice', 'application/pdf'),
	));
	await assertFails(aliceReference.delete());
});

test('Storage: imagem do catálogo é pública somente para leitura individual', async () => {
	const objectPath = `catalog/products/produto-1/${'b1'.repeat(16)}.png`;
	await environment().withSecurityRulesDisabled(async (context) => {
		await context.storage().ref(objectPath).put(new Uint8Array([1, 2, 3]), {
			contentType: 'image/png',
			customMetadata: { uploadedBy: 'admin-claim' },
		});
	});

	const publicReference = environment().unauthenticatedContext().storage().ref(objectPath);
	await assertSucceeds(publicReference.getMetadata());
	await assertFails(publicReference.delete());
	await assertFails(environment().unauthenticatedContext().storage().ref('catalog/products/produto-1').listAll());
});

test('Storage: somente claim administrativa envia imagens e não pode antecipar a limpeza de 7 dias', async () => {
	const objectPath = `catalog/products/produto-1/${'c1'.repeat(16)}.webp`;
	const adminReference = authenticatedContext('admin-claim', { admin: true }).storage().ref(objectPath);
	const userReference = authenticatedContext('alice').storage().ref(objectPath);

	await assertUploadFails(userReference.put(
		new Uint8Array([1]),
		catalogImageMetadata('alice', 'image/webp'),
	));
	await assertUploadSucceeds(adminReference.put(
		new Uint8Array([1, 2, 3]),
		catalogImageMetadata('admin-claim', 'image/webp'),
	));
	await assertFails(userReference.delete());
	await assertFails(adminReference.delete());
});

test('Storage: imagem de catálogo valida tamanho, MIME, nome e metadados', async () => {
	const storage = authenticatedContext('admin-claim', { admin: true }).storage();

	await assertUploadFails(storage.ref(`catalog/products/produto-1/${'d1'.repeat(16)}.svg`).put(
		new Uint8Array([1]),
		catalogImageMetadata('admin-claim', 'image/svg+xml'),
	));
	await assertUploadFails(storage.ref(`catalog/products/produto-1/${'d2'.repeat(16)}.jpg`).put(
		new Uint8Array([1]),
		catalogImageMetadata('admin-claim', 'image/png'),
	));
	await assertUploadFails(storage.ref('catalog/products/produto-1/capa.png').put(
		new Uint8Array([1]),
		catalogImageMetadata('admin-claim', 'image/png'),
	));
	await assertUploadFails(storage.ref(`catalog/products/produto-1/${'d3'.repeat(16)}.png`).put(
		new Uint8Array(MAX_CATALOG_IMAGE_BYTES + 1),
		catalogImageMetadata('admin-claim', 'image/png'),
	));
	await assertUploadFails(storage.ref(`catalog/products/produto-1/${'d4'.repeat(16)}.png`).put(
		new Uint8Array([1]),
		catalogImageMetadata('outra-pessoa', 'image/png'),
	));
});

test('Storage: imagem existente do catálogo não pode ser sobrescrita', async () => {
	const objectPath = `catalog/products/produto-1/${'e1'.repeat(16)}.jpg`;
	const reference = authenticatedContext('admin-claim', { admin: true }).storage().ref(objectPath);

	await assertUploadSucceeds(reference.put(
		new Uint8Array([1]),
		catalogImageMetadata('admin-claim', 'image/jpeg'),
	));
	await assertUploadFails(reference.put(
		new Uint8Array([2]),
		catalogImageMetadata('admin-claim', 'image/jpeg'),
	));
	await assertFails(reference.delete());
});

test('Storage: imagens administrativas são públicas e somente administrador altera', async () => {
	const adminStorage = authenticatedContext('admin-claim', { admin: true }).storage();
	const userStorage = authenticatedContext('alice').storage();
	const publicStorage = environment().unauthenticatedContext().storage();

	for (const [scope, owner, uploadIdCharacter] of [
		['categories', 'livros', 'a'],
		['site', 'logo', 'b'],
		['promotions', 'oferta', 'c'],
	] as const) {
		const objectPath = `catalog/${scope}/${owner}/${uploadIdCharacter.repeat(32)}.png`;
		const adminReference = adminStorage.ref(objectPath);
		await assertUploadFails(userStorage.ref(objectPath).put(
			new Uint8Array([1]),
			catalogImageMetadata('alice', 'image/png'),
		));
		await assertUploadSucceeds(adminReference.put(
			new Uint8Array([1, 2, 3]),
			catalogImageMetadata('admin-claim', 'image/png'),
		));
		await assertSucceeds(publicStorage.ref(objectPath).getMetadata());
		await assertFails(adminReference.delete());
	}

	await assertUploadFails(adminStorage.ref('catalog/site/logo/logo.png').put(
		new Uint8Array([1]),
		catalogImageMetadata('admin-claim', 'image/png'),
	));
});

test('Storage: fonte WOFF2 é pública e exige claim, nome, MIME e limite válidos', async () => {
	const validPath = `catalog/fonts/montserrat/${'f1'.repeat(16)}.woff2`;
	const adminStorage = authenticatedContext('admin-claim', { admin: true }).storage();
	const userStorage = authenticatedContext('alice').storage();
	const metadata = catalogImageMetadata('admin-claim', 'font/woff2');

	await assertUploadFails(userStorage.ref(validPath).put(new Uint8Array([1]), metadata));
	await assertUploadFails(adminStorage.ref('catalog/fonts/montserrat/fonte.woff2').put(new Uint8Array([1]), metadata));
	await assertUploadFails(adminStorage.ref(`catalog/fonts/montserrat/${'f2'.repeat(16)}.woff2`).put(
		new Uint8Array([1]),
		catalogImageMetadata('admin-claim', 'font/ttf'),
	));
	await assertUploadFails(adminStorage.ref(`catalog/fonts/montserrat/${'f3'.repeat(16)}.woff2`).put(
		new Uint8Array(MAX_ADMIN_FONT_BYTES + 1),
		metadata,
	));
	const reference = adminStorage.ref(validPath);
	await assertUploadSucceeds(reference.put(new Uint8Array([1, 2, 3, 4]), metadata));
	await assertSucceeds(environment().unauthenticatedContext().storage().ref(validPath).getMetadata());
	await assertFails(reference.delete());
});

test('Storage: caminhos fora das áreas autorizadas são bloqueados', async () => {
	const objectPath = 'catalogo-interno/banner.png';
	await seedStorageObject(objectPath, 'alice', 'image/png');

	const reference = authenticatedContext('alice').storage().ref(objectPath);
	await assertFails(reference.getMetadata());
	await assertUploadFails(reference.put(
		new Uint8Array([1]),
		artworkMetadata('alice', 'image/png'),
	));
	await assertFails(reference.delete());
});

test('Storage: TTF e OTF mantêm autorização, MIME correspondente e arquivos imutáveis', async () => {
  const admin = authenticatedContext('admin-claim', { admin: true }).storage();
  const user = authenticatedContext('alice').storage();
  const publicStorage = environment().unauthenticatedContext().storage();
  for (const [ext, mime] of [['ttf', 'font/ttf'], ['otf', 'font/otf']]) {
    const path = `catalog/fonts/fixture/${'ab'.repeat(16)}.${ext}`;
    const metadata = catalogImageMetadata('admin-claim', mime);
    await assertUploadFails(user.ref(path).put(new Uint8Array([1]), metadata));
    await assertUploadFails(publicStorage.ref(path).put(new Uint8Array([1]), metadata));
    await assertUploadFails(admin.ref(path).put(new Uint8Array([1]), catalogImageMetadata('admin-claim', 'font/woff2')));
    await assertUploadFails(admin.ref(path).put(new Uint8Array([1]), catalogImageMetadata('alice', mime)));
    await assertUploadFails(admin.ref(path).put(new Uint8Array(MAX_ADMIN_FONT_BYTES + 1), metadata));
    await assertUploadSucceeds(admin.ref(path).put(new Uint8Array([1]), metadata));
    await assertSucceeds(publicStorage.ref(path).getMetadata());
    await assertUploadFails(admin.ref(path).put(new Uint8Array([2]), metadata));
    await assertFails(admin.ref(path).delete());
  }
});

test('Custom roles: registered policies grant only selected Firestore/Storage access and revocation closes an unchanged token', async () => {
  const epoch = 'a'.repeat(32), role = 'custom-imagens';
  await seedDocuments([
    ['_staffAccess/worker', { schemaVersion: 1, enabled: true, epoch, roleId: role }],
    [`_staffRoles/${role}`, { schemaVersion: 1, enabled: true, revision: 'b'.repeat(32), name: 'Design', permissions: ['products.images'] }],
    ['anuncios/produto-1', validProduct()],
  ]);
  const context = authenticatedContext('worker', { admin: false, staffRole: role, gbStaffEpoch: epoch });
  await assertFails(context.firestore().doc('anuncios/produto-1').update({ imagem: 'https://example.com/new.png' }));
  await assertFails(context.firestore().doc('anuncios/produto-1').update({ nome: 'Nome proibido' }));
  const upload = `catalog/products/produto-1/${'ab'.repeat(16)}.png`;
  await assertUploadSucceeds(context.storage().ref(upload).put(new Uint8Array([1]), catalogImageMetadata('worker', 'image/png')));
  await assertFails(context.firestore().doc('_staffProfiles/worker').set({ name: 'Forjado' }));
  await assertFails(context.firestore().collection('_operationsActivity').add({ actor: 'worker', action: 'product.images' }));
  await seedDocuments([[`_staffRoles/${role}`, { schemaVersion: 1, enabled: true, revision: 'c'.repeat(32), name: 'Design', permissions: [] }]]);
  await assertFails(context.firestore().doc('anuncios/produto-1').update({ imagem: 'https://example.com/revoked.png' }));
  await assertUploadFails(context.storage().ref(`catalog/products/produto-1/${'bc'.repeat(16)}.png`).put(new Uint8Array([1]), catalogImageMetadata('worker', 'image/png')));
});

test('Removed operations packages stay private even for administrators', async () => {
  const path = `operations/releases/12345678-1234-4234-8234-123456789012/${'a'.repeat(32)}.zip`;
  await seedStorageObject(path, 'admin-claim', 'application/zip');
  const reference = authenticatedContext('admin-claim', { admin: true }).storage().ref(path);
  await assertFails(reference.getMetadata()); await assertFails(reference.delete());
  await assertUploadFails(reference.put(new Uint8Array([80,75,3,4]), catalogImageMetadata('admin-claim', 'application/zip')));
});

test('reviews and aggregates are public reads with server-only writes, including for administrators', async () => {
  await seedDocuments([
    ['anuncios/product', validProduct()],
    ['anuncios/product/reviews/review', { rating: 5, comment: 'Aprovado', authorName: 'Ana', verifiedPurchase: true }],
    ['productRatings/product', { count: 1, sum: 5, average: 5 }],
    ['_adminAccess/review-admin', { schemaVersion: 1, enabled: true, epoch: 'legacy' }],
  ]);
  for (const context of [environment().unauthenticatedContext(), authenticatedContext('buyer'), authenticatedContext('review-admin', { admin: true })]) {
    for (const path of ['anuncios/product/reviews/review', 'productRatings/product']) {
      await assertSucceeds(context.firestore().doc(path).get());
      await assertFails(context.firestore().doc(path).set({ rating: 1, count: 100, sum: 500, average: 5 }));
      await assertFails(context.firestore().doc(path).delete());
    }
  }
});
test('profiles and review ownership proofs cannot be read or written directly by any client', async () => {
  await seedDocuments([['_customerProfiles/buyer', { cpf: '52998224725' }], ['_reviewOwners/proof', { uid: 'buyer', orderId: 'private' }], ['_adminAccess/profile-admin', { schemaVersion: 1, enabled: true, epoch: 'legacy' }]]);
  for (const context of [environment().unauthenticatedContext(), authenticatedContext('buyer'), authenticatedContext('profile-admin', { admin: true })]) {
    for (const path of ['_customerProfiles/buyer','_reviewOwners/proof']) {
      await assertFails(context.firestore().doc(path).get());
      await assertFails(context.firestore().doc(path).set({ role: 'admin' }));
    }
  }
});
test('bundle catalog writes must pass through the server even for an administrator', async () => {
  await seedDocuments([['_adminAccess/bundle-admin', { schemaVersion: 1, enabled: true, epoch: 'legacy' }], ['anuncios/plain', validProduct()], ['anuncios/bundle', validProduct({ pacote: { components: [] } })]]);
  const db = authenticatedContext('bundle-admin', { admin: true }).firestore();
  await assertFails(db.doc('anuncios/plain').update({ nome: 'Produto comum' }));
  await assertFails(db.doc('anuncios/plain').update({ pacote: { components: [] } }));
  await assertFails(db.doc('anuncios/new-bundle').set(validProduct({ pacote: { components: [] } })));
  await assertFails(db.doc('anuncios/bundle').update({ nome: 'Alteração direta' }));
  await assertFails(db.doc('anuncios/bundle').delete());
});

test('unverified password accounts cannot read their own private data or upload until verification', async () => {
  const unverified = authenticatedContext('alice', { email_verified: false, firebase: { sign_in_provider: 'password' } });
  const verified = authenticatedContext('alice', { email_verified: true, firebase: { sign_in_provider: 'password' } });
  await seedDocuments([['users/alice', { uid: 'alice', email: 'alice@example.com', role: 'user' }]]);
  await assertFails(unverified.firestore().doc('users/alice').get());
  await assertSucceeds(verified.firestore().doc('users/alice').get());
  const file = `artworks/alice/pending/${'a1'.repeat(16)}.pdf`;
  await assertUploadFails(unverified.storage().ref(file).put(new Uint8Array([1]), artworkMetadata('alice', 'application/pdf')));
  await assertUploadSucceeds(verified.storage().ref(file).put(new Uint8Array([1]), artworkMetadata('alice', 'application/pdf')));
});

test('Firestore: e-mail atualizado somente com endereço confirmado no token; conta encerrada não recria perfil', async () => {
  await seedDocuments([
    ['users/alice', { uid: 'alice', email: 'old@gb.test', role: 'user' }],
    ['orders/closed-customer-order', { userId: 'alice' }],
  ]);
  const verified = authenticatedContext('alice', { email: 'new@gb.test', email_verified: true }).firestore();
  const unverified = authenticatedContext('alice', { email: 'new@gb.test', email_verified: false }).firestore();
  await assertFails(unverified.doc('users/alice').update({ email: 'new@gb.test' }));
  await assertFails(verified.doc('users/alice').update({ email: 'other@gb.test' }));
  await assertSucceeds(verified.doc('users/alice').update({ email: 'new@gb.test' }));
  await assertFails(verified.doc('users/alice').update({ role: 'admin' }));
  await seedDocuments([['_closedCustomerAccounts/alice', { closedAt: '2026-12-23T12:00:00Z' }]]);
  await assertFails(verified.doc('orders/closed-customer-order').get());
  await assertFails(verified.doc('users/alice').get());
  await environment().withSecurityRulesDisabled(async context => { await context.firestore().doc('users/alice').delete(); });
  await assertFails(verified.doc('users/alice').set({ uid: 'alice', email: 'new@gb.test', role: 'user' }));
});
