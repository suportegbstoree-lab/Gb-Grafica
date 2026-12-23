import { scheduleCorporateStaffDeletion, cancelCorporateStaffDeletion, listCorporateStaffDeletions, pendingCorporateStaffDeletion, processDueCorporateStaffDeletions, isCorporateStaffEmail, type CorporateDeletionDeps } from './corporateStaffDeletion.js';
import { corporateMailboxCreator, corporateStaffOverview, corporateStaffActivationPending, provisionCorporateStaff, finishCorporateStaff, cancelCorporateStaffInvite, cancelCorporateStaffInviteForEmail, activateCorporateStaff, sendCorporateStaffInvitation, type CorporateStaffDeps } from './corporateStaff.js';
import { PurelymailError } from './purelymail.js';
import { CORPORATE_DOMAIN } from '../lib/corporateStaff.js';
import { closeCustomerAccount, CLOSED_CUSTOMER_ACCOUNTS } from './customerAccountDeletion.js';
import { OperationsError } from '../lib/operations.js';
import { requiresVerifiedEmail } from '../lib/accountAuthentication.js';
import { createSalesAdminRouter } from './salesAdmin.js';
import { CouponError, couponChanged, selectCoupon, reserveCoupon, markCouponProviderAttempt, settleCoupon, reviewCouponHolds } from './salesCoupons.js';
import { discountedCheckoutItems } from '../lib/salesCoupons.js';
import { productSku } from '../lib/productSales.js';
import { variantImage } from '../lib/variantImage.js';
import { cleanupCatalog, scheduleCatalogAssetRemoval } from './catalogRetention.js';
import { isRetainedAssetPath } from '../lib/catalogRetention.js';
import { PagBankWebhookKeys } from './pagbankWebhookSignature.js';
import { pagBankEnvironment, pagBankBaseUrl, pagBankSignatureMode, pagBankPublicUrl, pagBankWebhookUrl, PAGBANK_WEBHOOK_HEALTH, PAGBANK_WEBHOOK_PATH } from './pagbankConfiguration.js';
import { prepareWorkActivity } from './workTracking.js';
import { createStaffDocumentRouters,cleanupStaffDocuments } from './staffDocuments.js';
import { productPrice, productCustomization, productPdfOrder, resolveProductProduction } from '../lib/productCustomization.js';
import { retainedAssetPath } from '../lib/catalogRetention.js';
import { defaultProductArtwork, productCustomerImage } from './pdfTemplates.js';
import { cleanupStaffPdfBatches } from './staffPdfBatches.js';
import { maintenanceWithLabelRetention } from './staffLabelMaintenance.js';
import { createStaffPdfLibraryRouter } from './staffPdfLibrary.js';
import { workshopPrintAgentRouter } from './workshopCheckout.js';
import { workRequestContext } from './workTracking.js';
import { createWorkRouter,type WorkActor } from './workRouter.js';
import { createCustomerAccountRouters } from './customerAccount.js';
import { expandBundleShipping } from './bundleShipping.js';
import { parseBundle, validateBundleItems, discountBundle, orderItems } from '../lib/bundles.js';
import { createEmailRouters } from './emailRouter.js';
import { queueOrderStatusEmail, sendLatestOrderEmail } from './customerEmails.js';
import { dispatchCustomerEmails } from './emailCampaigns.js';
import { activityActor,recordStaffActivity } from './staffActivity.js';
import { createCatalogManagementRouter } from './catalogManagement.js';
import { staffRoleName, validStaffName } from '../lib/staffAccess.js';
import { resolveOrderInitial } from './decorativeInitial.js';
import { isAlphabetImagePath } from '../lib/decorativeInitial.js';
import { createOperationsRouter } from './operationsRouter.js';
import { createOrderWithDocuments, sendOrderEmail } from './orderDocuments.js';
import { pendingBackPdf, templateArtwork } from './pdfTemplates.js';
import { isTemplatePath } from '../lib/pdfTemplate.js';
import { validMelhorEnvioTrackingCode, validTrackingCode } from '../lib/tracking.js';
import { cronAuthorized, syncCorreiosTracking, processTrackingJobs } from './correiosTracking.js';
import { expirePromotions } from './maintenance.js';
import { createProductionLabel, productionLabelFingerprint } from './productionLabel.js';
import type { Order } from '../types.js';
import { CatalogRelayError, startCatalogRelay, sendCatalogRelayChunk } from './catalogRelay.js';
import { ADMIN_CATALOG_LEASE_COLLECTION, catalogLeaseAllows } from './adminCatalogLease.js';
import { isAdminImagePath, isAdminFontPath } from '../lib/adminAsset.js';
import { isCatalogImagePath } from '../lib/catalogImage.js';
import type { AdminAccessRecord } from '../lib/adminAccess.js';
import { adminAccessRecordAllows, adminAccessIsProtected, ADMIN_ACCESS_COLLECTION } from '../lib/adminAccess.js';
import { createStaffBackend, assignStaffRole, updateStaffRole, deleteStaffRole, removeStaffMember, staffAccountIsAdministrator, userStaffPermissions, StaffAccessError } from './staffAccess.js';
import { grantAdminAccess, revokeAdminAccess, createAdminAccessBackend } from './adminAccess.js';
import { queueStaffEmail, sendStaffEmail, staffEmailConfigured } from './staffEmail.js';
import { STAFF_ACCESS_COLLECTION, STAFF_ROLES_COLLECTION, STAFF_ROLE_LABELS, DEFAULT_ROLE_PERMISSIONS, isStaffRoleId, validStaffRole, validStaffAccess, type StaffPermission, type StaffRoleId, type AssignedRole } from '../lib/staffAccess.js';
import { parsePrintProfile, printProfileKey, type PrintProfile, type ArtworkApproval } from '../lib/printProfile.js';
import { createHash, randomUUID } from 'node:crypto';
import express from 'express';
import axios from 'axios';
import cors from 'cors';
import { getAdminServices, isFirebaseAdminConfigured } from './firebaseAdmin.js';
import { ArtworkRelayError, sendArtworkRelayChunk, startArtworkRelay } from './artworkRelay.js';
import {
	createCartItemId,
	isValidBrazilianPhone,
	isValidCpf,
	parseMoneyToCents,
} from '../lib/commerce.js';
import {
	isAllowedArtwork,
	isOrderArtworkPath,
	isOrderPersonalizationModelPath,
	isPendingArtworkPath,
	isPendingPersonalizationModelPath,
	matchesArtworkSignature,
	sanitizeArtworkName,
} from '../lib/artwork.js';
import { isComposablePersonalizationImage } from '../lib/personalizationModel.js';
import {
	copyArtworkVersion,
	deleteArtworkVersion,
	parseArtworkObjectGeneration,
	readArtworkPrefix,
	type ArtworkObjectVersion,
} from './artworkObjectVersion.js';
import {
	allowedFulfillmentTransitions,
	isFulfillmentStatus,
	legacyFulfillmentStatus,
	legacyStatusForFulfillment,
	type DeliveryMethod,
	type FulfillmentStatus,
	type PaymentStatus,
} from '../lib/orderStatus.js';
import {
	pagBankBuyerFeeCents,
	parsePagBankWebhookEvent,
	paymentEventTransition,
	validatePagBankWebhookEvent,
	type PagBankWebhookEvent,
} from './pagbankWebhook.js';
import { reconcilePagBankCheckout } from './pagbankReconciliation.js';
import {
	checkoutRequestDocumentId,
	normalizeCheckoutRequestId,
	trustedPagBankPayLink,
} from './checkoutSecurity.js';
import { pagBankAuthenticityFailureReason } from './pagbankAuthenticity.js';
import type { PagBankAuthenticityFailureReason } from './pagbankAuthenticity.js';
import {
	savePagBankCheckoutEvidence,
	savePagBankWebhookEvidence,
} from './pagbankHomologation.js';
import {
	pagBankNotificationMatchesProviderEvent,
	parsePagBankNotificationForProviderLookup,
} from './pagbankWebhookFallback.js';
import { isCurrentLegalAcceptance, LEGAL_VERSIONS } from '../lib/legal.js';
import {
	activePersonalizationFonts,
	isProductCustomizationType,
	legacyTextCustomization,
	normalizeTextCustomization,
	productRequiresArtwork,
	productRequiresText,
	textCustomizationFingerprint,
	type TextCustomization,
} from '../lib/textCustomization.js';
import { promotionalPrice } from '../lib/promotions.js';
import type { Anuncio, Promocao } from '../types.js';
import {
	logEvent,
	requestObservability,
	requestRequestId,
	responseRequestId,
} from './observability.js';
import { FieldValue, getFirestore, type DocumentReference } from 'firebase-admin/firestore';
import { getAppCheck } from 'firebase-admin/app-check';
import {
	APP_CHECK_HEADER,
	configuredAppCheckMode,
	configuredAppCheckAppIds,
	evaluateAppCheck,
} from './appCheck.js';
import firebaseClientConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { AdminAiError, adminAiInstruction, generateAdminAiText, vertexAiConfig } from './adminAi.js';
import { CorreiosError } from './correiosError.js';
import { melhorEnvioConfig, quoteMelhorEnvio, type MelhorEnvioConfig } from './melhorEnvio.js';
import { ShippingError } from './shippingError.js';
import { shipmentLabelOperation, shipmentLabelView } from './shipmentLabelOperation.js';
import { nfeCheckoutSnapshot, nfeOrderSummaries, orderNfeDraft } from './nfeDraft.js';
import { simulateNfe } from './nfeSimulation.js';
import { NfeDraftError } from './nfeDraftError.js';
import { manageNfeDefaults } from './nfeDefaults.js';
import { lookupPostalAddress } from './postalAddress.js';
import { NFE_SUMMARY_PAGE_SIZE, parseNfeRecipient } from '../lib/nfe.js';
import type { ShipmentLabelView } from '../lib/shipmentLabel.js';
import { validateShipmentSender } from './melhorEnvioShipment.js';
import { processMelhorEnvioTracking, syncMelhorEnvioTracking } from './melhorEnvioTracking.js';
import { shippingParcelsForCart } from './shippingCart.js';
import { canIssueMelhorEnvioLabel, type MelhorEnvioShippingOption, type ShippingParcel } from '../lib/shipping.js';

type RawBodyRequest = express.Request & { rawBody?: string; rawBodyBytes?: Buffer };
type PlainRecord = Record<string, unknown>;

interface ShippingQuote {
	cep: string;
	originCep: string;
	environment?: MelhorEnvioConfig['environment'];
	amountCents: number;
	address: string;
	state: string;
	street: string;
	neighborhood: string;
	city: string;
	cityCode?: string;
	options: MelhorEnvioShippingOption[];
	parcels: ShippingParcel[];
	quotedAt: string;
	expiresAt: string;
	selected?: MelhorEnvioShippingOption;
}

interface NormalizedCartItem {
  components?: NormalizedCartItem[];
  initialVersion?: ArtworkObjectVersion;
  customerImageVersion?: ArtworkObjectVersion;
  additionalModelVersions?: ArtworkObjectVersion[];
	artworkVersion?: ArtworkObjectVersion;
	modelVersion?: ArtworkObjectVersion;
	backModelVersion?: ArtworkObjectVersion;
	backOriginalVersion?: ArtworkObjectVersion;
	cartItem: {
    sku?: string;
    imagemClientePath?: string;
    paginasModelo?: string[];
    baseImagemPedido?: boolean;
    moldePedido?: import('../lib/productCustomization.js').ProductPdfOrder;
    textoMolde?: string;
    moldeRevisao?: string;
		id: string;
		productId: string;
    bundleItems?: import('../types.js').CartItem[];
    bundleRevision?: string;
    bundleQuantityAllowed?: boolean;
		templateId?: string;
    inicialPath?: string;
    inicialLetra?: string;
    inicialTamanho?: number;
		nome: string;
		imagem: string;
		preco: string;
		precoOriginal?: string;
		promocaoId?: string;
		descontoPercentual?: number;
		selecoes: Record<string, string>;
		quantidade: number;
		arquivoPath?: string;
		arquivoNome?: string;
		modeloPath?: string;
		modeloNome?: string;
		contracapaPath?: string;
		contracapaOriginalPath?: string;
		contracapaOriginalNome?: string;
		contracapaNome?: string;
		contracapaModo?: 'automatic' | 'custom';
		textoPersonalizado?: string;
		personalizacaoTexto?: TextCustomization;
		printProfile?: PrintProfile;
		aprovacaoArte?: ArtworkApproval;
	};
	checkoutItem: {
		reference_id: string;
		name: string;
		description: string;
		quantity: number;
		unit_amount: number;
		image_url?: string;
	};
	amountCents: number;
}

interface PagBankCheckoutResponse {
	id?: string;
	status?: string;
	links?: Array<{ rel?: string; href?: string }>;
}

interface StoredPaymentReconciliationResult {
	paymentStatus: unknown;
	pagbankStatus: unknown;
	reconciled: boolean;
	providerEvent: PagBankWebhookEvent | null;
}

class HttpError extends Error {
	constructor(
		public readonly status: number,
		public readonly publicMessage: string,
		public readonly code?: string,
	) {
		super(publicMessage);
		this.name = 'HttpError';
	}
}

const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

function enforceRateLimit(key: string, limit: number, windowMs: number) {
	const now = Date.now();
	if (rateLimitBuckets.size > 5_000) {
		for (const [bucketKey, bucket] of rateLimitBuckets) {
			if (bucket.resetAt <= now) rateLimitBuckets.delete(bucketKey);
		}
	}
	const current = rateLimitBuckets.get(key);

	if (!current || current.resetAt <= now) {
		rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
		return;
	}

	if (current.count >= limit) {
		throw new HttpError(429, 'Muitas tentativas em pouco tempo. Aguarde e tente novamente.');
	}

	current.count += 1;
}

async function enforceDistributedRateLimit(
	db: ReturnType<typeof getAdminServices>['db'],
	key: string,
	limit: number,
	windowMs: number,
) {
	const now = Date.now();
	const documentId = createHash('sha256').update(key).digest('hex');
	const rateLimitRef = db.collection('_rateLimits').doc(documentId);

	await db.runTransaction(async transaction => {
		const snapshot = await transaction.get(rateLimitRef);
		const data = snapshot.data() as PlainRecord | undefined;
		const resetAt = typeof data?.resetAt === 'number' ? data.resetAt : 0;
		const count = typeof data?.count === 'number' ? data.count : 0;

		if (!snapshot.exists || resetAt <= now) {
			transaction.set(rateLimitRef, {
				count: 1,
				resetAt: now + windowMs,
				expiresAt: new Date(now + windowMs + 24 * 60 * 60 * 1000),
			});
			return;
		}

		if (count >= limit) {
			throw new HttpError(429, 'Muitas tentativas em pouco tempo. Aguarde e tente novamente.');
		}

		transaction.update(rateLimitRef, { count: count + 1 });
	});
}

const app = express();
app.use(workRequestContext);

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(requestObservability);

