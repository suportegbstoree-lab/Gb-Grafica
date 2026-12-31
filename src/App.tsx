import { CORPORATE_DOMAIN } from './lib/corporateStaff';
import { activateCorporateStaffSession } from './services/staffService';
import AccountNameSetup from './components/AccountNameSetup';
import { needsAccountName } from './lib/firebaseEmailAuthentication';
import AccountVerification from './components/AccountVerification';
import { ACCOUNT_ACTIVATION_PATH } from './lib/accountActivation';
import { prepareEmailSession } from './services/emailService';
import { catalogPersistence } from './services/catalogManagementService';
import { mayEnterPanel } from './lib/panelAccess';
import PanelAccessGate from './components/PanelAccessGate';
import { LOADING_STAFF_ACCESS, type StaffAccessState, observeStaffAccess } from './services/staffAccessClient';
import type { StaffPermission } from './lib/staffAccess';
import { observeAdminAccess } from './services/adminAccessClient';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { BrowserRouter as Router, Route, Routes } from 'react-router-dom';
import Home from './pages/Home';
import { StoreThemeProvider } from './components/StoreTheme';
import { Anuncio, SiteConfig, CartItem, Order, Category, Promocao } from './types';
import { INITIAL_CONFIG } from './constants';
import {
  db, auth, onIdTokenChanged, onSnapshot, collection, query, orderBy, where, doc, getDoc, setDoc, FirebaseUser, handleFirestoreError, OperationType
} from './firebase';
import { LEGAL_ROUTES, type LegalDocumentId } from './lib/legal';
import { DEFAULT_LOGO_URL, resolvePublicImage } from './lib/seo';
import { normalizeTextCustomization } from './lib/textCustomization';
import PersonalizationFontLoader from './components/PersonalizationFontLoader';

const AccountActivation = lazy(() => import('./pages/AccountActivation'));
const Admin = lazy(() => import('./pages/Admin'));
const LegalPage = lazy(() => import('./pages/LegalPage'));
const NotFound = lazy(() => import('./pages/NotFound'));

function restoreCart(): CartItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem('gb_cart') || '[]');
    if (!Array.isArray(parsed)) return [];

    return parsed.flatMap((item): CartItem[] => {
      if (
        typeof item !== 'object' || item === null ||
        typeof item.id !== 'string' ||
        typeof item.productId !== 'string' ||
        typeof item.nome !== 'string' ||
        typeof item.preco !== 'string' ||
        !Number.isInteger(item.quantidade) || item.quantidade <= 0
      ) return [];

      const personalizacaoTexto = normalizeTextCustomization(item.personalizacaoTexto);
      return [{
        ...item,
        ...(personalizacaoTexto ? { personalizacaoTexto } : { personalizacaoTexto: undefined }),
      } as CartItem];
    });
  } catch {
    localStorage.removeItem('gb_cart');
    return [];
  }
}

function LoadingScreen() {
  return (
    <div className="min-h-screen bg-[#060606] flex items-center justify-center" role="status">
      <div className="text-[#ff4d79] animate-pulse font-bold">Carregando...</div>
    </div>
  );
}

function LegalRoute({ documentId, config }: { documentId: LegalDocumentId; config: SiteConfig }) {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <LegalPage documentId={documentId} config={config} />
    </Suspense>
  );
}

