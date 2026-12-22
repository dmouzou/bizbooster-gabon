/**
 * Verrous d'état indiquant qu'un flux sensible par SMS est activement en cours :
 * - registrationInProgress : inscription étape 3 (après signInWithCustomToken et avant création de users/{uid})
 * - passwordResetInProgress : réinitialisation mot de passe étape 4 (après signInWithCustomToken et avant updatePassword + signOut)
 *
 * Synchronisés entre onglets via localStorage (avec TTL de 15 minutes et identifiant d'onglet)
 * afin d'empêcher qu'un autre onglet ouvert n'appelle signOut() en plein milieu d'une inscription
 * ou n'expose la session pendant l'étape 4 d'une réinitialisation de mot de passe (SEC-05).
 */
const REG_LOCK_KEY = 'bizbooster_reg_lock_until';
const RESET_LOCK_KEY = 'bizbooster_reset_lock_until';
const RESET_PENDING_SESSION_KEY = 'bizbooster_pwd_reset_pending';
const LOCK_TTL_MS = 15 * 60 * 1000;

let registrationInProgress = false;
let passwordResetInProgress = false;

function readActiveCrossTabLock(key: string): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(key);
    if (!raw) return false;
    const expiresAt = Number(raw);
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) {
      localStorage.removeItem(key);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function writeCrossTabLock(key: string, active: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (active) {
      localStorage.setItem(key, String(Date.now() + LOCK_TTL_MS));
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export function setRegistrationInProgress(active: boolean): void {
  registrationInProgress = active;
  writeCrossTabLock(REG_LOCK_KEY, active);
}

export function isRegistrationInProgress(): boolean {
  return registrationInProgress || readActiveCrossTabLock(REG_LOCK_KEY);
}

export function setPasswordResetInProgress(active: boolean): void {
  passwordResetInProgress = active;
  writeCrossTabLock(RESET_LOCK_KEY, active);
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (active) {
      sessionStorage.setItem(RESET_PENDING_SESSION_KEY, '1');
    } else {
      sessionStorage.removeItem(RESET_PENDING_SESSION_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function isPasswordResetInProgress(): boolean {
  return passwordResetInProgress || readActiveCrossTabLock(RESET_LOCK_KEY);
}

export function consumeInterruptedPasswordResetFlag(): boolean {
  try {
    if (typeof sessionStorage === 'undefined') return false;
    const val = sessionStorage.getItem(RESET_PENDING_SESSION_KEY);
    if (val === '1') {
      sessionStorage.removeItem(RESET_PENDING_SESSION_KEY);
      // Nettoie aussi le verrou cross-tab car l'onglet initiateur a été rechargé
      writeCrossTabLock(RESET_LOCK_KEY, false);
      passwordResetInProgress = false;
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}