app.use((req, res, next) => {
	if (req.path === '/api' || req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
	res.setHeader('X-Content-Type-Options', 'nosniff');
	res.setHeader('X-Frame-Options', 'DENY');
	res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
	res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
	res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
	if (process.env.NODE_ENV === 'production') {
		res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
		res.setHeader(
			'Content-Security-Policy',
			"default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' https://apis.google.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data: https://firebasestorage.googleapis.com; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://www.google.com/recaptcha/; frame-src blob: https://accounts.google.com https://*.firebaseapp.com https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/; upgrade-insecure-requests",
		);
	}
	next();
});

function configuredOrigins(): Set<string> {
	const candidates = [
		process.env.APP_URL,
		...(process.env.APP_ALLOWED_ORIGINS || process.env.CORS_ORIGINS || '').split(','),
	];
	const origins = new Set<string>();

	for (const candidate of candidates) {
		if (!candidate?.trim()) continue;
		try {
			const parsed = new URL(candidate.trim());
			if (parsed.protocol === 'http:' || parsed.protocol === 'https:') origins.add(parsed.origin);
		} catch {
			// APP_URL is validated with a user-facing error when checkout needs it.
		}
	}

	return origins;
}

app.use(cors({
	origin: (origin, callback) => {
		const allowedOrigins = configuredOrigins();
		const isLocalDevelopmentOrigin = process.env.NODE_ENV !== 'production' && Boolean(
			origin && /^https?:\/\/(localhost|127\.0\.0\.1|terminal\.local)(:\d+)?$/.test(origin),
		);

		// Requests without an Origin include server-to-server webhooks and local tools.
		if (!origin || allowedOrigins.has(origin) || isLocalDevelopmentOrigin) {
			callback(null, true);
			return;
		}

		callback(new HttpError(403, 'Origem não autorizada.', 'ORIGIN_NOT_ALLOWED'));
	},
	methods: ['GET', 'POST', 'OPTIONS'],
	allowedHeaders: ['Content-Type', 'X-Work-Task', 'Authorization', 'X-Authenticity-Token', 'X-Firebase-AppCheck', 'X-Request-Id'],
	exposedHeaders: ['X-Request-Id'],
}));

app.use('/api', (req, res, next) => {
	if (req.path !== '/email/unsubscribe' && ['POST', 'PUT', 'PATCH'].includes(req.method) && !req.is(['application/json', 'application/*+json'])) {
		sendError(res, new HttpError(415, 'Envie o corpo da requisição em JSON.', 'UNSUPPORTED_MEDIA_TYPE'));
		return;
	}
	next();
});

// Somente usuários autenticados alcançam o parser maior. As demais rotas mantêm 256 KiB.
const relayJson = express.json({ limit: '3mb' });
app.use('/api/artwork-uploads', (req, res, next) => {
	if (process.env.ARTWORK_UPLOAD_RELAY_MODE !== 'enabled') return next();
	void Promise.resolve(requireAppCheck(req, res, checkError => {
		if (checkError) return next(checkError);
		void requireFirebaseUser(req).then(user => {
			res.locals.artworkRelayUser = user;
			relayJson(req, res, next);
		}).catch(caught => sendArtworkRelayError(res, caught));
	})).catch(caught => sendArtworkRelayError(res, caught));
});

app.use('/api/admin/catalog-uploads', (req, res, next) => {
  void Promise.resolve(requireAppCheck(req, res, checkError => {
    if (checkError) return next(checkError);
    void requireCatalogLeaseUser(req).then(user => {
      res.locals.catalogLeaseUser = user;
      relayJson(req, res, next);
    }).catch(caught => sendCatalogRelayError(res, caught));
  })).catch(caught => sendCatalogRelayError(res, caught));
});

// Large font catalogs use a bounded parser only on the existing config mutation route.
app.post('/api/admin/catalog/config/main', express.json({
  limit: '800kb',
  verify: (request, _response, buffer) => {
    (request as RawBodyRequest).rawBody = buffer.toString('utf8');
    (request as RawBodyRequest).rawBodyBytes = Buffer.from(buffer);
  },
}));

const defaultJson = express.json({
	limit: '256kb',
	verify: (request, _response, buffer) => {
		(request as RawBodyRequest).rawBody = buffer.toString('utf8');
    (request as RawBodyRequest).rawBodyBytes = Buffer.from(buffer);
	},
});
app.use((req, res, next) => {
  // The label router parses its larger PDF batches after checking the employee's permission.
  if (req.path.startsWith('/api/admin/pdf-library/label-categories/archive/upload/')) return next();
  defaultJson(req, res, next);
});

const requireAppCheck: express.RequestHandler = async (req, res, next) => {
	const mode = configuredAppCheckMode(process.env.FIREBASE_APP_CHECK_MODE);
	const allowedAppIds = configuredAppCheckAppIds(process.env.FIREBASE_APP_CHECK_ALLOWED_APP_IDS, firebaseClientConfig.appId);
	if (!mode || (mode !== 'off' && !allowedAppIds)) {
		sendError(res, new HttpError(
			503,
			'A validação de segurança está configurada incorretamente.',
			'APP_CHECK_CONFIGURATION_ERROR',
		));
		return;
	}

	const evaluation = await evaluateAppCheck({
		mode,
		allowedAppIds,
		headerValue: req.header(APP_CHECK_HEADER),
		getVerifier: () => {
			const appCheck = getAppCheck(getAdminServices().app);
			return token => appCheck.verifyToken(token);
		},
	});
	res.locals.appCheck = { mode, verified: evaluation.verified };

	if (evaluation.allowed) {
		if (evaluation.failureReason) {
			logEvent('warn', 'app_check_monitor_observation', {
				request_id: responseRequestId(res),
				method: req.method,
				path: req.route?.path || req.path,
				reason: evaluation.failureReason,
			});
		}
		next();
		return;
	}

	if (evaluation.failureReason === 'unavailable') {
		sendError(res, new HttpError(
			503,
			'A validação de segurança está temporariamente indisponível.',
			'APP_CHECK_UNAVAILABLE',
		));
		return;
	}

	sendError(res, new HttpError(
		401,
		'Não foi possível validar a segurança desta sessão. Atualize a página e tente novamente.',
		evaluation.failureReason === 'missing' ? 'APP_CHECK_REQUIRED' : 'APP_CHECK_INVALID',
	));
};

// Diagnóstico somente de leitura. Não retorna tokens, credenciais nem dados de usuários.
app.get('/api/app-check/status', requireAppCheck, (_req, res) => {
	logEvent('info', 'app_check_status', { request_id: responseRequestId(res), ...res.locals.appCheck });
	res.json(res.locals.appCheck);
});

function getPagBankConfig() {
  const environment = pagBankEnvironment(process.env.PAGBANK_ENV);
  if (!environment) throw new HttpError(503, 'PAGBANK_ENV deve ser sandbox ou production.', 'PAGBANK_CONFIGURATION');
  return { token: process.env.PAGBANK_TOKEN?.trim() || '', environment, baseUrl: pagBankBaseUrl(environment) };
}

function getPublicAppUrl(req: express.Request): string {
	const configuredUrl = process.env.APP_URL?.trim();

	if (configuredUrl) {
		try {
			return pagBankPublicUrl(configuredUrl, process.env.NODE_ENV === 'production');
		} catch {
			throw new HttpError(500, 'APP_URL está inválida no servidor.');
		}
	}

	if (process.env.NODE_ENV === 'production') {
		throw new HttpError(500, 'APP_URL não está configurada no servidor.');
	}

	const host = req.get('host');
	if (!host) throw new HttpError(500, 'Não foi possível identificar a URL da aplicação.');

	const forwardedProtocol = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
	const protocol = forwardedProtocol === 'https' ? 'https' : 'http';
	return `${protocol}://${host}`;
}

function isPlainRecord(value: unknown): value is PlainRecord {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textValue(value: unknown, maxLength: number): string {
	return typeof value === 'string'
		? value.trim().replace(/\s+/g, ' ').slice(0, maxLength)
		: '';
}

function httpUrl(value: unknown, maxLength = 2048): string | undefined {
	if (typeof value !== 'string' || !value.trim()) return undefined;

	const candidate = value.trim().slice(0, maxLength);
	try {
		const parsed = new URL(candidate);
		if (!['http:', 'https:'].includes(parsed.protocol)) return undefined;
		return candidate;
	} catch {
		return undefined;
	}
}

function validCpf(value: unknown): string {
	const cpf = typeof value === 'string' ? value.replace(/\D/g, '') : '';
	if (!isValidCpf(cpf)) throw new HttpError(422, 'Informe um CPF válido.');
	return cpf;
}

function validPhone(value: unknown): { digits: string; area: string; number: string } {
	const digits = typeof value === 'string' ? value.replace(/\D/g, '') : '';
	if (!isValidBrazilianPhone(digits)) throw new HttpError(422, 'Informe um telefone brasileiro válido.');
	return { digits, area: digits.slice(0, 2), number: digits.slice(2) };
}

function validDeliveryNumber(value: unknown): string {
	const number = textValue(value, 20);
	if (!number || !/^[\p{L}\p{N} .\-/]+$/u.test(number)) {
		throw new HttpError(422, 'Informe o número do endereço.');
	}
	return number;
}

function validAddressField(value: unknown, label: string, maxLength: number): string {
	const field = textValue(value, maxLength);
	if (field.length < 2) throw new HttpError(422, `Informe ${label} do endereço.`);
	return field;
}

async function requireFirebaseUser(req: express.Request) {
	const authorization = req.header('authorization') || '';
	const match = authorization.match(/^Bearer\s+(.+)$/i);
	if (!match || match[1].length > 8_192) throw new HttpError(401, 'Sua sessão expirou. Faça login novamente.');

	let auth;
	try {
		auth = getAdminServices().auth;
	} catch (error) {
		logEvent('error', 'firebase_admin_unavailable', {
			request_id: requestRequestId(req),
			error,
		});
		throw new HttpError(503, 'A autenticação do servidor ainda não está configurada.');
	}

	try {
		const claims = await auth.verifyIdToken(match[1], true);
		if (requiresVerifiedEmail(claims)) throw new HttpError(403, 'Confirme seu e-mail antes de continuar.');
		return claims;
	} catch (error) {
		if (error instanceof HttpError) throw error;
		const code = (error as { code?: unknown })?.code;
		if (typeof code === 'string' && new Set([
			'auth/argument-error', 'auth/invalid-argument', 'auth/invalid-id-token',
			'auth/id-token-expired', 'auth/id-token-revoked', 'auth/user-disabled', 'auth/user-not-found',
		]).has(code)) {
			throw new HttpError(401, 'Sua sessão expirou. Faça login novamente.');
		}
		logEvent('error', 'firebase_token_verification_unavailable', {
			request_id: requestRequestId(req),
			reason_code: typeof code === 'string' && /^auth\/[a-z-]{1,80}$/.test(code) ? code : 'unknown',
		});
		throw new HttpError(503, 'A autenticação está temporariamente indisponível. Tente novamente.');
	}
}

async function requireAdminUser(req: express.Request) {
	const firebaseUser = await requireFirebaseUser(req);
	const { db } = getAdminServices();
	if (!(await userIsAdmin(firebaseUser, db))) {
		throw new HttpError(403, 'Acesso restrito ao administrador.');
	}

	return firebaseUser;
}

async function userHasPermission(user: Awaited<ReturnType<typeof requireFirebaseUser>>, db: ReturnType<typeof getAdminServices>['db'], permission: StaffPermission): Promise<boolean> {
  return await userIsAdmin(user, db) || (await userStaffPermissions(user)).includes(permission);
}

async function requirePermissionUser(req: express.Request, permission: StaffPermission) {
  const user = await requireFirebaseUser(req);
  if (!await userHasPermission(user, getAdminServices().db, permission)) throw new HttpError(403, 'Sua função não permite esta ação.');
  return user;
}

// Serialize UI access changes and recheck the actor after acquiring the lock.
// This prevents two administrators simultaneously demoting each other.
async function staffMutation<T>(req: express.Request, action: () => Promise<T>): Promise<T> {
  return withStaffManagementLock(async () => { await requireAdminUser(req); return action(); });
}

async function withStaffManagementLock<T>(action: () => Promise<T>): Promise<T> {
  const { db } = getAdminServices(), nonce = randomUUID();
  const ref = db.collection('_staffLocks').doc('management');
  await db.runTransaction(async transaction => {
    const current = (await transaction.get(ref)).data();
    if (current?.expiresAt > Date.now()) throw new HttpError(409, 'Outra alteração de acesso está em andamento. Tente novamente.');
    transaction.set(ref, { nonce, expiresAt: Date.now() + 120_000 });
  });
  try { return await action(); }
  finally {
    await db.runTransaction(async transaction => {
      if ((await transaction.get(ref)).data()?.nonce === nonce) transaction.delete(ref);
    }).catch(() => undefined);
  }
}

function sendStaffError(res: express.Response, error: unknown) {
  sendError(res, error instanceof StaffAccessError ? new HttpError(error.status, error.message) : error);
}

async function getShippingQuote(
	deliveryMethod: unknown,
	cepValue: unknown,
	itemsValue: unknown,
	requestId?: string,
	catalog?: ReadonlyMap<string, PlainRecord>,
): Promise<ShippingQuote> {
	if (deliveryMethod === 'retirada') {
		return {
			cep: '',
			originCep: '',
			amountCents: 0,
			address: '',
			state: '',
			street: '',
			neighborhood: '',
			city: '',
			options: [], parcels: [], quotedAt: '', expiresAt: '',
		};
	}

	if (deliveryMethod !== 'entrega') {
		throw new HttpError(422, 'Escolha uma forma de entrega válida.');
	}

	const cep = typeof cepValue === 'string' ? cepValue.replace(/\D/g, '') : '';
	if (cep.length !== 8) throw new HttpError(422, 'Informe um CEP válido.');
	const { db } = getAdminServices();
  const loaded = new Map<string, PlainRecord | undefined>();
  const loadProduct = async (id: string) => { if (loaded.has(id)) return loaded.get(id); const value = catalog?.get(id) || (await db.collection('anuncios').doc(id).get()).data(); loaded.set(id, value); return value; };
  let shippingItems: unknown;
  try { shippingItems = await expandBundleShipping(itemsValue, loadProduct); } catch (error) { throw new HttpError(422, (error as Error).message); }
  const parcels = await shippingParcelsForCart(shippingItems, loadProduct);
	const config = melhorEnvioConfig();

	try {
		const postalAddress = await lookupPostalAddress(cep);
		if (!postalAddress) throw new HttpError(422, 'CEP não encontrado.');
		const { state, city, street, neighborhood, cityCode } = postalAddress;
		const address = [street, neighborhood].filter(Boolean).join(', ')
			? `${[street, neighborhood].filter(Boolean).join(', ')} - ${city}/${state}`
			: `${city}/${state}`;

		const options = (await quoteMelhorEnvio(config, cep, parcels))
      .filter(option => canIssueMelhorEnvioLabel(option, parcels.length));
    if (!options.length) throw new ShippingError(422, 'SHIPPING_NO_ISSUABLE_SERVICE',
      'Nenhum serviço disponível permite emitir a etiqueta para estes volumes. Escolha retirada ou fale com a loja.');
		const quotedAt = new Date().toISOString();
		return { cep, originCep: config.originCep, environment: config.environment,
			amountCents: options[0].amount_cents, address, state, street, neighborhood, city, cityCode,
			options, parcels, quotedAt, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() };
	} catch (error) {
		if (error instanceof HttpError || error instanceof ShippingError) throw error;
		logEvent('error', 'viacep_request_failed', {
			request_id: requestId,
			provider: 'viacep',
			error,
		});
		throw new HttpError(502, 'Não foi possível validar o CEP agora. Tente novamente.');
	}
}

async function normalizeCart(
	itemsValue: unknown,
	services: ReturnType<typeof getAdminServices>,
	userId: string,
  componentMode = false,
  pricingOnly = false,
): Promise<{
	items: NormalizedCartItem[];
	subtotalCents: number;
	shippingProducts: Map<string, PlainRecord>;
}> {
	const { db, bucket } = services;
	const pricingNow = Date.now();
	if (!Array.isArray(itemsValue) || itemsValue.length === 0 || itemsValue.length > 50) {
		throw new HttpError(422, 'O carrinho está vazio ou possui itens demais.');
	}

	if (!componentMode && itemsValue.reduce((count, item) => count + (Array.isArray(item?.bundleItems) ? item.bundleItems.length : 1), 0) > 50) throw new HttpError(422, 'O carrinho excede o limite de 50 componentes.');
	const itemInputs = itemsValue.filter(isPlainRecord);
	if (itemInputs.length !== itemsValue.length) {
		throw new HttpError(422, 'Há um item inválido no carrinho.');
	}

	const [configSnapshot, promotionsSnapshot, snapshots] = await Promise.all([
		pricingOnly ? null : db.collection('config').doc('main').get(),
		db.collection('promocoes').get(),
		Promise.all(itemInputs.map(async (item) => {
			const productId = textValue(item.productId, 100);
			if (!productId || !/^[A-Za-z0-9_-]+$/.test(productId)) {
				throw new HttpError(422, 'Produto inválido no carrinho.');
			}
			return { item, productId, snapshot: await db.collection('anuncios').doc(productId).get() };
		})),
	]);
	const configuredFonts = activePersonalizationFonts(configSnapshot?.data()?.fontes_personalizacao);
	const promotions = promotionsSnapshot.docs.map(snapshot => ({
		id: snapshot.id,
		...snapshot.data(),
	} as Promocao));

	const normalizedItems: NormalizedCartItem[] = [];
	const shippingProducts = new Map<string, PlainRecord>();
	let subtotalCents = 0;

	for (let index = 0; index < snapshots.length; index += 1) {
		const { item, productId, snapshot } = snapshots[index];
		if (!snapshot.exists) throw new HttpError(422, 'Um dos produtos não está mais disponível.');

		const product = snapshot.data() as PlainRecord;
		shippingProducts.set(productId, product);
    if (product.pacote || item.bundleItems) {
      if (componentMode || !product.pacote) throw new HttpError(422, 'Composição de pacote inválida.');
      const definition = parseBundle(product.pacote);
      if (!definition || !definition.revision || item.bundleRevision !== definition.revision)
        throw new HttpError(409, 'O pacote mudou. Configure-o novamente.', 'BUNDLE_CHANGED');
      let inputs: import('../types.js').CartItem[];
      try {
        inputs = validateBundleItems(
          { ...product, id: productId } as unknown as Anuncio,
          item.bundleItems,
          item.quantidade as number,
        );
      } catch (error) {
        throw new HttpError(422, (error as Error).message);
      }
      const children = await normalizeCart(inputs, services, userId, true, pricingOnly);
      // Scope component identifiers to this cart row so separate packages never collide when copying artwork.
      children.items.forEach((child) => {
        child.cartItem.id = createHash('sha256')
          .update(`${index}:${productId}:${child.cartItem.id}`)
          .digest('hex')
          .slice(0, 32);
      });
      let unitAmount: number;
      try {
        unitAmount = discountBundle(children.subtotalCents, definition);
      } catch (error) {
        throw new HttpError(422, (error as Error).message);
      }
      if (item.expectedUnitAmountCents !== undefined && item.expectedUnitAmountCents !== unitAmount)
        throw new HttpError(409, 'O preço do pacote mudou. Revise o carrinho.', 'PRICE_CHANGED');
      const quantity = item.quantidade as number,
        amount = unitAmount * quantity;
      subtotalCents += amount;
      if (subtotalCents > 8999999100) throw new HttpError(422, 'O valor do pedido excede o limite permitido.');
      const name = textValue(product.nome, 100),
        id = createHash('sha256')
          .update(`${productId}:${definition.revision}:${children.items.map((child) => child.cartItem.id).join(':')}`)
          .digest('hex')
          .slice(0, 32);
      for (const [id, value] of children.shippingProducts) shippingProducts.set(id, value);
      normalizedItems.push({
        components: children.items,
        cartItem: {
          id,
          productId,
          nome: name,
          sku: productSku({ ...product, nome: String(product.nome || name) } as Anuncio, {}),
          imagem: httpUrl(product.imagem) || '',
          preco: (unitAmount / 100).toFixed(2),
          selecoes: {},
          quantidade: quantity,
          bundleItems: children.items.map((child) => child.cartItem),
          bundleRevision: definition.revision,
          bundleQuantityAllowed: definition.allowQuantity,
        },
        checkoutItem: {
          reference_id: productId.slice(0, 64),
          name,
          description: textValue(product.desc, 255) || name,
          quantity,
          unit_amount: unitAmount,
        },
        amountCents: amount,
      });
      continue;
    }

		const productName = textValue(product.nome, 100);
		if (!productName) throw new HttpError(422, 'Um dos produtos está configurado incorretamente.');

		const attributes = Array.isArray(product.atributos) ? product.atributos : [];
		const attributeNames: string[] = [];
		const normalizedAttributes = attributes.map((attribute) => {
			if (!isPlainRecord(attribute)) throw new HttpError(422, 'Um dos produtos está configurado incorretamente.');
			const name = textValue(attribute.nome, 100);
			const options = Array.isArray(attribute.opcoes)
				? attribute.opcoes
					.filter((option): option is string => typeof option === 'string')
					.map(option => option.trim())
				: [];
			if (
				!name || options.length === 0 || options.some(option => !option) ||
				new Set(options).size !== options.length || attributeNames.includes(name)
			) {
				throw new HttpError(422, 'Um dos produtos está configurado incorretamente.');
			}
			attributeNames.push(name);
			return { name, options };
		});

    const rawSelections = item.selecoes === undefined ? {} : item.selecoes;
    if (!isPlainRecord(rawSelections) || Object.keys(rawSelections).some(key => !attributeNames.includes(key))) {
      throw new HttpError(422, `As opções de ${productName} estão inválidas.`);
    }

    const selections = Object.fromEntries(normalizedAttributes.flatMap(({ name, options }) => {
      if (!Object.hasOwn(rawSelections, name)) return [];
      const rawSelection = rawSelections[name];
      const selection = typeof rawSelection === 'string' ? rawSelection.trim() : '';
      if (!options.includes(selection)) throw new HttpError(422, `As opções de ${productName} estão inválidas.`);
      return [[name, selection]];
    }));

		const quantity = Number(item.quantidade);
		if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
			throw new HttpError(422, 'A quantidade de um item é inválida.');
		}

    const originalUnitAmount = productPrice(product as unknown as Anuncio, selections);
    if (originalUnitAmount === null) {
      throw new HttpError(422, `A seleção de ${productName} está sem preço válido.`);
    }

		const productCategory = textValue(product.categoria, 100);
		const appliedPromotion = componentMode ? null : promotionalPrice(
			originalUnitAmount,
			{ id: productId, categoria: productCategory } as Pick<Anuncio, 'id' | 'categoria'>,
			promotions,
			pricingNow,
		);
		const unitAmount = appliedPromotion?.finalCents ?? originalUnitAmount;
        if (item.expectedUnitAmountCents !== undefined) {
          if (!Number.isSafeInteger(item.expectedUnitAmountCents) || (item.expectedUnitAmountCents as number) <= 0) throw new HttpError(422, 'Preço esperado inválido.');
          if (item.expectedUnitAmountCents !== unitAmount) throw new HttpError(409, 'O preço ou a promoção mudou. Revise o carrinho antes de continuar.', 'PRICE_CHANGED');
        }


		const lineAmount = unitAmount * quantity;
		subtotalCents += lineAmount;
		if (subtotalCents > 8999999100) {
			throw new HttpError(422, 'O valor do pedido excede o limite permitido.');
		}

    const checkoutItem = {
      reference_id: productId.slice(0, 64),
      name: productName,
      description: textValue(product.desc, 255) || productName,
      quantity,
      unit_amount: unitAmount,
    };
    const publicProduct = { ...product, atributos: attributes } as unknown as Anuncio;
    const selectedImage = variantImage(publicProduct, selections);
    const pricedItem = {
      productId, nome: productName, sku: productSku(publicProduct, selections),
      imagem: typeof selectedImage === 'string' && selectedImage.startsWith('/') && !selectedImage.startsWith('//') ? selectedImage : httpUrl(selectedImage) || '',
      preco: (unitAmount / 100).toFixed(2), selecoes: selections, quantidade: quantity,
    };
    if (pricingOnly) {
      normalizedItems.push({
        cartItem: { ...pricedItem, id: createCartItemId(productId, selections, '', '') },
        checkoutItem, amountCents: lineAmount,
      });
      continue;
    }
    const production = resolveProductProduction(product as unknown as Anuncio, selections);
    const { moldePdf: binding, imagemBase: baseImage } = production;
    const printProfile = binding || product.printProfile === undefined ? undefined : parsePrintProfile(product.printProfile);
    const usesImageBase = !binding && Boolean(baseImage);
    if ((!binding && item.moldeRevisao !== undefined) ||
        ((item.imagemBaseReferencia !== undefined || (usesImageBase && production.fromOption)) &&
          (!usesImageBase || item.imagemBaseReferencia !== baseImage)))
      throw new HttpError(409, 'A arte-base mudou. Personalize o produto novamente.', 'DESIGN_CHANGED');
		if (printProfile === null) throw new HttpError(422, `O formato de impressão de ${productName} está inválido. Entre em contato com a loja.`);
		const submittedPrint = item.printProfile === undefined ? undefined : parsePrintProfile(item.printProfile);
		if (submittedPrint === null || printProfileKey(submittedPrint) !== printProfileKey(printProfile)) {
			throw new HttpError(422, `O formato de impressão de ${productName} mudou. Remova o item do carrinho e gere a arte novamente.`);
		}
		const productType = isProductCustomizationType(product.tipoInput) ? product.tipoInput : 'nenhum';
		const effectiveCustomization = productCustomization(product as unknown as Anuncio,selections);
    const requiresArtwork = effectiveCustomization.image;
    const requiresText = effectiveCustomization.text;
    let recipe: ReturnType<typeof productPdfOrder>|undefined;
    let customerImageVersion: ArtworkObjectVersion|undefined;
    if(binding) {
      if(item.moldeRevisao!==binding.revision) throw new HttpError(409,'O molde mudou. Personalize o produto novamente.','DESIGN_CHANGED');
      try {recipe=productPdfOrder(binding,item.textoMolde,requiresText);
        if(item.arquivoPath || item.templateId) throw new Error('Gere a personalização com o molde vinculado.');
        customerImageVersion=requiresArtwork ? await productCustomerImage(bucket,userId,item.imagemClientePath) : undefined;
        if(requiresArtwork && !customerImageVersion && baseImage) customerImageVersion=await defaultProductArtwork(bucket,productId,{imagemBase:baseImage});
      }catch(e){throw new HttpError(422,(e as Error).message);}
    }
		let templateVersion: ArtworkObjectVersion | undefined;
		try {
      if (usesImageBase && item.templateId) throw new Error('Gere a personalização com a imagem-base selecionada.');
      templateVersion = binding || (usesImageBase && (!requiresArtwork || !item.arquivoPath))
        ? await defaultProductArtwork(bucket, productId, production)
        : await templateArtwork(bucket, productId, product, item.templateId);
    } catch (error) { throw new HttpError(422, error instanceof Error ? error.message : 'Modelo PDF inválido.'); }
		if (templateVersion && item.arquivoPath) throw new HttpError(422, 'Escolha um modelo da loja ou a sua própria arte.');
		const artworkPath = templateVersion?.path || (requiresArtwork ? textValue(item.arquivoPath, 300) : '');
		const modelPath = (binding || baseImage || requiresText || requiresArtwork) ? textValue(item.modeloPath, 300) : '';
    if((binding || baseImage) && !modelPath) throw new HttpError(422,'Confira e confirme a personalização antes de continuar.');
		const backModelPath = textValue(item.contracapaPath, 300);
		const backMode = item.contracapaModo;
		let backOriginalVersion: ArtworkObjectVersion | undefined;
		try { backOriginalVersion = await pendingBackPdf(bucket, userId, item.contracapaOriginalPath); } catch (error) { throw new HttpError(422, error instanceof Error ? error.message : 'Contracapa inválida.'); }
		if (backOriginalVersion && (backMode !== 'custom' || !backModelPath)) throw new HttpError(422, 'Gere o modelo da contracapa personalizada.');
		if ((backModelPath || backMode !== undefined) &&
			(!modelPath || !backModelPath || !['automatic', 'custom'].includes(String(backMode)))) {
			throw new HttpError(422, `A contracapa de ${productName} é inválida. Gere as duas faces novamente.`);
		}
		if (printProfile && requiresArtwork && !modelPath) throw new HttpError(422, `Gere o modelo de ${productName} no formato de impressão cadastrado.`);
		if (modelPath && item.aprovarArte !== true) throw new HttpError(422, `Confira e aprove a arte de ${productName} antes de concluir o pedido.`);
		let artworkName = templateVersion?.originalName || '';
		let modelName = '';
		let backModelName = '';
		let artworkVersion: ArtworkObjectVersion | undefined = templateVersion;
		let modelVersion: ArtworkObjectVersion | undefined;
		let backModelVersion: ArtworkObjectVersion | undefined;

		if (requiresArtwork && !templateVersion) {
			if (item.artePendente === true) {
				throw new HttpError(422, `O envio posterior de arte não está disponível para ${productName}.`);
			}
			if (!artworkPath) {
				throw new HttpError(422, `Envie a arte de ${productName} antes de adicionar o produto ao pedido.`);
			}
			if (!isPendingArtworkPath(artworkPath, userId)) {
				throw new HttpError(422, `O arquivo enviado para ${productName} é inválido.`);
			}
			try {
				const artworkFile = bucket.file(artworkPath);
				const [metadata] = await artworkFile.getMetadata();
				const size = Number(metadata.size);
				const ownerId = metadata.metadata?.ownerId;
				const generation = parseArtworkObjectGeneration(metadata.generation);
				if (
					!isAllowedArtwork(metadata.contentType, size) || ownerId !== userId || generation === null ||
					(requiresText && metadata.contentType !== 'application/pdf' && !isComposablePersonalizationImage(metadata.contentType, size))
				) {
					throw new HttpError(422, `O arquivo enviado para ${productName} não é permitido.`);
				}
				const prefix = await readArtworkPrefix(bucket, artworkPath, generation);
				if (!matchesArtworkSignature(String(metadata.contentType), prefix)) {
					throw new HttpError(422, `O conteúdo do arquivo enviado para ${productName} não corresponde ao formato informado.`);
				}
				artworkName = sanitizeArtworkName(
					textValue(item.arquivoNome, 120) || textValue(metadata.metadata?.originalName, 120) || 'arte',
				);
				artworkVersion = {
					path: artworkPath, generation, contentType: String(metadata.contentType),
					kind: 'source-artwork', originalName: artworkName,
				};
			} catch (error) {
				if (error instanceof HttpError) throw error;
				throw new HttpError(422, `Não foi possível validar a arte de ${productName}. Envie o arquivo novamente.`);
			}
		}

		let textCustomization: TextCustomization | null = null;
		if (requiresText && !binding) {
			if (configuredFonts.length === 0) {
				throw new HttpError(422, `As fontes de personalização de ${productName} ainda não foram configuradas.`);
			}
			const hasStructuredCustomization = item.personalizacaoTexto !== undefined;
			textCustomization = normalizeTextCustomization(item.personalizacaoTexto, configuredFonts);
			if (hasStructuredCustomization && !textCustomization) {
				throw new HttpError(422, `A personalização de texto de ${productName} é inválida.`);
			}
			textCustomization ||= legacyTextCustomization(item.textoPersonalizado, configuredFonts);
			if (!textCustomization) {
				throw new HttpError(422, `Informe o texto, a fonte e a posição da personalização de ${productName}.`);
			}

			if (!modelPath) throw new HttpError(422, `Gere o modelo composto de ${productName} antes de concluir o pedido.`);
		}
    let initial: Awaited<ReturnType<typeof resolveOrderInitial>>;
    try { initial = await resolveOrderInitial(bucket, productId, { ...product, moldePdf: binding }, item.templateId, recipe?.job.lines[0].text || textCustomization?.texto || '', item.inicialReferencia); }
    catch (error) { throw new HttpError(422, error instanceof Error ? error.message : 'Inicial inválida. Gere o modelo novamente.'); }
    if (initial && !modelPath) throw new HttpError(422, 'Gere o modelo com a inicial antes de concluir o pedido.');
		const validateModel = async (path: string, name: unknown): Promise<ArtworkObjectVersion> => {
			if (!isPendingPersonalizationModelPath(path, userId) || path === artworkPath) {
				throw new HttpError(422, `O modelo composto de ${productName} é inválido.`);
			}
			try {
				const [metadata] = await bucket.file(path).getMetadata();
				const generation = parseArtworkObjectGeneration(metadata.generation);
				if (!isComposablePersonalizationImage(metadata.contentType, Number(metadata.size)) ||
					metadata.metadata?.ownerId !== userId || metadata.metadata?.kind !== 'personalization-model' || generation === null) {
					throw new HttpError(422, `O modelo composto de ${productName} não é permitido.`);
				}
				const prefix = await readArtworkPrefix(bucket, path, generation);
				if (!matchesArtworkSignature(String(metadata.contentType), prefix)) {
					throw new HttpError(422, `O conteúdo do modelo composto de ${productName} é inválido.`);
				}
				return { path, generation, contentType: String(metadata.contentType), kind: 'personalization-model',
					originalName: sanitizeArtworkName(textValue(name, 120) || textValue(metadata.metadata?.originalName, 120) || 'modelo.png') };
			} catch (error) {
				if (error instanceof HttpError) throw error;
				throw new HttpError(422, `Não foi possível validar o modelo composto de ${productName}. Gere-o novamente.`);
			}
		};
		if (modelPath) { modelVersion = await validateModel(modelPath, item.modeloNome); modelName = modelVersion.originalName; }
		if (backModelPath) {
			if (backModelPath === modelPath) throw new HttpError(422, 'Capa e contracapa devem ser arquivos distintos.');
			backModelVersion = await validateModel(backModelPath, item.contracapaNome);
			backModelName = backModelVersion.originalName;
		}
		const additionalModelVersions:ArtworkObjectVersion[]=[];
    if(binding){
      const extras=item.paginasModelo ?? [];
      if(backOriginalVersion || backModelPath && backMode!=='automatic' || binding.pdf.pages.length===1 && backModelPath)throw new HttpError(422,'A contracapa segue a base PDF vinculada.');
      if(!Array.isArray(extras) || extras.length!==Math.max(0,binding.pdf.pages.length-2) || new Set([modelPath,backModelPath,...extras].filter(Boolean)).size!==[modelPath,backModelPath,...extras].filter(Boolean).length || binding.pdf.pages.length>1 && !backModelPath) throw new HttpError(422,'Confira todas as páginas do molde novamente.');
      for(const [index,path] of extras.entries())additionalModelVersions.push(await validateModel(String(path),`pagina-${index+3}.png`));
    }
    const approval: ArtworkApproval | undefined = modelVersion ? {
			version: 1, acceptedAt: new Date().toISOString(), userId,
			modelGeneration: modelVersion.generation,
			...(backModelVersion ? { backGeneration: backModelVersion.generation } : {}),
			designFingerprint: createHash('sha256').update(JSON.stringify({
				productId, selections, printProfile: printProfile || null, text: textCustomization,
        additionalModels:additionalModelVersions.map(v=>[v.path,v.generation]),
        recipe:recipe || null, customerImage:customerImageVersion ? [customerImageVersion.path,customerImageVersion.generation] : null,
        initial: initial ? [initial.letter, initial.version.path, initial.version.generation, initial.sizePercent] : null,
				artwork: artworkVersion ? [artworkVersion.path, artworkVersion.generation] : null,
				model: [modelVersion.path, modelVersion.generation],
				backOriginal: backOriginalVersion ? [backOriginalVersion.path, backOriginalVersion.generation] : null,
				back: backModelVersion ? [backModelVersion.path, backModelVersion.generation] : null,
			})).digest('hex'),
		} : undefined;
		const customText = recipe?.job.lines[0].text || textCustomization?.texto;
		const customizationFingerprint = recipe ? JSON.stringify(recipe.job) : textCustomization ? textCustomizationFingerprint(textCustomization) : '';
		const cartId = createCartItemId(productId, selections, customizationFingerprint, [artworkPath, modelPath, backModelPath, backOriginalVersion?.path].filter(Boolean).join('|'));

		normalizedItems.push({
			...(artworkVersion ? { artworkVersion } : {}),
      ...(customerImageVersion ? {customerImageVersion} : {}),
      ...(additionalModelVersions.length?{additionalModelVersions}:{}),
      ...(initial ? { initialVersion: initial.version } : {}),
			...(modelVersion ? { modelVersion } : {}),
			...(backModelVersion ? { backModelVersion } : {}),
			...(backOriginalVersion ? { backOriginalVersion } : {}),
			cartItem: {
				...pricedItem,
				id: cartId,
				...(templateVersion && item.templateId ? { templateId: String(item.templateId) } : {}),
        ...(recipe ? {moldePedido:recipe,moldeRevisao:binding!.revision,textoMolde:recipe.job.lines[0].text,textoPersonalizado:recipe.job.lines[0].text} : {}),
        ...(customerImageVersion ? {imagemClientePath:customerImageVersion.path} : {}),
        ...(additionalModelVersions.length?{paginasModelo:additionalModelVersions.map(v=>v.path)}:{}),
        ...(initial ? { inicialPath: initial.version.path, inicialLetra: initial.letter, inicialTamanho: initial.sizePercent } : {}),
				...(appliedPromotion ? {
					precoOriginal: (originalUnitAmount / 100).toFixed(2),
					promocaoId: appliedPromotion.promotion.id,
					descontoPercentual: appliedPromotion.percentage,
				} : {}),
				...(printProfile ? { printProfile } : {}),
        ...(usesImageBase ? {baseImagemPedido:true} : {}),
				...(approval ? { aprovacaoArte: approval } : {}),
				...(artworkPath ? { arquivoPath: artworkPath, arquivoNome: artworkName } : {}),
				...(backOriginalVersion ? { contracapaOriginalPath: backOriginalVersion.path, contracapaOriginalNome: backOriginalVersion.originalName } : {}),
				...(modelPath ? { modeloPath: modelPath, modeloNome: modelName } : {}),
				...(backModelPath ? { contracapaPath: backModelPath, contracapaNome: backModelName, contracapaModo: backMode as 'automatic' | 'custom' } : {}),
				...(textCustomization ? {
					textoPersonalizado: customText,
					personalizacaoTexto: textCustomization,
				} : {}),
			},
			checkoutItem,
			amountCents: lineAmount,
		});
	}

	return { items: normalizedItems, subtotalCents, shippingProducts };
}

function providerErrorDetails(error: unknown): unknown {
	if (!axios.isAxiosError(error)) return error instanceof Error ? error.message : String(error);
	return {
		status: error.response?.status,
		data: error.response?.data,
	};
}

function normalizedCheckoutRequestId(value: unknown): string {
	const requestId = normalizeCheckoutRequestId(value);
	if (!requestId) {
		throw new HttpError(422, 'Identificador da tentativa de checkout inválido. Atualize a página e tente novamente.');
	}
	return requestId;
}

function checkoutRequestReference(
	db: ReturnType<typeof getAdminServices>['db'],
	userId: string,
	requestId: string,
) {
	const id = checkoutRequestDocumentId(userId, requestId);
	return db.collection('_checkoutRequests').doc(id);
}

function existingCheckoutResult(
	data: PlainRecord | undefined,
	environment: 'sandbox' | 'production',
): { order_id: string; checkout_id: string; init_point: string } | null {
	if (data?.status !== 'completed') return null;
	const orderId = textValue(data.orderId, 64);
	const checkoutId = textValue(data.checkoutId, 100);
	const payLink = trustedPagBankPayLink(data.payLink, environment);
	if (!orderId || !checkoutId || !payLink) return null;
	return { order_id: orderId, checkout_id: checkoutId, init_point: payLink };
}

async function copyArtworksToOrder(
	items: NormalizedCartItem[],
	services: ReturnType<typeof getAdminServices>,
	userId: string,
	orderId: string,
): Promise<{ pendingPaths: ArtworkObjectVersion[]; orderPaths: string[] }> {
	const pendingPaths: ArtworkObjectVersion[] = [];
	const orderPaths: string[] = [];

	try {
		for (const item of items.flatMap(item => item.components || [item])) {
			const assets = [
				{ field: 'arquivoPath' as const, path: item.cartItem.arquivoPath, version: item.artworkVersion, model: false },
        { field: 'imagemClientePath' as const, path: item.cartItem.imagemClientePath, version: item.customerImageVersion, model: false },
				{ field: 'modeloPath' as const, path: item.cartItem.modeloPath, version: item.modelVersion, model: true },
				{ field: 'contracapaPath' as const, path: item.cartItem.contracapaPath, version: item.backModelVersion, model: true },
        { field: 'inicialPath' as const, path: item.cartItem.inicialPath, version: item.initialVersion, model: false },
				{ field: 'contracapaOriginalPath' as const, path: item.cartItem.contracapaOriginalPath, version: item.backOriginalVersion, model: false },
        ...(item.additionalModelVersions||[]).map((v,index)=>({field:'modeloPath' as const,path:v.path,version:v,model:true,index})),
			];

			for (const asset of assets) {
				const sourcePath = asset.path;
				if (!sourcePath) continue;
				if (!asset.version || asset.version.path !== sourcePath) {
					throw new HttpError(422, 'A versão validada do arquivo não está mais disponível.');
				}
				const isValidSource = asset.model
					? isPendingPersonalizationModelPath(sourcePath, userId)
					: isPendingArtworkPath(sourcePath, userId) || ((asset.version === item.artworkVersion || asset.version === item.customerImageVersion) && (isTemplatePath(sourcePath, item.cartItem.productId) || String(sourcePath).startsWith(`catalog/products/${item.cartItem.productId}/`) && retainedAssetPath(sourcePath,services.bucket.name)===sourcePath)) || (asset.version === item.initialVersion && isAlphabetImagePath(sourcePath, item.cartItem.productId));
				if (!isValidSource) {
					throw new HttpError(422, `${asset.model ? 'O modelo composto' : 'A arte'} de ${item.cartItem.nome} não está mais disponível.`);
				}

				const fileName = asset.field === 'inicialPath' ? `${randomUUID().replaceAll('-', '')}.png` : sourcePath.split('/').at(-1) || '';
				const destinationPath = `artworks/${userId}/orders/${orderId}/${item.cartItem.id}/${fileName}`;
				const isValidDestination = asset.model
					? isOrderPersonalizationModelPath(destinationPath, userId, orderId)
					: isOrderArtworkPath(destinationPath, userId, orderId);
        if (orderPaths.includes(destinationPath)) throw new HttpError(422, 'Os arquivos do item possuem nomes conflitantes. Gere o modelo novamente.');
				if (!isValidDestination) {
					throw new HttpError(500, `Não foi possível preparar o destino ${asset.model ? 'do modelo' : 'da arte'}.`);
				}

				try {
					await copyArtworkVersion(services.bucket, asset.version, destinationPath, userId);
				} catch (error) {
					const code = (error as { code?: unknown })?.code;
					if (code === 404 || code === 412) {
						throw new HttpError(422, 'O arquivo validado mudou ou não está mais disponível. Envie-o novamente.');
					}
					throw error;
				}
				if('index' in asset) item.cartItem.paginasModelo![Number(asset.index)]=destinationPath;else item.cartItem[asset.field] = destinationPath;
				if (!sourcePath.startsWith('catalog/')) pendingPaths.push(asset.version);
				orderPaths.push(destinationPath);
			}
		}
	} catch (error) {
		const cleanupResults = await Promise.allSettled(orderPaths.map(path => services.bucket.file(path).delete()));
		if (cleanupResults.some(result => result.status === 'rejected')) {
			logEvent('error', 'checkout_partial_artwork_cleanup_failed', {
				order_id: orderId,
				copied_files: orderPaths.length,
			});
		}
		throw error;
	}

	return { pendingPaths, orderPaths };
}

function currentFulfillmentStatus(order: PlainRecord): FulfillmentStatus {
	return isFulfillmentStatus(order.fulfillmentStatus)
		? order.fulfillmentStatus
		: legacyFulfillmentStatus(order.status, order.paymentStatus as PaymentStatus | undefined);
}

function paymentUpdateFromEvent(
	currentOrder: PlainRecord,
	event: PagBankWebhookEvent,
	eventAt: string,
	transition: NonNullable<ReturnType<typeof paymentEventTransition>>,
): PlainRecord {
	const buyerFeeCents = pagBankBuyerFeeCents(event, currentOrder);
	const update: PlainRecord = {
		paymentStatus: transition.paymentStatus,
		pagbankStatus: event.providerStatus,
		pagbankLastEventAt: eventAt,
		...(event.providerId.startsWith('CHEC_') ? { pagbankCheckoutId: event.providerId } : {}),
		...(event.providerId.startsWith('ORDE_') ? { pagbankOrderId: event.providerId } : {}),
		...(event.chargeId ? { pagbankChargeId: event.chargeId } : {}),
		...(event.paymentMethod ? { pagbankPaymentMethod: event.paymentMethod } : {}),
		...(event.amountCents !== null ? { pagbankChargedAmountCents: event.amountCents } : {}),
		...(buyerFeeCents !== null ? { pagbankBuyerFeeCents: buyerFeeCents } : {}),
		...(transition.refundedCents !== null ? {
			pagbankRefundedAmountCents: transition.refundedCents,
			pagbankRefundUpdatedAt: eventAt,
			pagbankPayUrl: FieldValue.delete(),
			status: 'Pendente',
		} : {}),
	};

	if (transition.paymentStatus === 'pago') {
		const fulfillment = currentFulfillmentStatus(currentOrder);
		update.status = 'Pago';
		if (fulfillment === 'aguardando_pagamento') {
			update.fulfillmentStatus = 'pagamento_confirmado';
		}
	}
	return update;
}

async function reconcileStoredOrderPayment(
	db: ReturnType<typeof getAdminServices>['db'],
	orderId: string,
	initialOrder: PlainRecord,
	pagbank: ReturnType<typeof getPagBankConfig>,
): Promise<StoredPaymentReconciliationResult> {
	const checkoutId = textValue(initialOrder.pagbankCheckoutId, 110);
	if (
		!pagbank.token ||
		!checkoutId
	) {
		return {
			paymentStatus: initialOrder.paymentStatus || 'pendente',
			pagbankStatus: initialOrder.pagbankStatus || null,
			reconciled: false,
			providerEvent: null,
		};
	}

	const lookup = await reconcilePagBankCheckout({
		baseUrl: pagbank.baseUrl,
		token: pagbank.token,
		checkoutId,
		referenceId: orderId,
		...((initialOrder.paymentStatus === 'pago' || Number(initialOrder.pagbankRefundedAmountCents) > 0) &&
			typeof initialOrder.pagbankChargeId === 'string' && initialOrder.pagbankChargeId
			? { preferredChargeId: initialOrder.pagbankChargeId } : {}),
		requireUnambiguousCharge: initialOrder.paymentStatus === 'pago' ||
			Number(initialOrder.pagbankRefundedAmountCents) > 0,
	});
	const event = lookup.event;
	const firstProviderOrderId = lookup.providerOrderIds[0];
	const orderRef = db.collection('orders').doc(orderId);

	if (!event) {
		if (firstProviderOrderId && !initialOrder.pagbankOrderId) {
			await orderRef.set({ pagbankOrderId: firstProviderOrderId }, { merge: true });
		}
		return {
			paymentStatus: initialOrder.paymentStatus || 'pendente',
			pagbankStatus: lookup.checkoutStatus || initialOrder.pagbankStatus || null,
			reconciled: false,
			providerEvent: null,
		};
	}

	const eventAt = new Date().toISOString();
	const eventHash = createHash('sha256').update([
		'provider-reconciliation',
		event.providerId,
		event.chargeId,
		event.providerStatus,
		String(event.refundedCents ?? ''),
		String(event.paidCents ?? ''),
	].join(':'), 'utf8').digest('hex');
	const eventRef = orderRef.collection('pagbankEvents').doc(eventHash);
	let paymentStatus: unknown = initialOrder.paymentStatus || 'pendente';
	let pagbankStatus: unknown = initialOrder.pagbankStatus || null;
	let reconciled = false;

	await db.runTransaction(async transaction => {
		const orderSnapshot = await transaction.get(orderRef);
		const eventSnapshot = await transaction.get(eventRef);
		if (!orderSnapshot.exists) throw new Error('Pedido desapareceu durante a reconciliação.');
		const currentOrder = orderSnapshot.data() as PlainRecord;
		paymentStatus = currentOrder.paymentStatus || 'pendente';
		pagbankStatus = currentOrder.pagbankStatus || null;

		const validationError = validatePagBankWebhookEvent(event, currentOrder);
		if (validationError) throw new Error(`Reconciliação PagBank rejeitada: ${validationError}`);
		if (eventSnapshot.exists) return;

		const transition = paymentEventTransition(currentOrder, event);
		const applied = transition !== null;
		const buyerFeeCents = pagBankBuyerFeeCents(event, currentOrder);
		transaction.create(eventRef, {
			providerId: event.providerId,
			...(event.chargeId ? { chargeId: event.chargeId } : {}),
			providerStatus: event.providerStatus,
			...(event.paymentStatus ? { paymentStatus: event.paymentStatus } : {}),
			...(event.amountCents !== null ? { amountCents: event.amountCents } : {}),
			...(event.refundedCents != null ? { refundedCents: event.refundedCents } : {}),
			...(event.currency ? { currency: event.currency } : {}),
			...(event.paymentMethod ? { paymentMethod: event.paymentMethod } : {}),
			...(buyerFeeCents !== null ? { buyerFeeCents } : {}),
			kind: event.kind,
			source: 'provider_reconciliation',
			applied,
			receivedAt: eventAt,
		});

		if (!transition) return;
		const update = paymentUpdateFromEvent(currentOrder, event, eventAt, transition);
		transaction.set(orderRef, update, { merge: true });
		queueOrderStatusEmail(transaction, db, orderId, currentOrder, update);
		paymentStatus = transition.paymentStatus;
		pagbankStatus = event.providerStatus;
		reconciled = true;
	});

	if (reconciled) await sendLatestOrderEmail(db, getAdminServices().auth, orderId).catch(() => undefined);
  if (initialOrder.cupom && (paymentStatus === 'pago' ||
    (lookup.checkoutStatus === 'EXPIRED' && lookup.providerOrderIds.length === 0))) {
    await settleCoupon(db, orderId, paymentStatus === 'pago' ? 'paid' : 'release');
  }

	return { paymentStatus, pagbankStatus, reconciled, providerEvent: event };
}

async function processPagBankWebhookByProviderLookup(
	req: express.Request,
	res: express.Response,
	rawBody: string,
	authenticityFailure: PagBankAuthenticityFailureReason,
	authenticityHeaderPresent: boolean,
	pagbank: ReturnType<typeof getPagBankConfig>,
	requestReceivedAt: string,
): Promise<void> {
	const parsed = parsePagBankNotificationForProviderLookup(rawBody);
	if (!parsed) {
		throw new HttpError(401, 'Notificação não autenticada.', 'WEBHOOK_NOT_AUTHENTICATED');
	}

	const { db } = getAdminServices();
	enforceRateLimit(`webhook-provider-lookup:${req.ip || 'unknown'}`, 10, 60_000);
	await enforceDistributedRateLimit(
		db,
		`webhook-provider-lookup:${parsed.event.referenceId}`,
		12,
		5 * 60_000,
	);

	const orderRef = db.collection('orders').doc(parsed.event.referenceId);
	const orderSnapshot = await orderRef.get();
	if (!orderSnapshot.exists) throw new HttpError(404, 'Pedido não encontrado.');
	const currentOrder = orderSnapshot.data() as PlainRecord;

	const result = await reconcileStoredOrderPayment(
		db,
		parsed.event.referenceId,
		currentOrder,
		pagbank,
	);
	if (
		!result.providerEvent ||
		!pagBankNotificationMatchesProviderEvent(parsed.event, result.providerEvent)
	) {
		logEvent('warn', 'pagbank_webhook_provider_lookup_mismatch', {
			request_id: responseRequestId(res),
			order_id: parsed.event.referenceId,
			authenticity_failure: authenticityFailure,
			received_provider_id: parsed.event.providerId,
			received_status: parsed.event.providerStatus,
			provider_id: result.providerEvent?.providerId || null,
			provider_status: result.providerEvent?.providerStatus || null,
		});
		throw new HttpError(
			503,
			'A confirmação independente da notificação ainda não está disponível.',
			'WEBHOOK_PROVIDER_VERIFICATION_PENDING',
		);
	}

	const responseBody = {
		received: true,
		verified_by: 'provider_lookup',
		applied: result.reconciled,
	};
	const eventHash = createHash('sha256').update(rawBody, 'utf8').digest('hex');

	try {
		const captured = await savePagBankWebhookEvidence(db, {
			orderId: parsed.event.referenceId,
			eventHash,
			requestUrl: `${getPublicAppUrl(req)}/api/webhook/pagbank`,
			contentType: req.get('content-type') || 'application/json',
			requestBody: parsed.payload,
			requestReceivedAt,
			responseStatus: 200,
			responseBody,
			responseSentAt: new Date().toISOString(),
			verification: 'provider_lookup',
			authenticityHeaderPresent,
		});
		if (captured) {
			logEvent('info', 'pagbank_homologation_webhook_captured', {
				request_id: responseRequestId(res),
				order_id: parsed.event.referenceId,
				provider_id: result.providerEvent.providerId,
				provider_status: result.providerEvent.providerStatus,
				verification: 'provider_lookup',
			});
		}
	} catch (captureError) {
		logEvent('error', 'pagbank_homologation_capture_failed', {
			request_id: responseRequestId(res),
			order_id: parsed.event.referenceId,
			stage: 'webhook_provider_lookup',
			error: captureError,
		});
	}

	logEvent('info', 'pagbank_webhook_verified_by_provider_lookup', {
		request_id: responseRequestId(res),
		order_id: parsed.event.referenceId,
		provider_id: result.providerEvent.providerId,
		provider_status: result.providerEvent.providerStatus,
		authenticity_failure: authenticityFailure,
		applied: result.reconciled,
	});
	res.status(200).json(responseBody);
}

async function userIsAdmin(
	firebaseUser: Awaited<ReturnType<typeof requireFirebaseUser>>,
	db: ReturnType<typeof getAdminServices>['db'],
): Promise<boolean> {
	let authorization;
	try {
		authorization = await db.collection(ADMIN_ACCESS_COLLECTION).doc(firebaseUser.uid).get();
	} catch {
		logEvent('error', 'firebase_admin_authorization_unavailable', {});
		throw new HttpError(503, 'Não foi possível verificar a permissão administrativa. Tente novamente.');
	}
	if (!adminAccessRecordAllows(authorization.data(), firebaseUser)) return false;
	if (firebaseUser.admin === true) {
		try {
			const account = await getAdminServices().auth.getUser(firebaseUser.uid);
			if (account.disabled) return false;
			if (account.customClaims?.admin === true && adminAccessRecordAllows(authorization.data(), account.customClaims)) return true;
			if (authorization.data()?.epoch !== 'legacy') return false;
		} catch (error) {
			const code = (error as { code?: unknown })?.code;
			if (code === 'auth/user-not-found') return false;
			logEvent('error', 'firebase_admin_claim_check_unavailable', {
				reason_code: typeof code === 'string' && /^auth\/[a-z-]{1,80}$/.test(code) ? code : 'unknown',
			});
			throw new HttpError(503, 'Não foi possível verificar a permissão administrativa. Tente novamente.');
		}
	}
	const userSnapshot = await db.collection('users').doc(firebaseUser.uid).get();
	return userSnapshot.exists && userSnapshot.data()?.role === 'admin';
}

function publicErrorCode(status: number): string {
	const codes: Record<number, string> = {
		400: 'BAD_REQUEST',
		401: 'AUTHENTICATION_REQUIRED',
		403: 'ACCESS_DENIED',
		404: 'NOT_FOUND',
		409: 'CONFLICT',
		413: 'PAYLOAD_TOO_LARGE',
		415: 'UNSUPPORTED_MEDIA_TYPE',
		422: 'VALIDATION_ERROR',
		429: 'RATE_LIMITED',
		502: 'UPSTREAM_SERVICE_ERROR',
		503: 'SERVICE_UNAVAILABLE',
	};
	return codes[status] || (status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'REQUEST_FAILED');
}

function sendError(res: express.Response, error: unknown) {
	const requestId = responseRequestId(res);
	res.setHeader('X-Request-Id', requestId);

	if (error instanceof HttpError || error instanceof CorreiosError || error instanceof CouponError || error instanceof ShippingError) {
		const code = error.code || publicErrorCode(error.status);
		const publicMessage = error instanceof HttpError ? error.publicMessage : error.message;
		logEvent(error.status >= 500 ? 'error' : 'warn', 'api_request_rejected', {
			request_id: requestId,
			status_code: error.status,
			error_code: code,
			error_message: publicMessage,
		});
		res.status(error.status).json({ error: publicMessage, code, request_id: requestId });
		return;
	}

	if (axios.isAxiosError(error)) {
		const code = 'PAGBANK_REQUEST_FAILED';
		logEvent('error', 'external_service_request_failed', {
			request_id: requestId,
			provider: 'pagbank',
			error,
			provider_response: providerErrorDetails(error),
		});
		res.status(502).json({
			error: 'Não foi possível criar o checkout PagBank. Tente novamente.',
			code,
			request_id: requestId,
		});
		return;
	}

	const code = 'INTERNAL_SERVER_ERROR';
	logEvent('error', 'unhandled_api_error', { request_id: requestId, error });
	res.status(500).json({
		error: 'Erro interno ao processar a solicitação.',
		code,
		request_id: requestId,
	});
}

const requireArtworkRelay: express.RequestHandler = (_req, res, next) => {
	if (process.env.ARTWORK_UPLOAD_RELAY_MODE !== 'enabled') {
		sendError(res, new HttpError(404, 'Rota da API não encontrada.', 'API_ROUTE_NOT_FOUND'));
		return;
	}
	next();
};

function sendArtworkRelayError(res: express.Response, caught: unknown) {
	if (caught instanceof HttpError) return sendError(res, caught);
	if (caught instanceof ArtworkRelayError) return sendError(res, new HttpError(caught.status, caught.message, caught.code));
	// A URI de uma sessão de upload é uma credencial: nunca registrar erros externos brutos aqui.
	return sendError(res, new HttpError(503, 'Não foi possível processar o envio. Tente novamente.', 'ARTWORK_UPLOAD_UNAVAILABLE'));
}

async function requireCatalogLeaseUser(req: express.Request) {
  const user = await requireAdminUser(req);
  const { db } = getAdminServices();
  const [lease, access] = await Promise.all([
    db.collection(ADMIN_CATALOG_LEASE_COLLECTION).doc(user.uid).get(),
    db.collection('_adminAccess').doc(user.uid).get(),
  ]);
  if (!catalogLeaseAllows(lease.data(), (access.data() || null) as AdminAccessRecord | null, user)) {
    throw new HttpError(403, 'Acesso temporário a arquivos administrativos ausente ou expirado. Confira a autorização ou a configuração do Storage.', 'CATALOG_LEASE_REQUIRED');
  }
  return user;
}

function sendCatalogRelayError(res: express.Response, caught: unknown) {
  if (caught instanceof HttpError) return sendError(res, caught);
  if (caught instanceof CatalogRelayError) return sendError(res, new HttpError(caught.status, caught.message, caught.code));
  // A URI resumível é uma credencial e não deve ser registrada.
  return sendError(res, new HttpError(503, 'Não foi possível processar o arquivo administrativo.', 'CATALOG_UPLOAD_UNAVAILABLE'));
}

app.post('/api/admin/catalog-uploads', async (req, res) => {
  try {
    const user = res.locals.catalogLeaseUser as Awaited<ReturnType<typeof requireCatalogLeaseUser>> | undefined;
    if (!user) throw new HttpError(401, 'Sua sessão expirou.');
    enforceRateLimit(`catalog-upload:${user.uid}`, 20, 60_000);
    res.status(201).json(await startCatalogRelay(getAdminServices(), user.uid, req.body));
  } catch (caught) { sendCatalogRelayError(res, caught); }
});

app.post('/api/admin/catalog-uploads/:uploadId/chunk', async (req, res) => {
  try {
    const user = res.locals.catalogLeaseUser as Awaited<ReturnType<typeof requireCatalogLeaseUser>> | undefined;
    if (!user) throw new HttpError(401, 'Sua sessão expirou.');
    enforceRateLimit(`catalog-chunk:${user.uid}`, 180, 60_000);
    res.json(await sendCatalogRelayChunk(getAdminServices(), user.uid, req.params.uploadId, req.body.offset, req.body.data));
  } catch (caught) { sendCatalogRelayError(res, caught); }
});

app.post('/api/admin/catalog-assets/retire', requireAppCheck, async (req, res) => {
  try {
    const user = await requireFirebaseUser(req), services = getAdminServices(), path = req.body?.path;
    if (!isRetainedAssetPath(path) || !path.startsWith('catalog/')) throw new HttpError(422, 'Caminho de arquivo inválido.');
    const scope = path.split('/')[1];
    const required: Record<string, string[]> = { products: ['products.manage', 'products.images'], templates: ['products.manage', 'products.images'], categories: ['categories.manage'], promotions: ['promotions.manage'], site: ['branding.manage'], fonts: ['fonts.manage'] };
    const admin = await userIsAdmin(user, services.db);
    const permissions = admin ? [] : await userStaffPermissions(user);
    if (!admin && !required[scope]?.some(permission => permissions.includes(permission as any))) throw new HttpError(403, 'Sua função não permite alterar este arquivo.');
    enforceRateLimit(`catalog-retire:${user.uid}`, 600, 60000);
    await scheduleCatalogAssetRemoval(services.db, path);
    res.json({ scheduled: true, retentionDays: 7 });
  } catch (error) { sendError(res, error); }
});

app.post('/api/admin/catalog-assets/delete', requireAppCheck, async (req, res) => {
  try {
    const user = await requireCatalogLeaseUser(req);
    enforceRateLimit(`catalog-delete:${user.uid}`, 40, 60_000);
    const path = req.body?.path;
    if (typeof path !== 'string' || !(isCatalogImagePath(path) || isAdminImagePath(path) || isAdminFontPath(path))) {
      throw new HttpError(422, 'Caminho de arquivo administrativo inválido.');
    }
    await scheduleCatalogAssetRemoval(getAdminServices().db, path);
    res.json({ scheduled: true, retentionDays: 7 });
  } catch (caught) { sendCatalogRelayError(res, caught); }
});

app.post('/api/artwork-uploads', requireArtworkRelay, async (req, res) => {
	try {
		const user = res.locals.artworkRelayUser as Awaited<ReturnType<typeof requireFirebaseUser>>;
		if (!user) throw new HttpError(401, 'Sua sessão expirou. Faça login novamente.');
		const services = getAdminServices();
		enforceRateLimit(`artwork-relay-start:${user.uid}`, 30, 60_000);
		await enforceDistributedRateLimit(services.db, `artwork-relay-start:${user.uid}`, 30, 60_000);
		if (!isPlainRecord(req.body)) throw new HttpError(422, 'Arquivo inválido para envio.');
		res.status(201).json(await startArtworkRelay(services, user.uid, req.body));
	} catch (caught) { sendArtworkRelayError(res, caught); }
});

app.post('/api/artwork-uploads/:uploadId/chunk', requireArtworkRelay, async (req, res) => {
	try {
		const user = res.locals.artworkRelayUser as Awaited<ReturnType<typeof requireFirebaseUser>>;
		if (!user) throw new HttpError(401, 'Sua sessão expirou. Faça login novamente.');
		const services = getAdminServices();
		enforceRateLimit(`artwork-relay-chunk:${user.uid}`, 180, 60_000);
		await enforceDistributedRateLimit(services.db, `artwork-relay-chunk:${user.uid}`, 180, 60_000);
		if (!isPlainRecord(req.body)) throw new HttpError(422, 'Parte do arquivo inválida.');
		res.json(await sendArtworkRelayChunk(services, user.uid, req.params.uploadId, req.body.offset, req.body.data));
	} catch (caught) { sendArtworkRelayError(res, caught); }
});

const healthHandler = (_req: express.Request, res: express.Response) => {
	if (process.env.NODE_ENV === 'production') {
		res.json({ status: 'ok', time: new Date().toISOString() });
		return;
	}
	const pagbank = getPagBankConfig();
	res.json({
		status: 'ok',
		time: new Date().toISOString(),
		pagbank_configured: Boolean(pagbank.token),
		pagbank_env: pagbank.environment,
		firebase_admin_configured: isFirebaseAdminConfigured(),
	});
};

app.get('/api/health', healthHandler);
app.get('/health', healthHandler);

app.post('/api/shipping-quote', requireAppCheck, async (req, res) => {
	try {
		enforceRateLimit(`shipping:${req.ip || 'unknown'}`, 20, 60_000);
		const { db } = getAdminServices();
		await enforceDistributedRateLimit(db, `shipping:${req.ip || 'unknown'}`, 40, 60_000);
		const body = isPlainRecord(req.body) ? req.body : {};
		const quote = await getShippingQuote('entrega', body.cep, body.items, responseRequestId(res));
		res.json({
			cep: quote.cep,
			address: quote.address,
			state: quote.state,
			street: quote.street,
			neighborhood: quote.neighborhood,
			city: quote.city,
			amount_cents: quote.amountCents,
			options: quote.options,
			parcel_count: quote.parcels.length,
			quoted_at: quote.quotedAt,
			expires_at: quote.expiresAt,
		});
	} catch (error) {
		sendError(res, error);
	}
});

function couponLines(cart: Awaited<ReturnType<typeof normalizeCart>>) {
  return cart.items.map(({ cartItem, checkoutItem }) => ({
    productId: cartItem.productId,
    category: textValue(cart.shippingProducts.get(cartItem.productId)?.categoria, 100),
    unitCents: checkoutItem.unit_amount,
    quantity: checkoutItem.quantity,
  }));
}

app.post('/api/checkout/coupon', requireAppCheck, async (req, res) => {
  try {
    const user = await requireFirebaseUser(req), services = getAdminServices();
    enforceRateLimit(`coupon:${user.uid}`, 30, 60_000);
    await enforceDistributedRateLimit(services.db, `coupon:${user.uid}`, 60, 60_000);
    const cart = await normalizeCart(req.body?.items, services, user.uid, false, true);
    const selection = await selectCoupon(services.db, user, couponLines(cart), req.body?.couponCode, undefined, async () => {
      const code = req.body?.shippingServiceCode;
      if (req.body?.deliveryMethod !== 'entrega' || typeof code !== 'string' || !/^me:[1-9]\d{0,8}$/.test(code)) return 0;
      const quote = await getShippingQuote('entrega', req.body?.cep, cart.items.map(item => item.cartItem), responseRequestId(res), cart.shippingProducts);
      return quote.options.find(option => option.service_code === code)?.amount_cents ?? 0;
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ coupon: selection?.applied ?? null });
  } catch (error) {
    sendError(res, error);
  }
});

const checkoutHandler = async (req: express.Request, res: express.Response) => {
	let orderRef: DocumentReference | null = null;
	let requestRef: DocumentReference | null = null;
	let ownsRequest = false;
	let orderCreated = false;
	let copiedOrderPaths: string[] = [];
	let checkoutBodyForEvidence: PlainRecord | null = null;
	let checkoutRequestSentAt = '';

	try {
		const pagbank = getPagBankConfig();
		if (!pagbank.token) throw new HttpError(503, 'O PagBank ainda não está configurado no servidor.');

		const firebaseUser = await requireFirebaseUser(req);
		const services = getAdminServices();
		const { db } = services;
		const body = isPlainRecord(req.body) ? req.body : {};
		const requestId = normalizedCheckoutRequestId(body.requestId);
		requestRef = checkoutRequestReference(db, firebaseUser.uid, requestId);

		const previousRequest = await requestRef.get();
		if (previousRequest.exists) {
			const previousData = previousRequest.data() as PlainRecord;
			const result = existingCheckoutResult(previousData, pagbank.environment);
			if (result) {
				res.status(200).json({ payment_method: 'hosted', ...result, reused: true });
				return;
			}
			throw new HttpError(
				409,
				previousData.status === 'creating'
					? 'Este checkout já está sendo processado. Consulte seus pedidos em alguns instantes.'
					: 'Esta tentativa de checkout não pode ser repetida. Inicie uma nova tentativa.',
			);
		}

		if (!isCurrentLegalAcceptance(body.legalAcceptance)) {
			throw new HttpError(422, 'Revise e aceite os termos da compra antes de iniciar o pagamento.');
		}
		const legalAcceptance = {
			acceptedAt: new Date().toISOString(),
			termsVersion: LEGAL_VERSIONS.terms,
			privacyVersion: LEGAL_VERSIONS.privacy,
			exchangesVersion: LEGAL_VERSIONS.exchanges,
		};

		enforceRateLimit(`checkout:${firebaseUser.uid}`, 1, 3_000);
		await enforceDistributedRateLimit(db, `checkout:${firebaseUser.uid}`, 5, 5 * 60_000);

		const email = typeof firebaseUser.email === 'string' ? firebaseUser.email.trim().toLowerCase() : '';
		if (!email || email.length > 60) throw new HttpError(422, 'Sua conta não possui um e-mail compatível com o PagBank.');

		const customerName = textValue(body.customerName || firebaseUser.name, 100);
		if (customerName.length < 3 || customerName.split(' ').filter(Boolean).length < 2) {
			throw new HttpError(422, 'Informe nome e sobrenome.');
		}
		const cpf = validCpf(body.cpf);
		const fiscalRecipient = body.fiscalRecipient === undefined ? undefined : parseNfeRecipient(body.fiscalRecipient);
		if (body.fiscalRecipient !== undefined && (!fiscalRecipient?.recipientName || !fiscalRecipient.recipientDocument)) {
			throw new HttpError(422, 'Confira o nome e o CPF ou CNPJ do destinatário da nota fiscal.');
		}
		const phone = validPhone(body.phone);
		const deliveryMethod = body.deliveryMethod as DeliveryMethod;
		const normalizedCart = await normalizeCart(body.items, services, firebaseUser.uid);
		const shipping = await getShippingQuote(deliveryMethod, body.cep, normalizedCart.items.map(item => item.cartItem), responseRequestId(res), normalizedCart.shippingProducts);
		if (deliveryMethod === 'entrega') {
			if (shipping.environment !== pagbank.environment) {
				throw new HttpError(503, 'O Melhor Envio e o PagBank precisam estar no mesmo ambiente para cobrar um pedido com entrega.', 'SHIPPING_ENVIRONMENT_MISMATCH');
			}
			const selected = shipping.options.find(option => option.service_code === body.shippingServiceCode);
			if (!selected || !Number.isSafeInteger(body.shippingAmountCents) || Number(body.shippingAmountCents) <= 0) {
				throw new HttpError(422, 'Calcule o frete e selecione um serviço antes de continuar.', 'SHIPPING_SELECTION_REQUIRED');
			}
			if (selected.amount_cents !== body.shippingAmountCents) {
				throw new HttpError(409, 'O valor do frete mudou. Calcule novamente e confira o total antes de pagar.', 'SHIPPING_QUOTE_CHANGED');
			}
			if (shipping.environment === 'production') validateShipmentSender(melhorEnvioConfig(), true);
			shipping.selected = selected;
			shipping.amountCents = selected.amount_cents;
		}
		const deliveryAddress = deliveryMethod === 'entrega'
			? {
				cep: shipping.cep,
				rua: validAddressField(body.addressStreet || shipping.street, 'a rua', 160),
				numero: validDeliveryNumber(body.addressNumber),
				complemento: textValue(body.addressComplement, 40),
				bairro: validAddressField(body.addressNeighborhood || shipping.neighborhood, 'o bairro', 60),
				cidade: shipping.city,
				estado: shipping.state,
				...(shipping.cityCode ? { cityCode: shipping.cityCode } : {}),
			}
			: null;
    // Old clients without a coupon quote keep the total they already displayed.
    const usesCouponQuote = body.expectedCouponCents !== undefined || body.couponCode !== undefined;
    const lines = usesCouponQuote ? couponLines(normalizedCart) : [];
    const selection = usesCouponQuote ? await selectCoupon(db, firebaseUser, lines, body.couponCode, undefined, shipping.amountCents) : null;
    const coupon = selection?.applied;
    if (usesCouponQuote && (body.expectedCouponCents !== (coupon?.discountCents ?? 0) ||
      (body.expectedCouponCode ?? null) !== (coupon?.code ?? null) ||
      (body.expectedShippingDiscountCents ?? 0) !== (coupon?.shippingDiscountCents ?? 0))) throw couponChanged();
    const payableFreightCents = shipping.amountCents - (coupon?.shippingDiscountCents ?? 0);
    const checkoutItems = discountedCheckoutItems(normalizedCart.items.map(item => item.checkoutItem), selection?.discounts || []);
    if (selection && checkoutItems.length > 50) {
      throw new CouponError('Reduza o número de itens no carrinho para aplicar este desconto.');
    }
    const totalCents = normalizedCart.subtotalCents - (coupon?.discountCents ?? 0) + shipping.amountCents;

		if (totalCents <= 0 || totalCents > 8999999100) {
			throw new HttpError(422, 'O valor do pedido é inválido.');
		}

		const orderId = `GB-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`;
		const reservation = await db.runTransaction(async transaction => {
			const snapshot = await transaction.get(requestRef!);
			if (snapshot.exists) return { created: false, data: snapshot.data() as PlainRecord };
			transaction.create(requestRef!, {
				userId: firebaseUser.uid,
				orderId,
				status: 'creating',
				createdAt: new Date().toISOString(),
				expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
				legalAcceptance,
			});
			return { created: true, data: undefined };
		});

		if (!reservation.created) {
			const result = existingCheckoutResult(reservation.data, pagbank.environment);
			if (result) {
				res.status(200).json({ payment_method: 'hosted', ...result, reused: true });
				return;
			}
			throw new HttpError(409, 'Este checkout já está sendo processado. Consulte seus pedidos em alguns instantes.');
		}
		ownsRequest = true;

		const copiedArtworks = await copyArtworksToOrder(
			normalizedCart.items,
			services,
			firebaseUser.uid,
			orderId,
		);
		const pendingArtworkPaths = copiedArtworks.pendingPaths;
		copiedOrderPaths = copiedArtworks.orderPaths;
		const publicAppUrl = getPublicAppUrl(req);
		const webhookUrl = pagBankWebhookUrl(publicAppUrl);
		const returnUrl = `${publicAppUrl}/?pagbank=return&orderId=${encodeURIComponent(orderId)}`;
		const checkoutExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

		if (webhookUrl.length > 100) {
			throw new HttpError(500, 'A URL pública do webhook excede o limite do PagBank.');
		}
		if (returnUrl.length > 255) {
			throw new HttpError(500, 'A URL pública de retorno excede o limite do PagBank.');
		}

		orderRef = db.collection('orders').doc(orderId);
		const orderData = {
			id: orderId,
			userId: firebaseUser.uid,
			data: new Date().toISOString(),
			itens: normalizedCart.items.map(item => item.cartItem),
			subtotal: (normalizedCart.subtotalCents / 100).toFixed(2),
      ...(coupon ? { cupom: coupon } : {}),
			frete: (shipping.amountCents / 100).toFixed(2),
			...(shipping.selected ? { shipping: { ...shipping.selected, origin_cep: shipping.originCep,
				destination_cep: shipping.cep, quoted_at: shipping.quotedAt, parcels: shipping.parcels, environment: shipping.environment } } : {}),
			total: (totalCents / 100).toFixed(2),
			totalCents,
			status: 'Pendente',
			paymentStatus: 'pendente',
			fulfillmentStatus: 'aguardando_pagamento',
			pagbankStatus: 'CREATING',
			metodoEntrega: deliveryMethod,
			metodoPagamento: 'pagbank',
			checkoutRequestId: requestId,
			checkoutExpiresAt,
			...(deliveryAddress ? {
				cep: shipping.cep,
				enderecoCep: shipping.address,
				enderecoEntrega: deliveryAddress,
			} : {}),
			clienteNome: customerName,
			clienteEmail: email,
			clienteTelefone: phone.digits,
			observacoes: textValue(body.observacoes, 1000),
			legalAcceptance,
		};
    const fiscalCheckout = nfeCheckoutSnapshot(orderData.itens, cpf, pagbank.environment, selection?.discounts ?? [], normalizedCart.shippingProducts, fiscalRecipient ?? undefined);
		await createOrderWithDocuments(db, orderId, orderData as Order, process.env.ORDER_NOTIFICATION_EMAIL || '',
      selection ? async tx => {
        const current = await selectCoupon(db, firebaseUser, lines, body.couponCode, tx, shipping.amountCents);
        if (!current || current.coupon.revision !== selection.coupon.revision ||
          current.applied.code !== coupon?.code || current.applied.discountCents !== coupon?.discountCents ||
          current.applied.shippingDiscountCents !== coupon?.shippingDiscountCents ||
          current.discounts.some((amount, index) => amount !== selection.discounts[index])) {
          throw couponChanged();
        }
        reserveCoupon(db, tx, orderId, current, checkoutExpiresAt);
      } : undefined, fiscalCheckout);
		orderCreated = true;
		await Promise.allSettled([sendOrderEmail(db, `${orderId}-customer`), sendOrderEmail(db, `${orderId}-merchant`)]);

		try {
			const checkoutBody: PlainRecord = {
				reference_id: orderId,
				expiration_date: checkoutExpiresAt,
				customer: {
					name: customerName,
					email,
					tax_id: cpf,
					...(phone.digits.length === 11 ? {
						phone: {
							country: '+55',
							area: phone.area,
							number: phone.number,
						},
					} : {}),
				},
				customer_modifiable: true,
				items: checkoutItems,
				payment_methods: [
					{ type: 'CREDIT_CARD' },
					{ type: 'BOLETO' },
					{ type: 'PIX' },
				],
				soft_descriptor: 'GB GRAFICA',
				redirect_url: returnUrl,
				redirect_waiting_time: 5,
				return_url: returnUrl,
				notification_urls: [webhookUrl],
				payment_notification_urls: [webhookUrl],
			};

			if (deliveryAddress) {
				checkoutBody.shipping = {
					...(payableFreightCents ? { type: 'FIXED', amount: payableFreightCents } : { type: 'FREE' }),
					address_modifiable: false,
					address: {
						country: 'BRA',
						region_code: deliveryAddress.estado,
						city: deliveryAddress.cidade,
						postal_code: deliveryAddress.cep,
						street: deliveryAddress.rua,
						number: deliveryAddress.numero,
						locality: deliveryAddress.bairro,
						...(deliveryAddress.complemento ? { complement: deliveryAddress.complemento } : {}),
					},
				};
			}

			const checkoutRequestUrl = `${pagbank.baseUrl}/checkouts`;
			checkoutBodyForEvidence = checkoutBody;
      if (selection) await markCouponProviderAttempt(db, orderId);
			checkoutRequestSentAt = new Date().toISOString();
			const response = await axios.post<PagBankCheckoutResponse>(
				checkoutRequestUrl,
				checkoutBody,
				{
					headers: {
						Authorization: `Bearer ${pagbank.token}`,
						'Content-Type': 'application/json',
						Accept: 'application/json',
						'x-idempotency-key': requestId,
					},
					timeout: 15000,
				},
			);

			const checkoutId = textValue(response.data?.id, 100);
			try {
				const captured = await savePagBankCheckoutEvidence(db, {
					orderId,
					userId: firebaseUser.uid,
					...(checkoutId ? { checkoutId } : {}),
					requestId,
					requestUrl: checkoutRequestUrl,
					requestBody: checkoutBody,
					requestSentAt: checkoutRequestSentAt,
					responseStatus: response.status,
					responseBody: response.data,
					responseReceivedAt: new Date().toISOString(),
				});
				if (captured) {
					logEvent('info', 'pagbank_homologation_checkout_captured', {
						request_id: responseRequestId(res),
						order_id: orderId,
						checkout_id: checkoutId,
					});
				}
			} catch (captureError) {
				logEvent('error', 'pagbank_homologation_capture_failed', {
					request_id: responseRequestId(res),
					order_id: orderId,
					stage: 'checkout_response',
					error: captureError,
				});
			}
			const payLink = trustedPagBankPayLink(
				response.data?.links?.find(link => link.rel === 'PAY')?.href,
				pagbank.environment,
			);
			if (!checkoutId || !payLink) {
				throw new HttpError(502, 'O PagBank não retornou um link de pagamento válido.');
			}

			const batch = db.batch();
			batch.set(orderRef, {
				pagbankCheckoutId: checkoutId,
				pagbankStatus: response.data.status || 'ACTIVE',
				pagbankPayUrl: payLink,
			}, { merge: true });
			batch.set(requestRef, {
				status: 'completed',
				completedAt: new Date().toISOString(),
				checkoutId,
				payLink,
			}, { merge: true });
			await batch.commit();

			await Promise.allSettled(pendingArtworkPaths.map(source => deleteArtworkVersion(services.bucket, source)));

			res.status(201).json({
				payment_method: 'hosted',
				order_id: orderId,
				checkout_id: checkoutId,
				init_point: payLink,
			});
		} catch (error) {
			if (checkoutBodyForEvidence && checkoutRequestSentAt && axios.isAxiosError(error)) {
				try {
					const captured = await savePagBankCheckoutEvidence(db, {
						orderId,
						userId: firebaseUser.uid,
						requestId,
						requestUrl: `${pagbank.baseUrl}/checkouts`,
						requestBody: checkoutBodyForEvidence,
						requestSentAt: checkoutRequestSentAt,
						responseStatus: error.response?.status ?? null,
						responseBody: error.response?.data ?? { error: 'O PagBank não retornou uma resposta HTTP.' },
						responseReceivedAt: new Date().toISOString(),
					});
					if (captured) {
						logEvent('warn', 'pagbank_homologation_error_captured', {
							request_id: responseRequestId(res),
							order_id: orderId,
							provider_status: error.response?.status ?? null,
						});
					}
				} catch (captureError) {
					logEvent('error', 'pagbank_homologation_capture_failed', {
						request_id: responseRequestId(res),
						order_id: orderId,
						stage: 'checkout_error',
						error: captureError,
					});
				}
			}
			await db.runTransaction(async transaction => {
				const snapshot = await transaction.get(orderRef!);
				if (!snapshot.exists || snapshot.data()?.paymentStatus === 'pago') return;
				transaction.set(orderRef!, {
					paymentStatus: 'erro',
					pagbankStatus: 'CREATION_FAILED',
				}, { merge: true });
			}).catch(updateError => {
				logEvent('error', 'checkout_failure_status_update_failed', {
					request_id: responseRequestId(res),
					error: updateError,
				});
			});
      // An ambiguous provider response may still have created a payable checkout.
      if (selection && (!checkoutRequestSentAt || (axios.isAxiosError(error) &&
        [400, 401, 403, 422].includes(error.response?.status || 0)))) {
        await settleCoupon(db, orderId, 'release').catch(settlementError => {
          logEvent('error', 'coupon_release_failed', { order_id: orderId, error: settlementError });
        });
      }
			await requestRef.set({
				status: 'failed',
				failedAt: new Date().toISOString(),
			}, { merge: true }).catch(() => undefined);
			throw error;
		}
	} catch (error) {
		if (ownsRequest && requestRef && !orderCreated) {
			if (copiedOrderPaths.length > 0) {
				try {
					const { bucket } = getAdminServices();
					const cleanupResults = await Promise.allSettled(
						copiedOrderPaths.map(path => bucket.file(path).delete()),
					);
					if (cleanupResults.some(result => result.status === 'rejected')) {
						throw new Error('Ao menos um arquivo definitivo não pôde ser removido.');
					}
				} catch (cleanupError) {
					logEvent('error', 'checkout_artwork_cleanup_failed', {
						request_id: responseRequestId(res),
						copied_files: copiedOrderPaths.length,
						error: cleanupError,
					});
				}
			}
			await requestRef.set({ status: 'failed', failedAt: new Date().toISOString() }, { merge: true }).catch(() => undefined);
		}
		sendError(res, error);
	}
};

app.post('/api/checkout', requireAppCheck, checkoutHandler);

app.get('/api/payment-status/:orderId', requireAppCheck, async (req, res) => {
	try {
		const firebaseUser = await requireFirebaseUser(req);
		const orderId = textValue(req.params.orderId, 64);
		if (!orderId || !/^[A-Za-z0-9_-]+$/.test(orderId)) throw new HttpError(400, 'Pedido inválido.');

		const { db } = getAdminServices();
		enforceRateLimit(`payment-status:${firebaseUser.uid}`, 30, 60_000);
		await enforceDistributedRateLimit(db, `payment-status:${firebaseUser.uid}`, 60, 60_000);
		const snapshot = await db.collection('orders').doc(orderId).get();
		if (!snapshot.exists) throw new HttpError(404, 'Pedido não encontrado.');

		const order = snapshot.data() as PlainRecord;
		if (order.userId !== firebaseUser.uid) throw new HttpError(403, 'Você não pode consultar este pedido.');

		let result = {
			paymentStatus: order.paymentStatus || 'pendente',
			pagbankStatus: order.pagbankStatus || null,
			reconciled: false,
		};
		try {
			result = await reconcileStoredOrderPayment(db, orderId, order, getPagBankConfig());
			if (result.reconciled) {
				logEvent('info', 'pagbank_payment_reconciled', {
					request_id: responseRequestId(res),
					order_id: orderId,
					provider_status: result.pagbankStatus,
				});
			}
		} catch (reconciliationError) {
			logEvent('warn', 'pagbank_payment_reconciliation_failed', {
				request_id: responseRequestId(res),
				order_id: orderId,
				error: reconciliationError,
			});
		}

		res.json({
			order_id: orderId,
			status: result.paymentStatus,
			pagbank_status: result.pagbankStatus,
			reconciled: result.reconciled,
		});
	} catch (error) {
		sendError(res, error);
	}
});

function corporateStaffDependencies(): CorporateStaffDeps {
  const { db, auth } = getAdminServices();
  const mail = corporateMailboxCreator(), staff = createStaffBackend(), admin = createAdminAccessBackend();
  return {
    db, auth, domain: mail.domain, createMailbox: mail.createMailbox, verifyMailbox: mail.verifyMailbox, listMailboxes: mail.listMailboxes, validateDomain: mail.validateDomain,
    async checkRole(role) {
      if (role === 'none' || role === 'administrator') return;
      if (!isStaffRoleId(role)) throw new StaffAccessError(422, 'Cargo inválido.');
      const records = await Promise.all(staff.stores.map(store => store.readRole(role)));
      if (records.every(value => !value) && Object.hasOwn(DEFAULT_ROLE_PERMISSIONS, role)) return;
      const primary = records[0];
      if (!primary?.enabled || primary.deleted || primary.deletionPending || records.some(value => !value?.enabled || value.deleted || value.deletionPending || value.revision !== primary.revision))
        throw new StaffAccessError(409, 'O cargo está indisponível ou não está sincronizado. Confira as permissões.');
    },
    async creatorStillAdmin(uid) {
      try {
        const account = await auth.getUser(uid);
        return !account.disabled && account.emailVerified && await staff.isAdmin(uid);
      } catch (error) {
        if ((error as { code?: string }).code === 'auth/user-not-found') return false;
        throw error;
      }
    },
    async hasExistingAccess(uid) {
      const [staffRecords, adminRecords, profile, account] = await Promise.all([
        Promise.all(staff.stores.map(store => store.readAccess(uid))),
        Promise.all(admin.stores.map(store => store.read(uid))),
        db.collection('users').doc(uid).get(), auth.getUser(uid),
      ]);
      return staffRecords.some(Boolean) || adminRecords.some(Boolean) || profile.data()?.role === 'admin' ||
        account.customClaims?.admin === true || Boolean(account.customClaims?.staffRole || account.customClaims?.gbAdminEpoch || account.customClaims?.gbStaffEpoch);
    },
    async grantRole(uid, role, actor) {
      if (role === 'administrator') await grantAdminAccess(admin, uid, { protected: false });
      else if (isStaffRoleId(role)) await assignStaffRole(staff, uid, role, actor);
    },
    sendInvitation: email => sendCorporateStaffInvitation(auth, email),
  };
}

function corporateDeletionDependencies(): CorporateDeletionDeps {
  const { app, db, auth } = getAdminServices();
  const staff = createStaffBackend(), admin = createAdminAccessBackend(), mail = corporateMailboxCreator();
  return {
    db, auth, mirrors: db.databaseId === '(default)' ? [] : [getFirestore(app)],
    protectedAdmin: uid => staff.isProtectedAdmin(uid),
    async isStaff(uid) {
      return (await Promise.all(staff.stores.map(store => store.readAccess(uid)))).some(record => record && !record.removed) || await staff.isAdmin(uid);
    },
    async hasAccess(uid) {
      const [staffRecords, adminRecords, profile] = await Promise.all([
        Promise.all(staff.stores.map(store => store.readAccess(uid))),
        Promise.all(admin.stores.map(store => store.read(uid))),
        db.collection('users').doc(uid).get(),
      ]);
      return staffRecords.some(record => record?.enabled) || adminRecords.some(record => record?.enabled) || profile.data()?.role === 'admin';
    },
    revoke: (uid, actor) => removeStaffMember(staff, uid, actor),
    checkDomain: mail.checkDomain, listMailboxes: mail.listMailboxes, deleteMailbox: mail.deleteMailbox,
  };
}

app.post('/api/admin/staff/corporate/check', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), { db } = getAdminServices();
    enforceRateLimit(`corporate-check:${actor.uid}`, 6, 60_000);
    await enforceDistributedRateLimit(db, `corporate-check:${actor.uid}`, 20, 60_000);
    res.set('Cache-Control', 'private, no-store');
    const mail = corporateMailboxCreator();
    const [domain, users] = await Promise.all([mail.checkDomain(), mail.listMailboxes()]);
    res.json({ domain: mail.domain, symbolicSubaddressing: domain.symbolicSubaddressing, mailboxCount: users.filter(email => email.endsWith('@' + mail.domain)).length, truncated: users.length >= 1000 });
  } catch (error) { sendStaffError(res, error instanceof PurelymailError ? new StaffAccessError(503, error.message) : error); }
});
app.post('/api/admin/staff/corporate/create', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), { db } = getAdminServices();
    enforceRateLimit(`corporate-create:${actor.uid}`, 6, 60_000);
    await enforceDistributedRateLimit(db, `corporate-create:${actor.uid}`, 20, 60_000);
    if (!corporateMailboxCreator().enabled) throw new HttpError(503, 'Configure o Purelymail no servidor.');
    res.set('Cache-Control', 'private, no-store');
    const invite = await staffMutation(req, () => provisionCorporateStaff(corporateStaffDependencies(), actor.uid, req.body));
    res.json(invite);
  } catch (error) { sendStaffError(res, error); }
});
app.post('/api/admin/staff/corporate/:id/retry', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), { db } = getAdminServices();
    enforceRateLimit(`corporate-retry:${actor.uid}`, 6, 60_000);
    await enforceDistributedRateLimit(db, `corporate-retry:${actor.uid}`, 20, 60_000);
    res.set('Cache-Control', 'private, no-store');
    res.json(await staffMutation(req, () => finishCorporateStaff(corporateStaffDependencies(), req.params.id)));
  } catch (error) { sendStaffError(res, error); }
});
app.post('/api/admin/staff/corporate/:id/cancel', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), { db } = getAdminServices();
    enforceRateLimit(`corporate-cancel:${actor.uid}`, 12, 60_000);
    await staffMutation(req, () => cancelCorporateStaffInvite(db, req.params.id));
    res.json({ cancelled: true });
  } catch (error) { sendStaffError(res, error); }
});
// The authenticated employee can activate only their own server-reserved
// invitation. No email, UID, or role is accepted from the client.
app.post('/api/account/corporate/activate', requireAppCheck, async (req, res) => {
  try {
    const user = await requireFirebaseUser(req), { db } = getAdminServices();
    enforceRateLimit(`corporate-activate:${user.uid}`, 8, 60_000);
    res.set('Cache-Control', 'private, no-store');
    if (!user.email_verified || !user.email?.toLowerCase().endsWith('@' + CORPORATE_DOMAIN)) { res.json({ activated: false }); return; }
    // Only lock for a valid invite; other corporate users should not contend.
    if (await pendingCorporateStaffDeletion(db, user.uid) || !await corporateStaffActivationPending(db, user)) { res.json({ activated: false }); return; }
    const deps = corporateStaffDependencies();
    const result = await withStaffManagementLock(() => activateCorporateStaff(deps, user));
    res.json({ activated: result });
  } catch (error) { sendStaffError(res, error); }
});