export default function App() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [verificationUser, setVerificationUser] = useState<FirebaseUser | null>(null);
  const [nameUser, setNameUser] = useState<FirebaseUser | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [staffPermissions, setStaffPermissions] = useState<StaffPermission[]>([]);
  const [staffAccessState, setStaffAccessState] = useState<StaffAccessState>(LOADING_STAFF_ACCESS);
  const canReadOrders = isAdmin || staffPermissions.includes('orders.read');
  const canAccessPanel = mayEnterPanel(isAdmin, staffPermissions);
  const [isAuthReady, setIsAuthReady] = useState(false);

  const [products, setProducts] = useState<Anuncio[]>([]);
  const [productsReady, setProductsReady] = useState(false);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [config, setConfig] = useState<SiteConfig>(INITIAL_CONFIG);
  const [configExists, setConfigExists] = useState<boolean | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [promotions, setPromotions] = useState<Promocao[]>([]);
  const [cart, setCart] = useState<CartItem[]>(restoreCart);
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersReady, setOrdersReady] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const previousUserId = useRef<string | null>(null);
  const ordersGeneration = useRef(0);

  // Authorization is observed independently from the cached ID token.
  useEffect(() => {
    let stopAuthorization = () => {};
    let stopStaffAuthorization = () => {};
    let generation = 0;
    let currentUid: string | null = null;
    let adminAllowed = false;
    let staffOrdersAllowed = false;
    let activationUid: string | null = null;
    const unsubscribe = onIdTokenChanged(auth, (sessionUser) => {
      const pendingVerification = sessionUser && !sessionUser.emailVerified &&
        sessionUser.providerData.some(provider => provider.providerId === 'password') ? sessionUser : null;
      setVerificationUser(pendingVerification);
      const pendingName = !pendingVerification && sessionUser && needsAccountName(sessionUser) ? sessionUser : null;
      setNameUser(pendingName);
      const firebaseUser = pendingVerification || pendingName ? null : sessionUser;
      const current = ++generation;
      stopAuthorization(); stopStaffAuthorization();
      setUser(firebaseUser);
      if (firebaseUser) void prepareEmailSession(firebaseUser).catch(() => console.warn('[Email] A preparação dos avisos está indisponível.'));
      if (!firebaseUser) activationUid = null;
      if (firebaseUser?.emailVerified && firebaseUser.email?.toLowerCase().endsWith('@' + CORPORATE_DOMAIN) && activationUid !== firebaseUser.uid) {
        activationUid = firebaseUser.uid;
        void activateCorporateStaffSession(firebaseUser).then(async activated => {
          if (activated && auth.currentUser?.uid === firebaseUser.uid) {
            // A grant rotates claims and may revoke the original session. In that
            // case Firebase requests a new sign-in; invite mail explains this.
            await firebaseUser.getIdToken(true);
          }
        }).catch(() => console.warn('[GB Access] Não foi possível atualizar o convite nesta sessão. Entre novamente.'));
      }
      if ((firebaseUser?.uid || null) !== currentUid) {
        currentUid = firebaseUser?.uid || null;
        adminAllowed = false; staffOrdersAllowed = false;
        setIsAdmin(false); setStaffPermissions([]); setStaffAccessState(LOADING_STAFF_ACCESS);
        setIsAuthReady(false);
        ordersGeneration.current++;
        setOrders([]);
      }
      if (!firebaseUser) { setIsAdmin(false); setIsAuthReady(true); setStaffAccessState({ ready: true, assigned: false, issue: null }); return; }
      stopAuthorization = observeAdminAccess(firebaseUser, {
        watchProfile: (uid, next, error) => onSnapshot(doc(db, 'users', uid), { includeMetadataChanges: true }, snapshot => { if (!snapshot.metadata.fromCache) next(snapshot.data()); }, error),
        watchAccess: (uid, next, error) => onSnapshot(doc(db, '_adminAccess', uid), { includeMetadataChanges: true }, snapshot => { if (!snapshot.metadata.fromCache) next(snapshot.data()); }, error),
        changed: allowed => {
          if (current !== generation) return;
          if (adminAllowed && !allowed) { ordersGeneration.current++; setOrders([]); }
          adminAllowed = allowed;
          setIsAdmin(allowed);
          setIsAuthReady(true);
        },
      });
      stopStaffAuthorization = observeStaffAccess(firebaseUser, {
        watchAccess: (uid, next, error) => onSnapshot(doc(db, '_staffAccess', uid), { includeMetadataChanges: true }, snapshot => { if (!snapshot.metadata.fromCache) next(snapshot.data()); }, error),
        watchRole: (id, next, error) => onSnapshot(doc(db, '_staffRoles', id), { includeMetadataChanges: true }, snapshot => { if (!snapshot.metadata.fromCache) next(snapshot.data()); }, error),
        changed: (permissions, state) => {
          if (current !== generation) return;
          if (!adminAllowed && staffOrdersAllowed && !permissions.includes('orders.read')) { ordersGeneration.current++; setOrders([]); }
          staffOrdersAllowed = permissions.includes('orders.read');
          setStaffPermissions(permissions);
          setStaffAccessState(state);
        },
      });
      // Preserve basic profile creation; all administrative fields remain server-owned.
      void getDoc(doc(db, 'users', firebaseUser.uid)).then(async snapshot => {
        if (current !== generation) return;
        if (!snapshot.exists()) {
          await setDoc(doc(db, 'users', firebaseUser.uid), { uid: firebaseUser.uid, email: firebaseUser.email, role: 'user' });
        } else if (firebaseUser.emailVerified && firebaseUser.email && snapshot.data()?.email !== firebaseUser.email) {
          // The rules allow only the verified address in the current Firebase token.
          await setDoc(doc(db, 'users', firebaseUser.uid), { email: firebaseUser.email }, { merge: true });
        }
      }).catch(() => console.error('Não foi possível preparar o perfil do usuário.'));
    });
    return () => { generation++; stopAuthorization(); stopStaffAuthorization(); unsubscribe(); };
  }, []);

  // Firestore Listeners
  useEffect(() => {
    const unsubProducts = onSnapshot(query(collection(db, 'anuncios'), orderBy('nome')), (snapshot) => {
      setProducts(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Anuncio)));
      setProductsError(null);
      setProductsReady(true);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'anuncios');
      setProductsError('Não foi possível carregar os produtos agora. Tente atualizar a página.');
      setProductsReady(true);
    });

    const unsubCategories = onSnapshot(collection(db, 'categories'), (snapshot) => {
      const nextCategories = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Category));
      nextCategories.sort((first, second) => {
        const firstOrder = Number.isInteger(first.ordem) ? Number(first.ordem) : Number.MAX_SAFE_INTEGER;
        const secondOrder = Number.isInteger(second.ordem) ? Number(second.ordem) : Number.MAX_SAFE_INTEGER;
        return firstOrder - secondOrder || first.nome.localeCompare(second.nome, 'pt-BR');
      });
      setCategories(nextCategories);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'categories'));

    const unsubPromotions = onSnapshot(query(collection(db, 'promocoes'), orderBy('titulo')), (snapshot) => {
      setPromotions(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Promocao)));
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'promocoes'));

    const unsubConfig = onSnapshot(doc(db, 'config', 'main'), async (docSnap) => {
      setConfigExists(docSnap.exists());
      if (docSnap.exists()) {
        const data = docSnap.data() as Partial<SiteConfig>;
        setConfig({ ...INITIAL_CONFIG, ...data });
      }
    }, (error) => handleFirestoreError(error, OperationType.GET, 'config/main'));

    return () => {
      unsubProducts();
      unsubCategories();
      unsubPromotions();
      unsubConfig();
    };
  }, []);

  useEffect(() => {
    if (!isAdmin || configExists !== false) return;

    catalogPersistence.setDocument('config', 'main', INITIAL_CONFIG)
      .catch((error) => handleFirestoreError(error, OperationType.CREATE, 'config/main'));
  }, [configExists, isAdmin]);

  // Orders Listener (Only if logged in)
  useEffect(() => {
    const generation = ++ordersGeneration.current;
    if (!user) {
      setOrders([]);
      setOrdersReady(true);
      setOrdersError(null);
      return;
    }
    setOrdersReady(false);
    setOrdersError(null);
    const q = canReadOrders
      ? query(collection(db, 'orders'), orderBy('data', 'desc'))
      : query(collection(db, 'orders'), where('userId', '==', user.uid));

    const unsubscribe = onSnapshot(q, (snapshot) => {
      if (generation !== ordersGeneration.current) return;
      const nextOrders = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Order));
      nextOrders.sort((first, second) => {
        const firstDate = Date.parse(first.data) || 0;
        const secondDate = Date.parse(second.data) || 0;
        return secondDate - firstDate;
      });
      setOrders(nextOrders);
      setOrdersReady(true);
    }, (error) => {
      if (generation !== ordersGeneration.current) return;
      handleFirestoreError(error, OperationType.LIST, 'orders');
      setOrdersError('Não foi possível carregar os pedidos agora.');
      setOrdersReady(true);
    });

    return () => { if (generation === ordersGeneration.current) ordersGeneration.current++; unsubscribe(); };
  }, [user, canReadOrders]);

  // Sync Cart to LocalStorage
  useEffect(() => {
    localStorage.setItem('gb_cart', JSON.stringify(cart));
  }, [cart]);

  useEffect(() => {
    const nextUserId = user?.uid || null;
    if (previousUserId.current && previousUserId.current !== nextUserId) {
      setCart([]);
    }
    previousUserId.current = nextUserId;
  }, [user?.uid]);

  // Update favicon. Each public document controls its own page title.
  useEffect(() => {
    const faviconUrl = resolvePublicImage(config.logo_url || DEFAULT_LOGO_URL);

    let link = document.querySelector("link[rel~='icon']") as HTMLLinkElement;
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.getElementsByTagName('head')[0].appendChild(link);
    }
    link.href = faviconUrl;
  }, [config.logo_url]);

  const verificationGate = verificationUser ? <Fragment key={verificationUser.uid}><AccountVerification user={verificationUser} onVerified={() => window.location.reload()} /></Fragment> : nameUser ? <Fragment key={nameUser.uid}><AccountNameSetup user={nameUser} onComplete={() => window.location.replace('/minha-conta')} /></Fragment> : null;
  const storefront = verificationGate || (isAuthReady ? (
    <Home
      products={products}
      config={config}
      categories={categories}
      promotions={promotions}
      cart={cart}
      setCart={setCart}
      orders={orders.filter((order) => order.userId === user?.uid)}
      user={user}
      canAccessPanel={canAccessPanel}
      accountMayBeStaff={isAdmin || staffAccessState.assigned || !staffAccessState.ready}
      panelAccessNeedsCheck={staffAccessState.assigned && Boolean(staffAccessState.issue)}
      productsReady={productsReady}
      productsError={productsError}
      ordersReady={ordersReady}
      ordersError={ordersError}
    />
  ) : (
    <LoadingScreen />
  ));

  return (
    <Router>
      <StoreThemeProvider>
      <PersonalizationFontLoader fonts={config.fontes_personalizacao || []} />
      <Routes>
        <Route path={ACCOUNT_ACTIVATION_PATH} element={<Suspense fallback={<LoadingScreen />}><AccountActivation /></Suspense>} />
        <Route path="/" element={storefront} />
        <Route path="/categoria/:categoryId" element={storefront} />
        <Route path="/destaques" element={storefront} />
        <Route path="/promocoes" element={storefront} />
        <Route path="/lancamentos" element={storefront} />
        <Route path="/pacotes" element={storefront} />
        <Route path="/produto/:productId" element={storefront} />
        <Route path="/minha-conta" element={storefront} />
        <Route
          path="/admin/*"
          element={
            verificationGate || <PanelAccessGate user={user} ready={isAuthReady && (isAdmin || staffAccessState.ready)} allowed={canAccessPanel} issue={staffAccessState.issue} diagnostic={staffAccessState.diagnostic}>
              <Suspense fallback={<LoadingScreen />}>
                <Admin
                  pdfStorageOwner={user?.uid}
                  fullAdmin={isAdmin}
                  permissions={staffPermissions}
                  products={products}
                  config={config}
                  categories={categories}
                  orders={canReadOrders ? orders : []}
                  ordersReady={canReadOrders ? ordersReady : true}
                  ordersError={canReadOrders ? ordersError : null}
                  promotions={promotions}
                />
              </Suspense>
            </PanelAccessGate>
          }
        />
        <Route path={LEGAL_ROUTES.about} element={<LegalRoute documentId="about" config={config} />} />
        <Route path={LEGAL_ROUTES.privacy} element={<LegalRoute documentId="privacy" config={config} />} />
        <Route path={LEGAL_ROUTES.terms} element={<LegalRoute documentId="terms" config={config} />} />
        <Route path={LEGAL_ROUTES.exchanges} element={<LegalRoute documentId="exchanges" config={config} />} />
        <Route path={LEGAL_ROUTES.production} element={<LegalRoute documentId="production" config={config} />} />
        <Route path={LEGAL_ROUTES.artwork} element={<LegalRoute documentId="artwork" config={config} />} />
        <Route path={LEGAL_ROUTES.lgpd} element={<LegalRoute documentId="lgpd" config={config} />} />
        <Route path="*" element={<Suspense fallback={<LoadingScreen />}><NotFound /></Suspense>} />
      </Routes>
      </StoreThemeProvider>
    </Router>
  );
}
