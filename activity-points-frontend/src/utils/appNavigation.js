import { overlayEntryCount, suppressOverlayBack } from '../hooks/useBackClose';

// Shared rules for how the Android/browser Back button should behave.
//
//  • The bottom-nav tabs are "root" screens. Switching between them must NOT
//    stack history entries, otherwise Back walks through every tab you
//    visited instead of leaving the app.
//  • Leaving a root screen with Back asks "Exit app?" (see ExitGuard.jsx).
//  • Pages opened on top of a tab (Profile, Help & Support, a student's
//    details, …) are pushed normally, so Back returns to the tab.

export const ROOT_PATHS = new Set([
  '/student',
  '/student/upload-certificate',
  '/student/certificates',
  '/tutor/dashboard',
  '/tutor/dashboard/students',
  '/tutor/dashboard/upload',
  '/tutor/dashboard/pending',
  '/tutor/dashboard/approved',
  '/admin',
]);

export function isRootPath(pathname = '') {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return ROOT_PATHS.has(p);
}

export function hasSession() {
  try {
    return Boolean(
      localStorage.getItem('token') ||
      localStorage.getItem('tutorToken') ||
      localStorage.getItem('adminToken')
    );
  } catch {
    return false;
  }
}

// Mutable navigation bookkeeping, owned by ExitGuard.
export const navState = {
  rearm: null,         // set by ExitGuard: leave the "press back again" window
  pendingLogin: false, // rewind to the first entry, then show the login page
  guardIdx: null,   // history index of the entry that sits directly above the base entry
  pendingTab: null, // tab to replace-navigate to once a rewind finishes
};

function currentIdx() {
  const idx = window.history.state?.idx;
  return typeof idx === 'number' ? idx : 0;
}

/**
 * Go to a root tab without leaving extra history entries behind.
 * From a root tab this simply replaces the current entry. From a page that
 * was pushed on top of a tab (e.g. Profile) it first rewinds to the base
 * entry, then replaces it, so one Back press still reaches the exit prompt.
 */
export function goToTab(navigate, path) {
  // If we're inside the "press back again to exit" window, restore the
  // guard entry first so the switch below lands on top of it.
  if (navState.rearm) navState.rearm();
  const cur = currentIdx();
  if (navState.guardIdx != null && cur > navState.guardIdx) {
    navState.pendingTab = path;
    window.history.go(navState.guardIdx - cur);
  } else {
    // Only carry the guard tag when a guard entry exists to carry it;
    // otherwise ExitGuard will add the guard entry itself.
    navigate(path, {
      replace: true,
      state: navState.guardIdx != null ? { exitGuard: true } : undefined,
    });
  }
}

/**
 * Sign-out navigation. Rewinds the whole history stack to its first entry
 * and shows the login page there, so Back on the login page leaves the app
 * immediately instead of walking through every screen visited before.
 */
export function resetToLogin(navigate) {
  const steps = currentIdx() + overlayEntryCount();
  navState.guardIdx = null;
  navState.pendingTab = null;
  if (steps > 0) {
    navState.pendingLogin = true;
    suppressOverlayBack(true);
    // Safety net: never leave overlay clean-up disabled.
    setTimeout(() => suppressOverlayBack(false), 1500);
    window.history.go(-steps);
  } else {
    navigate('/', { replace: true });
  }
}

/** Same as resetToLogin, for code outside React (axios 401 handlers). */
export function hardResetToLogin(path = '/') {
  const idx = currentIdx();
  const go = () => window.location.replace(path);
  if (idx > 0) {
    window.addEventListener('popstate', go, { once: true });
    window.history.go(-idx);
    setTimeout(go, 800);
  } else {
    go();
  }
}