app.get('/api/admin/staff', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), { db, auth } = getAdminServices();
    res.set('Cache-Control', 'private, no-store');
    enforceRateLimit(`staff-list:${actor.uid}`, 30, 60_000);
    const storedRoles = await db.collection(STAFF_ROLES_COLLECTION).get();
    if (storedRoles.docs.filter(doc => doc.data().deleted !== true).length > 200) throw new HttpError(422, 'A loja aceita até 200 cargos.');
    const roleMap = new Map(storedRoles.docs.filter(doc => isStaffRoleId(doc.id)).map(doc => [doc.id, doc.data()]));
    const roleIds = [...new Set(['designer', 'product-manager', ...roleMap.keys()])].filter(id => !roleMap.get(id)?.deleted);
    const roles = roleIds.map(id => {
      const data = roleMap.get(id);
      if (data && !validStaffRole(data)) throw new HttpError(409, 'Configuração de cargo inválida.');
      return { id, configured: Boolean(data), ...(data || { schemaVersion: 1, enabled: true, revision: '', name: STAFF_ROLE_LABELS[id], permissions: DEFAULT_ROLE_PERMISSIONS[id], updatedAt: '', updatedBy: '' }) };
    });
    const staffCollection = db.collection(STAFF_ACCESS_COLLECTION);
    const visibleStaff = async () => {
      const records: FirebaseFirestore.QueryDocumentSnapshot[] = [];
      let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
      while (records.length < 201) {
        let query = staffCollection.orderBy('__name__').limit(201);
        if (cursor) query = query.startAfter(cursor);
        const page = await query.get();
        records.push(...page.docs.filter(doc => validStaffAccess(doc.data()) && !doc.data().removed));
        if (page.size < 201) break;
        cursor = page.docs.at(-1);
      }
      return records.slice(0, 201);
    };
    const [staff, administrators] = await Promise.all([
      visibleStaff(), db.collection(ADMIN_ACCESS_COLLECTION).limit(201).get(),
    ]);
    const active = new Map<string, AssignedRole>();
    for (const doc of staff) { const data = doc.data(); if (validStaffAccess(data) && !data.removed) active.set(doc.id, data.enabled && roleMap.get(data.roleId)?.enabled === true ? data.roleId : 'none'); }
    const adminRecords = new Map(administrators.docs.filter(doc => doc.data().enabled === true).map(doc => [doc.id, doc.data()]));
    const ids = [...new Set([...active.keys(), ...adminRecords.keys()])].slice(0, 200);
    const accounts = (await Promise.all([ids.slice(0, 100), ids.slice(100)].filter(batch => batch.length).map(batch => auth.getUsers(batch.map(uid => ({ uid })))))).flatMap(batch => batch.users);
    const profiles = await Promise.all(accounts.map(account => db.collection('_staffProfiles').doc(account.uid).get()));
    const members = (await Promise.all(accounts.map(async (account, index) => {
      const authorization = adminRecords.get(account.uid);
      const legacyRole = authorization?.epoch === 'legacy' && (await db.collection('users').doc(account.uid).get()).data()?.role;
      const role = staffAccountIsAdministrator(account, authorization, legacyRole) ? 'administrator' : active.get(account.uid);
      return role ? { uid: account.uid, email: account.email || account.uid, name: profiles[index].data()?.name || account.displayName || '', role, enabled: !account.disabled,
        canChangeRole: role !== 'administrator' || (account.uid !== actor.uid && !adminAccessIsProtected(authorization)) } : null;
    }))).filter(Boolean);
    const pending = await db.collection('_staffNotifications').where('status', '==', 'pending').limit(30).get();
    const notifications = pending.docs.map(doc => ({ id: doc.id, email: textValue(doc.data().email, 254), createdAt: textValue(doc.data().createdAt, 40) }));
    res.json({ roles, members, notifications, corporate: await corporateStaffOverview(db), corporateDeletions: await listCorporateStaffDeletions(db), emailConfigured: staffEmailConfigured(), truncated: staff.length > 200 || administrators.size > 200 || active.size > 200 });
  } catch (error) { sendStaffError(res, error); }
});

