import React, { useEffect, useState } from 'react';

/**
 * <img> for profile photos that heals itself instead of staying blank.
 *
 * A photo can fail to load for reasons the app can't prevent: the stored
 * ImageKit URL went stale (file moved by an admin edit / replaced from
 * another device), a flaky desktop connection, a cached 404, or an
 * extension blocking the CDN. Previously a failed load left a broken or
 * empty circle until the next full reload.
 *
 * Behaviour: on error, retry ONCE with a cache-busting param (defeats a
 * cached failure); if that fails too, render `fallback` (e.g. initials).
 * Resets automatically whenever `src` changes.
 */
export default function SafeImg({ src, fallback = null, onFail, ...imgProps }) {
  const [attempt, setAttempt] = useState(0); // 0 = original, 1 = retry, 2 = give up

  useEffect(() => { setAttempt(0); }, [src]);

  if (!src || attempt >= 2) return fallback;

  const url = attempt === 1
    ? `${src}${src.includes('?') ? '&' : '?'}r=${Date.now()}`
    : src;

  return (
    <img
      {...imgProps}
      key={url}
      src={url}
      decoding="async"
      onError={() => {
        setAttempt((a) => {
          if (a + 1 >= 2 && onFail) onFail();
          return a + 1;
        });
      }}
    />
  );
}
