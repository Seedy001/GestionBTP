/**
 * Document tabulaire commun aux exports PDF et Excel : l'en-tête de l'entreprise, un titre,
 * un tableau et des notes. Les deux formats sont produits à partir de la même description,
 * pour qu'un PDF et un fichier Excel d'un même export disent toujours la même chose.
 */

export interface DocumentHeader {
  companyName: string;
  ninea: string | null;
  address: string | null;
  phone: string | null;
  /** Logo (data URL PNG ou JPEG), ou `null`. */
  logoDataUrl: string | null;
}

/** Valeur d'une cellule : texte, nombre, ou vide. */
export type Cell = string | number | null;

export interface Column {
  label: string;
  /** Largeur relative dans le PDF. */
  width: number;
  /** Nombres : montant en FCFA, heures/jours (une décimale au plus) ou entier. */
  kind?: 'text' | 'fcfa' | 'number';
}

export interface TableDocument {
  header: DocumentHeader;
  title: string;
  /** Lignes sous le titre (chantier, période…). */
  subtitle: string[];
  columns: Column[];
  rows: Cell[][];
  /** Ligne de total, en gras, en bas du tableau. */
  total?: Cell[];
  /** Notes en bas de document (légende, réserves, taux appliqués). */
  notes: string[];
  /** Feuille à l'italienne (beaucoup de colonnes). */
  landscape: boolean;
  /** Zone de signatures en bas de la dernière page. */
  signatures?: string[];
  /** Paragraphes sous le titre, avant le tableau (journal de chantier). PDF seulement. */
  sections?: { title: string; text: string }[];
  /** Titre du tableau, quand il y a des paragraphes avant lui. */
  tableTitle?: string;
  /** Photos en vignettes après les notes (JPEG). PDF seulement. */
  images?: { data: Buffer; caption: string }[];
  /** Nom du fichier, sans extension. */
  fileName: string;
  /** Nom de l'onglet Excel (31 caractères au plus). */
  sheetName: string;
  generatedAt: Date;
}

/** Nom de fichier sûr : lettres sans accent, chiffres et tirets. */
export function safeFileName(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'document'
  );
}

/** Nombre d'heures ou de jours : « 7 », « 7,5 ». */
export function formatQuantity(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded).replace('.', ',');
}