app.post('/api/admin/staff/roles/:roleId', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), roleId = req.params.roleId;
    enforceRateLimit(`staff-role:${actor.uid}`, 20, 60_000);
    if (!isStaffRoleId(roleId) || !(req.body?.expectedRevision === null || typeof req.body?.expectedRevision === 'string')) throw new HttpError(422, 'Função ou versão inválida.');
    const value = await staffMutation(req, async () => {
      const { db } = getAdminServices();
      if (!(await db.collection(STAFF_ROLES_COLLECTION).doc(roleId).get()).exists && (await db.collection(STAFF_ROLES_COLLECTION).get()).docs.filter(doc => doc.data().deleted !== true).length >= 200) throw new HttpError(422, 'A loja aceita até 200 cargos.');
      return updateStaffRole(createStaffBackend(), roleId, req.body.permissions, req.body.expectedRevision, actor.uid, req.body.name);
    });
    res.json({ id: roleId, configured: true, ...value });
  } catch (error) { sendStaffError(res, error); }
});

app.post('/api/admin/staff/roles/:roleId/delete', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), roleId = req.params.roleId, expected = req.body?.expectedRevision;
    const { db } = getAdminServices();
    enforceRateLimit(`staff-delete-role:${actor.uid}`, 12, 60_000);
    await enforceDistributedRateLimit(db, `staff-delete-role:${actor.uid}`, 30, 60_000);
    if (!isStaffRoleId(roleId) || !(expected === null || (typeof expected === 'string' && /^[a-f0-9]{32}$/.test(expected)))) throw new HttpError(422, 'Cargo ou versão inválida.');
    await staffMutation(req, () => deleteStaffRole(createStaffBackend(), roleId, expected, actor.uid));
    res.json({ id: roleId, deleted: true });
  } catch (error) { sendStaffError(res, error); }
});

