/** Taille du texte réglable (accessibilité) : appliquée à la racine, tout le reste est en rem. */
export const TEXT_SCALES = { normal: 100, large: 115, xlarge: 130 } as const;
export type TextScale = keyof typeof TEXT_SCALES;

const STORAGE_KEY = 'cf.textScale';

export function getTextScale(): TextScale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && stored in TEXT_SCALES) return stored as TextScale;
  } catch {
    // Stockage indisponible : taille normale.
  }
  return 'normal';
}

export function applyTextScale(scale: TextScale = getTextScale()): void {
  document.documentElement.style.fontSize = `${TEXT_SCALES[scale]}%`;
}

export function setTextScale(scale: TextScale): void {
  try {
    localStorage.setItem(STORAGE_KEY, scale);
  } catch {
    // Le réglage vaut alors pour cette session d'écran.
  }
  applyTextScale(scale);
}
