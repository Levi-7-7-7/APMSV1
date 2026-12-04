import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { suppressOverlayBack } from '../hooks/useBackClose';
import { isRootPath, hasSession, navState } from '../utils/appNavigation';

const EXIT_WINDOW_MS = 2500;

/**
 * Native-app style Back behaviour (render once, inside <BrowserRouter>).
 *
 * A web page cannot close an installed app by itself — only the system Back
 * gesture can, once there is no history left. So this works like most
 * Android apps:
 *
 *  1. On a root screen (a bottom-nav tab or the admin panel) Back shows
 *     "Press back again to exit" instead of going to the previous screen.
 *  2. For a couple of seconds the history is left empty, so a second Back
 *     press falls off the stack and the system closes the app. The session
 *     token is untouched — the user stays signed in.
 *  3. If nothing is pressed, the guard is put back and the cycle repeats.
 */
export default function ExitGuard() {
  const location = useLocation();
  const navType = useNavigationType();
  const navigate = useNavigate();
  // useNavigate()'s identity changes on every route change, so timers and
  // callbacks read it through a ref (otherwise the timer below got cleared
  // by the very navigation that started it).
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  const [showHint, setShowHint] = useState(false);
  const handledKey = useRef(null);
  const initialized = useRef(false);
  const lastRoot = useRef(null);

  const waiting = useRef(false);        // inside the "press back again" window
  const waitingReplace = useRef(false); // we just replaced the base entry
  const waitingKey = useRef(null);
  const waitTimer = useRef(null);

  const endWait = useCallback((repush) => {
    clearTimeout(waitTimer.current);
    waitTimer.current = null;
    if (!waiting.current) return;
    waiting.current = false;
    waitingReplace.current = false;
    waitingKey.current = null;
    setShowHint(false);
    if (repush && lastRoot.current) {
      // Put the guard back above the base entry.
      navState.guardIdx = (typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0) + 1;
      navigateRef.current(lastRoot.current, { state: { exitGuard: true } });
    }
  }, []);

  // Lets goToTab() leave the waiting window before it switches tabs.
  useEffect(() => {
    navState.rearm = () => endWait(true);
    return () => { navState.rearm = null; clearTimeout(waitTimer.current); };
  }, [endWait]);

  useEffect(() => {
    // Sign-out rewind finished → show the login page on the first entry.
    if (navState.pendingLogin) {
      navState.pendingLogin = false;
      suppressOverlayBack(false);
      endWait(false);
      handledKey.current = null;
      initialized.current = false;
      lastRoot.current = null;
      navigate('/', { replace: true });
      return;
    }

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

    // Our own replace of the base entry while waiting for the second Back.
    if (waiting.current && waitingReplace.current) {
      waitingReplace.current = false;
      waitingKey.current = location.key;
      return;
    }
    if (waiting.current && waitingKey.current !== location.key) {
      // The user did something else during the window — leave wait mode.
      endWait(false);
    }

    const path = location.pathname;
    const guarded = Boolean(location.state?.exitGuard);
    const idx = typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0;

    if (!isRootPath(path) || !hasSession()) {
      if (path === '/') {
        navState.guardIdx = null;
        initialized.current = false;
        lastRoot.current = null;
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
        // Back was pressed on a root screen → wait for a second press.
        // The base entry now has nothing below it, so that second press
        // closes the app. Meanwhile show the tab the user was really on.
        navState.guardIdx = idx + 1;
        waiting.current = true;
        setShowHint(true);
        const target = lastRoot.current || path + location.search;
        if (target !== path + location.search) {
          waitingReplace.current = true;
          navigate(target, { replace: true });
        } else {
          waitingKey.current = location.key;
        }
        clearTimeout(waitTimer.current);
        waitTimer.current = setTimeout(() => endWait(true), EXIT_WINDOW_MS);
        return;
      }
      initialized.current = true;
      pushGuard();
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
  }, [location, navType, navigate, endWait]);

  if (!showHint) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: 'calc(88px + env(safe-area-inset-bottom, 0px))',
        zIndex: 3000,
        padding: '0.65rem 1.1rem',
        borderRadius: 999,
        background: 'rgba(30, 41, 59, 0.94)',
        color: '#fff',
        fontSize: '0.88rem',
        fontWeight: 500,
        boxShadow: '0 6px 20px rgba(0,0,0,0.25)',
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
      }}
    >
      Press back again to exit
    </div>
  );
}