app.post('/api/admin/staff/assign', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), { auth, db } = getAdminServices();
    enforceRateLimit(`staff-assign:${actor.uid}`, 12, 60_000);
    await enforceDistributedRateLimit(db, `staff-assign:${actor.uid}`, 30, 60_000);
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const role = req.body?.role;
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !(role === 'administrator' || role === 'none' || isStaffRoleId(role))) throw new HttpError(422, 'Informe um e-mail cadastrado e uma função válida.');
    if (req.body.name !== undefined && !validStaffName(req.body.name)) throw new HttpError(422, 'Informe o nome do funcionário com 2 a 120 caracteres.');
    let target;
    try { target = await auth.getUserByEmail(email); }
    catch (error) { if ((error as { code?: string }).code === 'auth/user-not-found') throw new HttpError(404, 'Este e-mail ainda não possui uma conta cadastrada na loja.'); throw error; }
    if (target.disabled && role !== 'none') throw new HttpError(422, 'A conta está desativada.');
    if (role !== 'none' && target.emailVerified !== true) throw new HttpError(422, 'O funcionário precisa confirmar o e-mail antes de receber um cargo.');
    const changed = await staffMutation(req, async () => {
      if (role !== 'none' && await pendingCorporateStaffDeletion(db, target.uid)) throw new HttpError(409, 'Cancele a exclusão programada antes de atribuir um cargo.');
      if (role !== 'none' && (await db.collection(CLOSED_CUSTOMER_ACCOUNTS).doc(target.uid).get()).exists) throw new HttpError(409, 'Esta conta está em processo de exclusão.');
      if (role !== 'administrator' && await createStaffBackend().isProtectedAdmin(target.uid)) throw new HttpError(403, 'Administradores protegidos não podem ter sua função alterada pelo painel.');
      if (target.uid === actor.uid && role !== 'administrator') throw new HttpError(422, 'Sua própria função administrativa não pode ser removida por esta tela.');
      if (email.endsWith('@' + CORPORATE_DOMAIN)) await cancelCorporateStaffInviteForEmail(db, email);
      if (isStaffRoleId(role)) return (await assignStaffRole(createStaffBackend(), target.uid, role, actor.uid)).changed;
      if (role === 'none') { await revokeAdminAccess(createAdminAccessBackend(), target.uid); return true; }
      const current = (await db.collection(ADMIN_ACCESS_COLLECTION).doc(target.uid).get()).data();
      const latest = await auth.getUser(target.uid);
      const legacyRole = current?.epoch === 'legacy' && (await db.collection('users').doc(target.uid).get()).data()?.role;
      if (staffAccountIsAdministrator(latest, current, legacyRole)) return false;
      await grantAdminAccess(createAdminAccessBackend(), target.uid, { protected: false }); return true;
    });
    if (req.body.name !== undefined) await db.collection('_staffProfiles').doc(target.uid).set({ name: req.body.name.trim(), updatedAt: new Date().toISOString(), updatedBy: actor.uid });
    let notification: { id?: string; status: string } = { status: 'unchanged' };
    if (changed) {
      try { notification = await queueStaffEmail(db, target.email!, role as AssignedRole, staffRoleName(role, isStaffRoleId(role) ? (await db.collection(STAFF_ROLES_COLLECTION).doc(role).get()).data() : undefined)); }
      catch { notification = { status: 'pending' }; logEvent('error', 'staff_notification_queue_failed', { request_id: responseRequestId(res), uid: target.uid }); }
    }
    res.json({ changed, uid: target.uid, email: target.email, role, notification });
  } catch (error) { sendStaffError(res, error); }
});

