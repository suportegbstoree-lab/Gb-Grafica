// Google accounts retain their existing authorization behavior. Password sign-ins
// must prove ownership of the email before accessing authenticated data.
export function requiresVerifiedEmail(claims: { email_verified?: unknown; firebase?: { sign_in_provider?: unknown } }): boolean {
  return claims.firebase?.sign_in_provider === 'password' && claims.email_verified !== true;
}

export function authenticationError(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  switch (code) {
    case 'auth/same-email': return 'Informe um e-mail diferente do atual.';
    case 'auth/invalid-full-name': return 'Informe seu nome completo.';
    case 'auth/user-mismatch': return 'Use a mesma conta autenticada para confirmar sua identidade.';
    case 'auth/invalid-email': return 'Informe um e-mail válido.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/user-disabled': return 'E-mail ou senha inválidos. Confira os dados ou recupere sua senha.';
    case 'auth/email-already-in-use':
    case 'auth/account-exists-with-different-credential': return 'Não foi possível usar estas credenciais. Entre com o método que já utiliza ou recupere sua senha.';
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements': return 'A senha não atende aos requisitos de segurança.';
    case 'auth/too-many-requests': return 'Muitas tentativas. Aguarde um pouco antes de tentar novamente.';
    case 'auth/network-request-failed': return 'Não foi possível conectar. Confira sua internet e tente novamente.';
    case 'auth/popup-blocked': return 'O navegador bloqueou o login. Permita pop-ups para este site e tente novamente.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request': return '';
    case 'auth/operation-not-allowed': return 'Este método de acesso ainda não está disponível.';
    case 'auth/unauthorized-domain': return 'Este domínio ainda não está autorizado para autenticação.';
    case 'auth/requires-recent-login': return 'Por segurança, confirme sua identidade novamente.';
    default: return 'Não foi possível concluir a operação. Tente novamente.';
  }
}
