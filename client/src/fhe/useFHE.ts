"use client";

import { useEffect, useState } from "react";

/**
 * Mock FHE hook.
 * For now it just simulates an "initialized" FHE client so that
 * the rest of the app can work without crashing the bundler.
 * Later, we can replace the internals with real CoFHE/Fhenix logic.
 */
export function useFHE() {
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    // Simulate async initialization (like loading WASM, keys, etc.)
    const t = setTimeout(() => {
      setInitialized(true);
    }, 300);

    return () => clearTimeout(t);
  }, []);

  // For now we just return null as "client"
  return {
    initialized,
    client: null,
  };
}