app.post('/api/admin/staff/members/:uid/delete', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), { db } = getAdminServices(), uid = req.params.uid;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new HttpError(422, 'Funcionário inválido.');
    enforceRateLimit(`staff-delete-member:${actor.uid}`, 12, 60_000);
    await enforceDistributedRateLimit(db, `staff-delete-member:${actor.uid}`, 30, 60_000);
    const deletion = await staffMutation(req, async () => {
      const target = await getAdminServices().auth.getUser(uid);
      if (isCorporateStaffEmail(target.email?.toLowerCase())) return scheduleCorporateStaffDeletion(corporateDeletionDependencies(), uid, actor.uid);
      await removeStaffMember(createStaffBackend(), uid, actor.uid);
      return null;
    });
    res.json({ deleted: true, ...(deletion ? { scheduled: true, deleteAt: deletion.deleteAt } : {}) });
  } catch (error) { sendStaffError(res, error); }
});

app.post('/api/admin/staff/members/:uid/cancel-deletion', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), { db } = getAdminServices(), uid = req.params.uid;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new HttpError(422, 'Funcionário inválido.');
    enforceRateLimit(`staff-cancel-deletion:${actor.uid}`, 12, 60_000);
    await enforceDistributedRateLimit(db, `staff-cancel-deletion:${actor.uid}`, 30, 60_000);
    await staffMutation(req, () => cancelCorporateStaffDeletion(corporateDeletionDependencies(), uid));
    res.json({ cancelled: true });
  } catch (error) { sendStaffError(res, error); }
});

app.post('/api/admin/staff/profiles/:uid', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req), uid = req.params.uid;
    enforceRateLimit(`staff-profile:${actor.uid}`, 30, 60_000);
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid) || !validStaffName(req.body?.name)) throw new HttpError(422, 'Nome ou funcionário inválido.');
    await staffMutation(req, async () => {
      const { db, auth } = getAdminServices(); await auth.getUser(uid);
      await db.collection('_staffProfiles').doc(uid).set({ name: req.body.name.trim(), updatedAt: new Date().toISOString(), updatedBy: actor.uid });
    });
    res.json({ saved: true });
  } catch (error) { sendStaffError(res, error); }
});

app.post('/api/admin/staff/notifications/:id/retry', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireAdminUser(req);
    enforceRateLimit(`staff-email:${actor.uid}`, 5, 60_000);
    if (!/^[a-f0-9-]{36}$/.test(req.params.id)) throw new HttpError(422, 'Aviso inválido.');
    res.json({ status: await sendStaffEmail(getAdminServices().db, req.params.id) });
  } catch (error) { sendStaffError(res, error); }
});

app.post('/api/admin/ai/suggestions', requireAppCheck, async (req, res) => {
	try {
		const user = await requirePermissionUser(req, 'ai.generate');
		const instruction = adminAiInstruction(req.body);
		const { app: firebaseApp, db } = getAdminServices();
		const config = vertexAiConfig(firebaseApp.options.projectId);
		enforceRateLimit(`admin-ai:${user.uid}`, 10, 60_000);
		await enforceDistributedRateLimit(db, `admin-ai:${user.uid}`, 10, 60_000);
		await enforceDistributedRateLimit(db, 'admin-ai:project', 60, 60_000);
		const text = await generateAdminAiText(config, instruction, async () => {
			const credential = firebaseApp.options.credential;
			if (!credential) throw new Error('Credencial indisponível.');
			return (await credential.getAccessToken()).access_token;
		});
		logEvent('info', 'admin_ai_completed', { request_id: responseRequestId(res), action: req.body.action });
		res.json({ text });
	} catch (error) {
		sendError(res, error instanceof AdminAiError ? new HttpError(error.status, error.message, error.code) : error);
	}
});

