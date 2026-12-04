import { useEffect, useRef } from 'react';

/**
 * Makes the phone's (or browser's) Back button close an overlay — image
 * viewer, modal, dialog, enlarged avatar — instead of navigating away.
 *
 * While `open` is true one extra history entry is parked on top of the
 * stack. Pressing Back pops that entry (the overlay closes via onClose and
 * the page underneath is untouched). If the overlay is closed some other
 * way (X button, backdrop tap, Cancel), the parked entry is popped here so
 * history never accumulates stale entries.
 *
 * Overlays nest correctly: each one tags its own entry, so Back closes the
 * top-most one first.
 *
 * The extra entry copies the current history.state, so React Router still
 * sees the exact same location (same key / state) and nothing re-renders
 * or re-fetches when it is pushed or popped.
 */
let nextId = 1;
let suppressCleanupBack = false;
let liveEntries = 0; // overlay history entries currently parked on the stack

// How many extra history entries open overlays are holding right now.
export function overlayEntryCount() {
  return liveEntries;
}

// Used by the exit flow, which rewinds history itself and must not have an
// overlay's cleanup pop one more entry on top of that.
export function suppressOverlayBack(value) {
  suppressCleanupBack = value;
}

export default function useBackClose(open, onClose) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return undefined;

    const id = nextId++;
    let poppedByBack = false;
    let cancelled = false;
    let pushed = false;
    let counted = true;
    const release = () => {
      if (pushed && counted) { counted = false; liveEntries = Math.max(0, liveEntries - 1); }
    };

    // Deferred a tick so React StrictMode's dev-only mount/unmount/mount
    // cycle doesn't push, pop and push again in a racy order.
    const pushTimer = setTimeout(() => {
      if (cancelled) return;
      window.history.pushState({ ...(window.history.state || {}), __overlay: id }, '');
      pushed = true;
      liveEntries += 1;
    }, 0);

    const onPop = () => {
      // Still on (or above) our entry → some other overlay above us was
      // closed; ours stays open.
      if (window.history.state?.__overlay === id) return;
      // Our entry is gone. If it was never pushed (popstate for something
      // unrelated before the timer fired) ignore it.
      poppedByBack = true;
      release();
      onCloseRef.current?.();
    };
    window.addEventListener('popstate', onPop);

    return () => {
      cancelled = true;
      clearTimeout(pushTimer);
      window.removeEventListener('popstate', onPop);
      release();
      if (
        !poppedByBack &&
        !suppressCleanupBack &&
        window.history.state?.__overlay === id
      ) {
        window.history.back();
      }
    };
  }, [open]);
}
