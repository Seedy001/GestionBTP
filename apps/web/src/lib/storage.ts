import { useEffect, useState } from 'react';

/**
 * État du stockage du téléphone pour l'application.
 * « Protégé » : le navigateur s'est engagé à ne pas effacer les saisies pour faire de la place.
 */
export interface StorageInfo {
  /** `null` : le navigateur ne dit rien (ancien navigateur). */
  persisted: boolean | null;
  usedBytes: number | null;
  quotaBytes: number | null;
}

export async function readStorageInfo(): Promise<StorageInfo> {
  const storage = navigator.storage;
  const persisted = storage?.persisted ? await storage.persisted().catch(() => null) : null;
  const estimate = storage?.estimate ? await storage.estimate().catch(() => null) : null;
  return {
    persisted,
    usedBytes: estimate?.usage ?? null,
    quotaBytes: estimate?.quota ?? null,
  };
}

/** Redemande la protection (le navigateur l'accorde plus volontiers une fois l'app installée). */
export async function requestPersistence(): Promise<boolean> {
  return (await navigator.storage?.persist?.().catch(() => false)) ?? false;
}

export function useStorageInfo(): [StorageInfo | null, () => void] {
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void readStorageInfo().then((value) => alive && setInfo(value));
    return () => {
      alive = false;
    };
  }, [tick]);
  return [info, () => setTick((n) => n + 1)];
}

/** Taille lisible en Mo (une décimale sous 10 Mo). */
export function formatMegabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb < 10 ? mb.toFixed(1).replace('.', ',') : String(Math.round(mb));
}