async function performOrderOperation(req: express.Request, res: express.Response, label = false) {
  const firebaseUser = await requirePermissionUser(req, 'orders.fulfillment');
  const { db } = getAdminServices();
  const operationActor=await activityActor(db,firebaseUser);
  enforceRateLimit(`admin-order:${firebaseUser.uid}`, 20, 60_000);
  await enforceDistributedRateLimit(db, `admin-order:${firebaseUser.uid}`, 60, 60_000);
  const orderId = textValue(req.params.orderId, 64), body = isPlainRecord(req.body) ? req.body : {};
  if (!orderId || !/^[A-Za-z0-9_-]+$/.test(orderId) || (!label && !isFulfillmentStatus(body.fulfillmentStatus))) {
    throw new HttpError(422, 'Pedido ou etapa operacional inválida.');
  }
  const requestId = label ? normalizeCheckoutRequestId(body.requestId) : null;
  if (label && !requestId) throw new HttpError(422, 'Identificador da etiqueta inválido.');
  const orderRef = db.collection('orders').doc(orderId), before = await orderRef.get();
  if (!before.exists) throw new HttpError(404, 'Pedido não encontrado.');
  const initial = before.data() as PlainRecord;
  const initialStage = currentFulfillmentStatus(initial);
  if (label && (initial.paymentStatus !== 'pago' || !['pagamento_confirmado', 'em_producao', 'pronto_retirada', 'enviado', 'entregue'].includes(initialStage))) {
    throw new HttpError(409, 'A etiqueta exige pagamento confirmado e pedido ativo.');
  }
  const requested = label ? (initialStage === 'pagamento_confirmado' ? 'em_producao' : initialStage) : body.fulfillmentStatus as FulfillmentStatus;
  const melhorEnvioShipment = isPlainRecord(initial.shipping) && initial.shipping.provider === 'melhor_envio';
  const rawTrackingCode = typeof body.trackingCode === 'string' ? body.trackingCode.trim() : '';
  const trackingCode = melhorEnvioShipment ? rawTrackingCode : rawTrackingCode.toUpperCase();
  const trackingCodeValid = melhorEnvioShipment ? validMelhorEnvioTrackingCode : validTrackingCode;
  if (trackingCode && !trackingCodeValid(trackingCode)) throw new HttpError(422, 'Código de rastreio inválido.');
  const changingTracking = !label && requested === 'enviado' && Boolean(trackingCode) && (!isPlainRecord(initial.tracking) || initial.tracking.code !== trackingCode);
  const fingerprint = label ? productionLabelFingerprint(initial) : '';
  // Rendering failures must happen before any operational transition.
  const pdf = label ? await createProductionLabel(orderId, initial as unknown as Order) : null;
  let verifiedChargeId: string | null = null;
  if (initial.paymentStatus === 'pago' && (label || requested !== initialStage || changingTracking)) {
    verifiedChargeId = await verifyOperationalPayment(db, orderId, initial, res);
  }
  let appliedStatus = requested;
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(orderRef);
    if (!snapshot.exists) throw new HttpError(404, 'Pedido não encontrado.');
    const order = snapshot.data() as PlainRecord, current = currentFulfillmentStatus(order);
    const labelRef = requestId ? orderRef.collection('productionLabels').doc(requestId) : null;
    const existingLabel = labelRef ? await transaction.get(labelRef) : null;
    if (label && productionLabelFingerprint(order) !== fingerprint) throw new HttpError(409, 'Os dados do pedido mudaram. Atualize e gere novamente.');
    const target = label ? (current === 'pagamento_confirmado' ? 'em_producao' : current) : requested;
    if (!label && target === 'enviado' && current !== 'enviado' && melhorEnvioShipment) {
      const shipment = (await transaction.get(db.collection('_melhorEnvioLabels').doc(orderId))).data();
      if (shipment?.phase === 'canceling' || shipment?.phase === 'canceled')
        throw new HttpError(409, 'Regularize a etiqueta cancelada antes de registrar a postagem.');
    }
    const updateTracking = !label && target === 'enviado' && Boolean(trackingCode) && (!isPlainRecord(order.tracking) || order.tracking.code !== trackingCode);
    if (updateTracking && melhorEnvioShipment !== (isPlainRecord(order.shipping) && order.shipping.provider === 'melhor_envio'))
      throw new HttpError(409, 'O serviço de envio mudou. Atualize o pedido.');
    if (updateTracking && order.paymentStatus !== 'pago') throw new HttpError(409, 'Confira o pagamento antes de alterar o rastreio.');
    if ((label || target !== current || updateTracking) && order.paymentStatus === 'pago' &&
      (!verifiedChargeId || verifiedChargeId !== order.pagbankChargeId || Number(order.pagbankRefundedAmountCents) > 0)) {
      throw new HttpError(409, 'O estado financeiro do pedido mudou. Atualize e tente novamente.');
    }
    if (label && (order.paymentStatus !== 'pago' || current === 'cancelado' || current === 'aguardando_pagamento')) throw new HttpError(409, 'O pedido não pode iniciar produção.');
    if (!allowedFulfillmentTransitions(current, order.paymentStatus as PaymentStatus | undefined, order.metodoEntrega as DeliveryMethod | undefined).includes(target)) {
      throw new HttpError(409, order.paymentStatus !== 'pago' ? 'O pedido precisa estar pago antes de avançar para produção ou entrega.' : 'Essa mudança não respeita a sequência operacional do pedido.');
    }
    if (!label && target === 'entregue' && order.tracking && isPlainRecord(order.tracking) && order.tracking.provider === 'correios') {
      throw new HttpError(409, 'A entrega deste envio é confirmada pelo rastreamento dos Correios. Use Consultar rastreio.');
    }
    if (!label && target === 'enviado' && current !== 'enviado' && order.shipping && !trackingCode) throw new HttpError(422, 'Informe o código de rastreio antes de enviar.');
    if (existingLabel?.exists) {
      if (existingLabel.data()?.fingerprint !== fingerprint) throw new HttpError(409, 'Este identificador já foi usado para outra versão da etiqueta.');
      return;
    }
    const audit = label || target !== current || updateTracking ? await prepareWorkActivity(db,operationActor,label?'order.label_generated':target!==current?'order.fulfillment_updated':'order.tracking_updated',orderId,transaction) : null;
    const timestamp = new Date().toISOString();
    if (updateTracking) {
      transaction.set(orderRef, { tracking: {
        provider: melhorEnvioShipment ? 'melhor_envio' : 'correios', code: trackingCode,
        status: melhorEnvioShipment ? 'Postado' : 'Aguardando consulta', updatedAt: timestamp,
      } }, { merge: true });
      if (!melhorEnvioShipment) transaction.set(db.collection('_trackingJobs').doc(orderId), { code: trackingCode, nextCheckAt: Date.now(), attempts: 0 });
      transaction.create(orderRef.collection('events').doc(randomUUID()), { type: 'shipment_tracking_changed', code: trackingCode, actorUid: firebaseUser.uid, createdAt: timestamp });
    }
    appliedStatus = target;
    if (target !== current) {
      transaction.set(orderRef, { fulfillmentStatus: target, status: legacyStatusForFulfillment(target), fulfillmentUpdatedAt: timestamp }, { merge: true });
      if (target === 'entregue' && isPlainRecord(order.tracking) && order.tracking.provider === 'melhor_envio') {
        transaction.set(orderRef, { tracking: { ...order.tracking, status: 'Entregue', updatedAt: timestamp } }, { merge: true });
      }
      transaction.create(orderRef.collection('events').doc(randomUUID()), { type: 'fulfillment_status_changed', from: current, to: target, actorUid: firebaseUser.uid, createdAt: timestamp });
    }
    if (target !== current || updateTracking) queueOrderStatusEmail(transaction, db, orderId, order, { fulfillmentStatus: target, ...(updateTracking ? { tracking: { code: trackingCode } } : {}) });
    if (labelRef) transaction.create(labelRef, { schemaVersion: 1, requestId, fingerprint, actorUid: firebaseUser.uid, createdAt: timestamp });
    audit?.write(transaction);
  });
  await sendLatestOrderEmail(db, getAdminServices().auth, orderId).catch(() => undefined);
  if (pdf) {
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="etiqueta-${orderId}.pdf"`, 'Cache-Control': 'private, no-store' });
    res.send(Buffer.from(pdf));
  } else res.json({ updated: true, fulfillmentStatus: appliedStatus });
}

async function verifyOperationalPayment(db: ReturnType<typeof getAdminServices>['db'], orderId: string, initial: PlainRecord, res?: express.Response): Promise<string> {
  let verified: StoredPaymentReconciliationResult;
  try { verified = await reconcileStoredOrderPayment(db, orderId, initial, getPagBankConfig()); }
  catch (error) {
    logEvent('warn', 'fulfillment_payment_verification_failed', { ...(res ? { request_id: responseRequestId(res) } : {}), order_id: orderId, error });
    throw new HttpError(503, 'Não foi possível conferir o pagamento no PagBank. Tente novamente.');
  }
  const payment = verified.providerEvent;
  if (!payment || payment.kind !== 'payment' || !payment.chargeId || payment.refundedCents == null || payment.paidCents == null || payment.amountCents == null ||
    payment.paidCents !== payment.amountCents || payment.currency !== 'BRL' || (payment.paymentStatus !== 'pago' && !(payment.refundedCents > 0))) {
    throw new HttpError(503, 'Não foi possível confirmar o estado financeiro do pedido no PagBank.');
  }
  return payment.chargeId;
}

app.post('/api/admin/orders/:orderId/fulfillment', requireAppCheck, async (req, res) => {
  try { await performOrderOperation(req, res); } catch (error) { sendError(res, error); }
});
app.get('/api/orders/:orderId/label', requireAppCheck, async (req, res) => {
  try {
    const actor = await requireFirebaseUser(req), { db } = getAdminServices();
    const id = req.params.orderId;
    if (!/^GB-[A-Z0-9]{8,64}$/.test(id)) throw new HttpError(422, 'Pedido inválido.');
    const order = (await db.collection('orders').doc(id).get()).data();
    if (!order) throw new HttpError(404, 'Pedido não encontrado.');
    if (order.userId !== actor.uid && !(await userHasPermission(actor, db, 'orders.read'))) throw new HttpError(403, 'Acesso negado.');
    const data = (await db.collection('_orderDocuments').doc(id).get()).data();
    if (!data?.pdf) throw new HttpError(404, 'Este pedido antigo não possui uma ficha inicial.');
    if (await userHasPermission(actor,db,'orders.read')) await recordStaffActivity(db,actor,'order.document_downloaded',id);
    res.setHeader('Cache-Control', 'private, no-store'); res.type('application/pdf').send(Buffer.from(data.pdf));
  } catch (error) { sendError(res, error); }
});
app.get('/api/admin/orders/:orderId/email-status', requireAppCheck, async (req, res) => {
  try { await requirePermissionUser(req, 'orders.read');
    if (!/^GB-[A-Z0-9]{8,64}$/.test(req.params.orderId)) throw new HttpError(422, 'Pedido inválido.');
    const { db } = getAdminServices(); const statuses = [];
    for (const kind of ['customer', 'merchant']) { const data = (await db.collection('_orderEmails').doc(`${req.params.orderId}-${kind}`).get()).data(); statuses.push({ kind, status: data?.status || 'unavailable' }); }
    res.json({ statuses });
  } catch (error) { sendError(res, error); }
});
app.post('/api/admin/orders/:orderId/retry-email', requireAppCheck, async (req, res) => {
  try { await requireAdminUser(req);
    if (!/^GB-[A-Z0-9]{8,64}$/.test(req.params.orderId)) throw new HttpError(422, 'Pedido inválido.');
    const { db } = getAdminServices();
    res.json({ statuses: await Promise.all(['customer', 'merchant'].map(kind => sendOrderEmail(db, `${req.params.orderId}-${kind}`))) });
  } catch (error) { sendError(res, error); }
});

app.post('/api/admin/shipment-labels/status', requireAppCheck, async (req, res) => {
  try {
    const user = await requirePermissionUser(req, 'shipments.read');
    const { db } = getAdminServices();
    enforceRateLimit(`shipment-labels:${user.uid}`, 40, 60_000);
    await enforceDistributedRateLimit(db, `shipment-labels:${user.uid}`, 80, 60_000);
    const ids: unknown = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id)))
      throw new HttpError(422, 'Informe até 50 pedidos válidos.');
    const snapshots = await db.getAll(...[...new Set<string>(ids)].map(id => db.collection('_melhorEnvioLabels').doc(id)));
    res.set('Cache-Control', 'private, no-store');
    res.json(Object.fromEntries(snapshots.map(snapshot => [snapshot.id, shipmentLabelView(snapshot.data() as ShipmentLabelView | undefined)])));
  } catch (error) { sendError(res, error); }
});

app.post('/api/admin/orders/:orderId/shipment-label', requireAppCheck, async (req, res) => {
  try {
    const user = await requirePermissionUser(req, 'shipments.manage');
    const { db } = getAdminServices(), orderId = req.params.orderId;
    enforceRateLimit(`shipment-label:${user.uid}`, 20, 60_000);
    await enforceDistributedRateLimit(db, `shipment-label:${user.uid}`, 40, 60_000);
    res.set('Cache-Control', 'private, no-store');
    const result = await shipmentLabelOperation({
      db, orderId, actor: user.uid, body: isPlainRecord(req.body) ? req.body : {},
      paymentEnvironment: () => getPagBankConfig().environment,
      verifyPayment: order => verifyOperationalPayment(db, orderId, order, res),
    });
    if (Buffer.isBuffer(result)) {
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="etiqueta-envio-${orderId}.pdf"` });
      res.send(result);
    } else res.json(result);
  } catch (error) { sendError(res, error); }
});

app.post('/api/admin/orders/:orderId/production-label', requireAppCheck, async (req, res) => {
  try { await performOrderOperation(req, res, true); } catch (error) { sendError(res, error); }
});

function sendNfeError(res: express.Response, error: unknown) {
  if (error instanceof NfeDraftError) sendError(res, new HttpError(error.status, error.message));
  else if (error instanceof HttpError) sendError(res, error);
  else sendError(res, new HttpError(500, 'Não foi possível acessar os dados fiscais agora. Tente novamente.'));
}

app.all('/api/admin/nfe-defaults', requireAppCheck, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.set('Allow', 'GET, POST').status(405).end();
    return;
  }
  try {
    const user = await requireAdminUser(req);
    const { db } = getAdminServices();
    await enforceDistributedRateLimit(db, 'nfe-defaults:' + user.uid, 30, 60_000);
    res.json(await manageNfeDefaults(db, user.uid, req.method === 'POST' ? req.body ?? null : undefined));
  } catch (error) { sendNfeError(res, error); }
});

app.post('/api/admin/nfe-postal-address', requireAppCheck, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const user = await requirePermissionUser(req, 'fiscal.manage');
    const { db } = getAdminServices();
    const cep = typeof req.body?.cep === 'string' ? req.body.cep.trim().replace('-', '') : '';
    if (!/^\d{8}$/.test(cep)) throw new HttpError(422, 'Informe um CEP válido.');
    await enforceDistributedRateLimit(db, 'nfe-postal-address:' + user.uid, 30, 60_000);
    const result = await lookupPostalAddress(cep).catch(() => {
      throw new HttpError(502, 'Não foi possível consultar o CEP agora. Tente novamente.');
    });
    if (!result?.cityCode) throw new HttpError(422, 'Não foi possível localizar o código IBGE para este CEP. Confira os dados ou preencha o município manualmente.');
    res.json({ cep: result.cep, estado: result.state, cidade: result.city,
      cityCode: result.cityCode, rua: result.street, bairro: result.neighborhood });
  } catch (error) { sendNfeError(res, error); }
});

app.all('/api/admin/nfe-simulation', requireAppCheck, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.set('Allow', 'GET, POST').status(405).end();
    return;
  }
  try {
    const actor = await requireAdminUser(req);
    const { db } = getAdminServices();
    await enforceDistributedRateLimit(db, 'nfe-simulation:' + actor.uid, 40, 60_000);
    const change = req.method === 'POST' ? req.body ?? null : undefined;
    res.json(await simulateNfe(db, actor.uid, change));
  } catch (error) { sendNfeError(res, error); }
});

app.post('/api/admin/orders/nfe-summary', requireAppCheck, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const user = await requirePermissionUser(req, 'fiscal.manage');
    const { db } = getAdminServices();
    const ids: unknown = req.body?.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > NFE_SUMMARY_PAGE_SIZE ||
      !ids.every(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,67}$/.test(id))) {
      throw new HttpError(422, 'Informe até ' + NFE_SUMMARY_PAGE_SIZE + ' pedidos válidos.');
    }
    await enforceDistributedRateLimit(db, 'nfe-summary:' + user.uid, 40, 60_000);
    res.json(await nfeOrderSummaries(db, ids, user.uid));
  } catch (error) { sendNfeError(res, error); }
});

app.all('/api/admin/orders/:orderId/nfe-draft', requireAppCheck, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.set('Allow', 'GET, POST').status(405).end();
    return;
  }
  try {
    const user = await requirePermissionUser(req, 'fiscal.manage');
    const { db } = getAdminServices();
    enforceRateLimit('nfe-draft:' + user.uid, 30, 60_000);
    await enforceDistributedRateLimit(db, 'nfe-draft:' + user.uid, 60, 60_000);
    const change = req.method === 'POST' ? req.body ?? null : undefined;
    res.json(await orderNfeDraft(db, req.params.orderId as string, user.uid, change));
  } catch (error) {
    sendNfeError(res, error);
  }
});

app.post('/api/admin/orders/:orderId/shipment-tracking', requireAppCheck, async (req, res) => {
  try {
    const user = await requirePermissionUser(req, 'shipments.manage');
    const { db, auth } = getAdminServices(), orderId = req.params.orderId;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(orderId)) throw new HttpError(422, 'Pedido inválido.');
    enforceRateLimit(`melhor-envio-tracking:${user.uid}`, 12, 60_000);
    await enforceDistributedRateLimit(db, `melhor-envio-tracking:${orderId}`, 4, 60_000);
    res.set('Cache-Control', 'private, no-store');
    const result = await syncMelhorEnvioTracking(db, orderId, getPagBankConfig().environment,
      (id, order) => verifyOperationalPayment(db, id, order, res));
    await sendLatestOrderEmail(db, auth, orderId).catch(() => undefined);
    res.json(result);
  } catch (error) { sendError(res, error); }
});

app.post('/api/admin/orders/:orderId/tracking/refresh', requireAppCheck, async (req, res) => {
  try {
    const actor = await requirePermissionUser(req, 'orders.fulfillment');
    if (process.env.CORREIOS_TRACKING_ENABLED !== 'true') throw new HttpError(503, 'Ative a API Rastro dos Correios na configuração da loja.', 'CORREIOS_TRACKING_DISABLED');
    const orderId = textValue(req.params.orderId, 64);
    if (!/^[A-Za-z0-9_-]+$/.test(orderId)) throw new HttpError(422, 'Pedido inválido.');
    const { db } = getAdminServices();
    enforceRateLimit(`tracking:${actor.uid}`, 6, 60_000);
    await enforceDistributedRateLimit(db, `tracking-order:${orderId}`, 1, 60_000);
    const tracking = await syncCorreiosTracking(db, orderId, (id, order) => verifyOperationalPayment(db, id, order, res));
    await recordStaffActivity(db,actor,'order.tracking_consulted',orderId);
    await sendLatestOrderEmail(db, getAdminServices().auth, orderId).catch(() => undefined);
    res.json({ tracking });
  } catch (error) { sendError(res, error instanceof CorreiosError ? new HttpError(error.status, error.message, error.code) : error); }
});

app.get('/api/internal/maintenance', async (req, res) => {
  try {
    if (!cronAuthorized(req.get('authorization'))) throw new HttpError(401, 'Não autorizado.');
    const { db } = getAdminServices();
    await enforceDistributedRateLimit(db, 'maintenance', 1, 60_000);
    const work = await maintenanceWithLabelRetention(getAdminServices(), [
      expirePromotions(db), processTrackingJobs(db, (id, order) => verifyOperationalPayment(db, id, order)), dispatchCustomerEmails(db, getAdminServices().auth), cleanupStaffDocuments(getAdminServices()), cleanupStaffPdfBatches(getAdminServices()), cleanupCatalog(getAdminServices()),
      reviewCouponHolds(db, async (id, order) => { await reconcileStoredOrderPayment(db, id, order, getPagBankConfig()); }),
      processMelhorEnvioTracking(db, () => getPagBankConfig().environment, (id, order) => verifyOperationalPayment(db, id, order)),
      // Avoid taking the shared staff-management lock when no deletion is due.
      (async () => {
        if (!(await db.collection('_corporateStaffDeletions').where('dueAt', '<=', new Date().toISOString()).limit(1).get()).size) return;
        const result = await withStaffManagementLock(() => processDueCorporateStaffDeletions(corporateDeletionDependencies()));
        logEvent(result.failed ? 'warn' : 'info', 'corporate_staff_deletions_completed', result);
      })(),
    ]);
    const cleanup = work[5];
    if (cleanup.status === 'fulfilled') logEvent(cleanup.value.failed || cleanup.value.scanDeferred ? 'warn' : 'info', 'catalog_cleanup_completed', { ...cleanup.value });
    const rejected = work.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    const [expiredPromotions, tracking, customerEmails, staffDocuments, staffPdfBatches, catalogCleanup, couponHolds, melhorEnvioTracking] = work.map(result => (result as PromiseFulfilledResult<any>).value);
    res.json({ expiredPromotions, tracking, staffDocuments, staffPdfBatches, catalogCleanup, couponHolds, melhorEnvioTracking, orderEmails: customerEmails.legacyOrderEmails || [], customerEmails });
  } catch (error) { sendError(res, error); }
});

app.get('/api/orders/:orderId/artwork/:itemId', requireAppCheck, async (req, res) => {
	try {
		const firebaseUser = await requireFirebaseUser(req);
		const services = getAdminServices();
		const { db, bucket } = services;
		enforceRateLimit(`artwork:${firebaseUser.uid}`, 20, 60_000);
		await enforceDistributedRateLimit(db, `artwork:${firebaseUser.uid}`, 60, 60_000);

		const orderId = textValue(req.params.orderId, 64);
		const itemId = textValue(req.params.itemId, 150);
		if (!orderId || !itemId || !/^[A-Za-z0-9_-]+$/.test(orderId) || !/^[A-Za-z0-9_-]+$/.test(itemId)) {
			throw new HttpError(400, 'Pedido ou item inválido.');
		}

		const snapshot = await db.collection('orders').doc(orderId).get();
		if (!snapshot.exists) throw new HttpError(404, 'Pedido não encontrado.');
		const order = snapshot.data() as PlainRecord;
		if (!(await userHasPermission(firebaseUser, db, 'orders.artwork'))) {
			throw new HttpError(403, 'Você não pode acessar esta arte.');
		}

		const items = Array.isArray(order.itens) ? orderItems(order.itens).filter(isPlainRecord) : [];
		const item = items.find(candidate => candidate.id === itemId);
		const imageSource = req.query.source;
    if(imageSource !== undefined && imageSource !== 'customer-image') throw new HttpError(422,'Origem inválida.');
    const artworkPath = imageSource === 'customer-image' ? item?.imagemClientePath : item?.arquivoPath;
		if (!isOrderArtworkPath(artworkPath, String(order.userId || ''), orderId)) {
			throw new HttpError(404, 'Este item não possui uma arte armazenada.');
		}

		const file = bucket.file(artworkPath);
		const [exists] = await file.exists();
		if (!exists) throw new HttpError(404, 'O arquivo da arte não está mais disponível.');
		const [url] = await file.getSignedUrl({
			action: 'read',
			expires: Date.now() + 5 * 60_000,
			responseDisposition: 'attachment',
		});
		await recordStaffActivity(db, firebaseUser, 'artwork.accessed', orderId);
		res.json({ url, expires_in: 300, filename: textValue(item?.arquivoNome, 120) || 'arte' });
	} catch (error) {
		sendError(res, error);
	}
});

