import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import ConfirmDialog from './ConfirmDialog';
import { suppressOverlayBack } from '../hooks/useBackClose';
import { isRootPath, hasSession, navState } from '../utils/appNavigation';

/**
 * Native-app style Back behaviour (render once, inside <BrowserRouter>).
 *
 * On a root screen (a bottom-nav tab, or the admin panel) a "guard" history
 * entry is parked above the base entry. Pressing Back on that screen lands
 * on the base entry instead of leaving; we notice, put the guard back and
 * ask "Exit app?". Confirming closes the app WITHOUT logging out — the
 * session token is untouched, so reopening the app returns to where the
 * user was.
 */
export default function ExitGuard() {
  const location = useLocation();
  const navType = useNavigationType();
  const navigate = useNavigate();
  const [exitOpen, setExitOpen] = useState(false);
  const handledKey = useRef(null);
  const initialized = useRef(false);
  const exiting = useRef(false);
  const lastRoot = useRef(null);

  useEffect(() => {
    if (exiting.current) return;

    // A rewind started by goToTab() has finished: swap in the wanted tab.
    // (Checked before the per-key de-dupe because the entry we rewound to
    // was already seen once.)
    if (navState.pendingTab) {
      const target = navState.pendingTab;
      navState.pendingTab = null;
      handledKey.current = null;
      navigate(target, { replace: true, state: { exitGuard: true } });
      return;
    }

    if (handledKey.current === location.key) return;
    handledKey.current = location.key;

    const path = location.pathname;
    const guarded = Boolean(location.state?.exitGuard);
    const idx = typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0;

    if (!isRootPath(path) || !hasSession()) {
      if (path === '/') {
        navState.guardIdx = null;
        initialized.current = false;
      }
      return;
    }

    const pushGuard = (target = path + location.search) => {
      navState.guardIdx = idx + 1;
      navigate(target, { state: { exitGuard: true } });
    };

    if (guarded) {
      navState.guardIdx = idx;
      initialized.current = true;
      lastRoot.current = path + location.search;
      return;
    }

    // From here: a root screen without the guard tag.
    if (navType === 'POP') {
      if (initialized.current) {
        // Back was pressed on the root screen → ask before leaving.
        setExitOpen(true);
      }
      initialized.current = true;
      // Put the user back on the tab they were actually on, not on the
      // (older) tab the base entry happens to point at.
      pushGuard(lastRoot.current || path + location.search);
      return;
    }

    initialized.current = true;

    if (navState.guardIdx != null && idx > navState.guardIdx) {
      // Something pushed a root screen on top of the stack (e.g. a "back"
      // button that calls navigate('/student')). Collapse it back onto the
      // guard entry so Back doesn't walk through old tabs.
      navState.pendingTab = path + location.search;
      window.history.go(navState.guardIdx - idx);
      return;
    }

    if (navState.guardIdx != null && idx === navState.guardIdx) {
      // The guard entry itself was replaced (tab switch) — re-tag it.
      navigate(path + location.search, { replace: true, state: { exitGuard: true } });
      return;
    }

    // Fresh base entry (first load, or right after login).
    pushGuard();
  }, [location, navType, navigate]);

  const cancelExit = useCallback(() => setExitOpen(false), []);

  const confirmExit = useCallback(() => {
    exiting.current = true;
    suppressOverlayBack(true);
    setExitOpen(false);

    // Rewind to the very first history entry, then step back once more.
    // In an installed app (standalone PWA) there is nothing before that
    // entry, so the system closes the app; in a normal browser tab it goes
    // to the previous page. Nothing is cleared — the user stays logged in.
    const idx = typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0;
    const steps = idx + 1; // +1 for the dialog's own overlay entry
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.removeEventListener('popstate', finish);
      window.history.back();
    };
    window.addEventListener('popstate', finish);
    window.history.go(-steps);
    setTimeout(finish, 700);
  }, []);

  return (
    <ConfirmDialog
      open={exitOpen}
      title="Exit app?"
      message="Do you want to close the app? You'll stay signed in."
      confirmLabel="Exit"
      cancelLabel="Stay"
      variant="primary"
      icon={<LogOut size={24} />}
      onConfirm={confirmExit}
      onCancel={cancelExit}
    />
  );
}