app.get('/api/admin/orders/:orderId/initial/:itemId', requireAppCheck, async (req, res) => {
  try {
    const user = await requirePermissionUser(req, 'orders.artwork');
    const { db, bucket } = getAdminServices(), { orderId, itemId } = req.params;
    enforceRateLimit(`initial:${user.uid}`, 20, 60000);
    await enforceDistributedRateLimit(db, `initial:${user.uid}`, 60, 60000);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(orderId) || !/^[A-Za-z0-9_-]{1,150}$/.test(itemId)) throw new HttpError(422, 'Pedido inválido.');
    const order = (await db.collection('orders').doc(orderId).get()).data();
    const item = orderItems(order?.itens || []).find((candidate: any) => candidate.id === itemId), path = item?.inicialPath;
    if (!order || !isOrderArtworkPath(path, order.userId, orderId) || !path.startsWith(`artworks/${order.userId}/orders/${orderId}/${itemId}/`) || !path.endsWith('.png')) throw new HttpError(404, 'Inicial não encontrada.');
    const [url] = await bucket.file(path).getSignedUrl({ action: 'read', expires: Date.now() + 300000, responseDisposition: 'attachment' }); res.json({ url });
  } catch (error) { sendError(res, error); }
});

app.get('/api/admin/orders/:orderId/back-pdf/:itemId', requireAppCheck, async (req, res) => {
  try {
    await requirePermissionUser(req, 'orders.artwork');
    const { db, bucket } = getAdminServices(), { orderId, itemId } = req.params;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(orderId) || !/^[A-Za-z0-9_-]{1,150}$/.test(itemId)) throw new HttpError(422, 'Pedido inválido.');
    const order = (await db.collection('orders').doc(orderId).get()).data();
    const item = orderItems(order?.itens || []).find((candidate: any) => candidate.id === itemId), path = item?.contracapaOriginalPath;
    if (!order || !isOrderArtworkPath(path, order.userId, orderId) || !path.endsWith('.pdf')) throw new HttpError(404, 'PDF não encontrado.');
    const [url] = await bucket.file(path).getSignedUrl({ action: 'read', expires: Date.now() + 300000, responseDisposition: 'attachment' }); res.json({ url });
  } catch (error) { sendError(res, error); }
});

app.get('/api/orders/:orderId/model/:itemId', requireAppCheck, async (req, res) => {
	try {
		const firebaseUser = await requireFirebaseUser(req);
		const services = getAdminServices();
		const { db, bucket } = services;
		enforceRateLimit(`personalization-model:${firebaseUser.uid}`, 20, 60_000);
		await enforceDistributedRateLimit(db, `personalization-model:${firebaseUser.uid}`, 60, 60_000);

		const orderId = textValue(req.params.orderId, 64);
		const itemId = textValue(req.params.itemId, 150);
		if (!orderId || !itemId || !/^[A-Za-z0-9_-]+$/.test(orderId) || !/^[A-Za-z0-9_-]+$/.test(itemId)) {
			throw new HttpError(400, 'Pedido ou item inválido.');
		}

		const snapshot = await db.collection('orders').doc(orderId).get();
		if (!snapshot.exists) throw new HttpError(404, 'Pedido não encontrado.');
		const order = snapshot.data() as PlainRecord;
		if (order.userId !== firebaseUser.uid && !(await userHasPermission(firebaseUser, db, 'orders.artwork'))) {
			throw new HttpError(403, 'Você não pode acessar este modelo personalizado.');
		}

		const items = Array.isArray(order.itens) ? orderItems(order.itens).filter(isPlainRecord) : [];
		const item = items.find(candidate => candidate.id === itemId);
		const face = req.query.face ?? 'front';
		if (face !== 'front' && face !== 'back') throw new HttpError(400, 'Face do modelo inválida.');
		const page=req.query.page===undefined?undefined:Number(req.query.page);
    if(page!==undefined && (!Number.isInteger(page)||page<1||page>16||req.query.face!==undefined)) throw new HttpError(422,'Página inválida.');
    const modelPath = page && page>2 ? item?.paginasModelo?.[page-3] : page===2 || face === 'back' ? item?.contracapaPath : item?.modeloPath;
		if (!isOrderPersonalizationModelPath(modelPath, String(order.userId || ''), orderId)) {
			throw new HttpError(404, 'Este item não possui um modelo composto armazenado.');
		}

		const file = bucket.file(modelPath);
		const [exists] = await file.exists();
		if (!exists) throw new HttpError(404, 'O modelo composto não está mais disponível.');
		const [url] = await file.getSignedUrl({
			action: 'read',
			expires: Date.now() + 5 * 60_000,
			responseDisposition: 'inline',
		});
    if (await userHasPermission(firebaseUser, db, 'orders.artwork')) await recordStaffActivity(db, firebaseUser, 'artwork.accessed', orderId);
		res.json({ url, expires_in: 300, filename: textValue(face === 'back' ? item?.contracapaNome : item?.modeloNome, 120) || 'modelo.png' });
	} catch (error) {
		sendError(res, error);
	}
});

const pagBankWebhookKeys = new PagBankWebhookKeys();
app.get(PAGBANK_WEBHOOK_PATH, (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(PAGBANK_WEBHOOK_HEALTH);
});

app.post('/api/webhook/pagbank', async (req: express.Request, res: express.Response) => {
	try {
		enforceRateLimit(`webhook:${req.ip || 'unknown'}`, 120, 60_000);
	} catch (error) {
		sendError(res, error);
		return;
	}
	let pagbank: ReturnType<typeof getPagBankConfig>;
	try { pagbank = getPagBankConfig(); } catch (error) { sendError(res, error); return; }
	if (!pagbank.token) {
		sendError(res, new HttpError(503, 'Webhook PagBank não configurado.', 'PAGBANK_NOT_CONFIGURED'));
		return;
	}

	const webhookRequestReceivedAt = new Date().toISOString();
	const rawBody = (req as RawBodyRequest).rawBody;
	const authenticityToken = req.get('x-authenticity-token')?.trim();
  const signatureMode = pagBankSignatureMode(process.env.PAGBANK_WEBHOOK_SIGNATURE_MODE);
  if (!signatureMode) {
    sendError(res, new HttpError(503, 'Modo de assinatura PagBank inválido.', 'PAGBANK_CONFIGURATION'));
    return;
  }
  const payloadSignature = req.headers['x-payload-signature'];
  let ecdsaVerified = false;
  if (payloadSignature !== undefined || signatureMode === 'ecdsa') {
    const verification = await pagBankWebhookKeys.verify({
      rawBody: (req as RawBodyRequest).rawBodyBytes || (typeof rawBody === 'string' ? rawBody : ''),
      header: payloadSignature,
      environment: pagbank.environment,
      token: pagbank.token,
      publicKey: process.env.PAGBANK_WEBHOOK_PUBLIC_KEY,
    });
    if (verification !== 'valid') {
      logEvent('warn', 'pagbank_webhook_ecdsa_rejected', {
        request_id: responseRequestId(res), reason: verification,
      });
      sendError(res, new HttpError(
        verification === 'unavailable' ? 503 : 401,
        'Não foi possível validar a assinatura da notificação.',
        verification === 'unavailable' ? 'WEBHOOK_KEY_UNAVAILABLE' : 'WEBHOOK_SIGNATURE_INVALID',
      ));
      return;
    }
    ecdsaVerified = true;
  }
  const authenticityFailure = ecdsaVerified
    ? null
    : pagBankAuthenticityFailureReason(pagbank.token, rawBody, authenticityToken);

	if (authenticityFailure) {
		logEvent('warn', 'pagbank_webhook_authentication_failed', {
			request_id: requestRequestId(req),
			reason: authenticityFailure,
			authenticity_header_present: Boolean(authenticityToken),
			raw_body_bytes: typeof rawBody === 'string' ? Buffer.byteLength(rawBody, 'utf8') : 0,
			...(typeof rawBody === 'string' && rawBody
				? { body_sha256: createHash('sha256').update(rawBody, 'utf8').digest('hex') }
				: {}),
			content_type: req.get('content-type') || null,
		});

		if (typeof rawBody !== 'string' || !rawBody) {
			sendError(res, new HttpError(401, 'Notificação não autenticada.', 'WEBHOOK_NOT_AUTHENTICATED'));
			return;
		}

		try {
			await processPagBankWebhookByProviderLookup(
				req,
				res,
				rawBody,
				authenticityFailure,
				Boolean(authenticityToken),
				pagbank,
				webhookRequestReceivedAt,
			);
		} catch (error) {
			if (error instanceof HttpError) {
				sendError(res, error);
			} else {
				logEvent('error', 'pagbank_webhook_provider_lookup_failed', {
					request_id: responseRequestId(res),
					error,
				});
				sendError(res, new HttpError(
					503,
					'Não foi possível confirmar a notificação diretamente no PagBank.',
					'WEBHOOK_PROVIDER_LOOKUP_FAILED',
				));
			}
		}
		return;
	}

	try {
		const payload = JSON.parse(rawBody) as PlainRecord;
		const event = parsePagBankWebhookEvent(payload);
		if (!event || !/^GB-[A-Z0-9]{8,64}$/.test(event.referenceId)) {
			throw new HttpError(400, 'Notificação sem pedido válido.');
		}

		let db: ReturnType<typeof getAdminServices>['db'];
		try {
			db = getAdminServices().db;
		} catch (error) {
			logEvent('error', 'firebase_admin_unavailable_for_webhook', {
				request_id: responseRequestId(res),
				error,
			});
			sendError(res, new HttpError(503, 'Webhook temporariamente indisponível.', 'WEBHOOK_UNAVAILABLE'));
			return;
		}
		const orderRef = db.collection('orders').doc(event.referenceId);
		const eventHash = createHash('sha256').update(rawBody, 'utf8').digest('hex');
		const eventRef = orderRef.collection('pagbankEvents').doc(eventHash);
		let duplicate = false;
		let applied = false;
    let couponPaid = false;

		await db.runTransaction(async transaction => {
			const orderSnapshot = await transaction.get(orderRef);
			const eventSnapshot = await transaction.get(eventRef);
			if (!orderSnapshot.exists) throw new HttpError(404, 'Pedido não encontrado.');
			if (eventSnapshot.exists) {
				duplicate = true;
				return;
			}

			const currentOrder = orderSnapshot.data() as PlainRecord;
			const validationError = validatePagBankWebhookEvent(event, currentOrder);
			if (validationError) {
				logEvent('warn', 'pagbank_webhook_rejected', {
					request_id: responseRequestId(res),
					order_id: event.referenceId,
					reason: validationError,
				});
				throw new HttpError(422, 'A notificação não corresponde aos dados do pedido.');
			}

			const transition = paymentEventTransition(currentOrder, event);
			applied = transition !== null;
			const buyerFeeCents = pagBankBuyerFeeCents(event, currentOrder);
			transaction.create(eventRef, {
				providerId: event.providerId,
				...(event.chargeId ? { chargeId: event.chargeId } : {}),
				providerStatus: event.providerStatus,
				...(event.paymentStatus ? { paymentStatus: event.paymentStatus } : {}),
				...(event.amountCents !== null ? { amountCents: event.amountCents } : {}),
				...(event.refundedCents != null ? { refundedCents: event.refundedCents } : {}),
				...(event.currency ? { currency: event.currency } : {}),
				...(event.paymentMethod ? { paymentMethod: event.paymentMethod } : {}),
				...(buyerFeeCents !== null ? { buyerFeeCents } : {}),
				kind: event.kind,
				applied,
				receivedAt: new Date().toISOString(),
			});

			if (!transition) return;
			const update = paymentUpdateFromEvent(currentOrder, event, new Date().toISOString(), transition);
      couponPaid = Boolean(currentOrder.cupom && transition.paymentStatus === 'pago');
			transaction.set(orderRef, update, { merge: true });
		queueOrderStatusEmail(transaction, db, event.referenceId, currentOrder, update);
		});

    if (couponPaid) await settleCoupon(db, event.referenceId, 'paid').catch(error => {
      logEvent('error', 'coupon_settlement_failed', { order_id: event.referenceId, error });
    });
		if (applied) await sendLatestOrderEmail(db, getAdminServices().auth, event.referenceId).catch(() => undefined);
		const webhookResponseBody = { received: true, duplicate, applied };
		try {
			const webhookUrl = `${getPublicAppUrl(req)}/api/webhook/pagbank`;
			const captured = await savePagBankWebhookEvidence(db, {
				orderId: event.referenceId,
				eventHash,
				requestUrl: webhookUrl,
				contentType: req.get('content-type') || 'application/json',
				requestBody: payload,
				requestReceivedAt: webhookRequestReceivedAt,
				responseStatus: 200,
				responseBody: webhookResponseBody,
				responseSentAt: new Date().toISOString(),
				verification: ecdsaVerified ? 'ecdsa' : 'signature',
				authenticityHeaderPresent: Boolean(authenticityToken),
        payloadSignaturePresent: ecdsaVerified,
			});
			if (captured) {
				logEvent('info', 'pagbank_homologation_webhook_captured', {
					request_id: responseRequestId(res),
					order_id: event.referenceId,
					provider_id: event.providerId,
					provider_status: event.providerStatus,
				});
			}
		} catch (captureError) {
			logEvent('error', 'pagbank_homologation_capture_failed', {
				request_id: responseRequestId(res),
				order_id: event.referenceId,
				stage: 'webhook',
				error: captureError,
			});
		}
		res.status(200).json(webhookResponseBody);
	} catch (error) {
		if (error instanceof SyntaxError) {
			sendError(res, new HttpError(400, 'Notificação inválida.', 'INVALID_WEBHOOK_JSON'));
			return;
		}
		if (error instanceof HttpError) {
			sendError(res, error);
			return;
		}
		logEvent('error', 'pagbank_webhook_processing_failed', {
			request_id: responseRequestId(res),
			error,
		});
		sendError(res, new HttpError(500, 'Erro ao processar notificação.', 'WEBHOOK_PROCESSING_FAILED'));
	}
});

app.post('/api/account/delete', requireAppCheck, async (req, res) => {
  try {
    const user = await requireFirebaseUser(req), { db, auth } = getAdminServices();
    enforceRateLimit(`account-delete:${user.uid}`, 5, 60_000);
    await enforceDistributedRateLimit(db, `account-delete:${user.uid}`, 10, 60_000);
    res.set('Cache-Control', 'private, no-store');
    await withStaffManagementLock(() => closeCustomerAccount({
      db,
      getAccount: uid => auth.getUser(uid),
      hasTeamAccess: async uid => {
        const [adminRecords, staffRecords] = await Promise.all([
          Promise.all(createAdminAccessBackend().stores.map(store => store.read(uid))),
          Promise.all(createStaffBackend().stores.map(store => store.readAccess(uid))),
        ]);
        return adminRecords.some(record => record?.enabled) || staffRecords.some(record => record?.enabled);
      },
      deleteAuth: uid => auth.deleteUser(uid),
    }, user, req.body));
    res.json({ deleted: true });
  } catch (error) {
    sendError(res, error instanceof OperationsError ? new HttpError(error.status, error.message) : error);
  }
});

const customerRouters = createCustomerAccountRouters({ db: () => getAdminServices().db, user: requireFirebaseUser, limit: enforceRateLimit });
app.use('/api/account', requireAppCheck, customerRouters.account);
app.use('/api/products', requireAppCheck, customerRouters.products);

const emailRouters = createEmailRouters({ services: getAdminServices, user: requireFirebaseUser, manage: req => requirePermissionUser(req, 'emails.manage'), appCheck: requireAppCheck, limit: enforceRateLimit });
app.use('/api/email', emailRouters.customer);
app.use('/api/admin/email', emailRouters.admin);
app.get('/api/internal/email-dispatch', async (req, res) => {
  try { if (!cronAuthorized(req.get('authorization'))) throw new HttpError(401, 'Não autorizado.'); const { db, auth } = getAdminServices(); res.json(await dispatchCustomerEmails(db, auth)); }
  catch (error) { sendError(res, error); }
});

async function requireWorkActor(req:express.Request):Promise<WorkActor> {
 const user=await requireFirebaseUser(req),{db}=getAdminServices(),admin=await userIsAdmin(user,db),permissions=admin?[]:await userStaffPermissions(user);
 if(!admin&&!permissions.length)throw new HttpError(403,'Sua conta não possui acesso à equipe.');
 return {...user,admin,permissions};
}
const staffDocumentRouters=createStaffDocumentRouters({services:getAdminServices,authorize:requireWorkActor,origin:req=>getPublicAppUrl(req),limit:enforceRateLimit});
app.use('/api/admin/documents',requireAppCheck,staffDocumentRouters.admin);
app.use('/api/admin/pdf-library',requireAppCheck,createStaffPdfLibraryRouter({services:getAdminServices,authorize:requireWorkActor,origin:req=>getPublicAppUrl(req),limit:enforceRateLimit}));
// Desktop agents use a revocable, station-scoped secret. They do not receive Firebase credentials.
app.use('/api/print-agent',workshopPrintAgentRouter({db:()=>getAdminServices().db,bucket:()=>getAdminServices().bucket,limit:enforceRateLimit}));
// Explicitly shared documents use a short-lived, revocable bearer link, including outside signed-in sessions.
app.use('/api/documents/shared',staffDocumentRouters.shared);
app.use('/api/admin/work',requireAppCheck,createWorkRouter({db:()=>getAdminServices().db,authorize:requireWorkActor,limit:enforceRateLimit}));

app.use('/api/admin/sales', requireAppCheck, createSalesAdminRouter({
  services: getAdminServices,
  authorize: async (req, permission) => {
    const user = await requirePermissionUser(req, permission);
    enforceRateLimit(`sales-admin:${user.uid}`, 120, 60_000);
    return user;
  },
}));

app.use('/api/admin/catalog', requireAppCheck, createCatalogManagementRouter({ services: getAdminServices, authorize: async req => {
  const user = await requireFirebaseUser(req), { db } = getAdminServices(), admin = await userIsAdmin(user, db);
  enforceRateLimit(`catalog:${user.uid}`, 120, 60_000);
  await enforceDistributedRateLimit(db, `catalog:${user.uid}`, 240, 60_000);
  return { ...user, admin, permissions: admin ? [] : await userStaffPermissions(user), claims: user };
} }));

app.post('/api/admin/activity/artwork', requireAppCheck, async (req, res) => {
  try {
    const user = await requirePermissionUser(req, 'orders.artwork'), { db } = getAdminServices();
    enforceRateLimit(`artwork-export:${user.uid}`, 30, 60000);
    const { orderId, itemId, format } = req.body || {};
    if (typeof orderId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(orderId) || typeof itemId !== 'string' || !/^[A-Za-z0-9_-]{1,150}$/.test(itemId) || !['jpg', 'pdf'].includes(format)) throw new HttpError(422, 'Exportação inválida.');
    const order = (await db.collection('orders').doc(orderId).get()).data();
    if (!orderItems(order?.itens || []).some((item: any) => item.id === itemId && isOrderPersonalizationModelPath(item.modeloPath, order.userId, orderId))) throw new HttpError(404, 'Arte não encontrada.');
    await recordStaffActivity(db, user, 'artwork.exported', orderId);
    res.json({ recorded: true });
  } catch (error) { sendError(res, error); }
});

app.post('/api/admin/activity/orders', requireAppCheck, async (req, res) => {
  try {
    const user = await requirePermissionUser(req, 'orders.read'), { db } = getAdminServices();
    enforceRateLimit(`order-activity:${user.uid}`, 30, 60000);
    const id = req.body?.orderId;
    if (id !== undefined && (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id))) throw new HttpError(422, 'Pedido inválido.');
    // Log an actual server-side consultation, never an arbitrary event supplied by a client.
    const snapshot = id ? await db.collection('orders').doc(id).get() : await db.collection('orders').limit(1).get();
    if (id && !(snapshot as any).exists) throw new HttpError(404, 'Pedido não encontrado.');
    await recordStaffActivity(db, user, id ? 'order.viewed' : 'orders.consulted', id || 'orders');
    res.json({ recorded: true });
  } catch (error) { sendError(res, error); }
});

app.use('/api/admin/operations', requireAppCheck, createOperationsRouter({ authorize: async req => { const actor = await requireWorkActor(req); if (!actor.admin && !actor.permissions?.some(p => ['operations.manage', 'operations.self'].includes(p))) throw new HttpError(403, 'Sua função não permite consultar produtividade.'); return actor; }, services: getAdminServices }));

app.use('/api', (_req, res) => {
	sendError(res, new HttpError(404, 'Rota da API não encontrada.', 'API_ROUTE_NOT_FOUND'));
});

app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
	if (res.headersSent) {
		next(error);
		return;
	}

	const parserError = error as { status?: unknown; type?: unknown };
	if (parserError.status === 413 || parserError.type === 'entity.too.large') {
		sendError(res, new HttpError(413, 'O corpo da requisição excede o limite permitido.', 'PAYLOAD_TOO_LARGE'));
		return;
	}
	if (error instanceof SyntaxError && parserError.type === 'entity.parse.failed') {
		sendError(res, new HttpError(400, 'O corpo da requisição contém JSON inválido.', 'INVALID_JSON'));
		return;
	}
	if (error instanceof HttpError) {
		sendError(res, error);
		return;
	}

	sendError(res, error);
});


export default app;
