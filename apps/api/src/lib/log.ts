/**
 * Adresse d'une requête sans secret, pour les journaux : le jeton d'un lien du client
 * (« /public/client/<jeton>/… ») ouvre la page à qui le connaît, il ne doit pas y apparaître.
 */
export function maskUrl(url: string): string {
  return url.replace(/(\/public\/client\/)[^/?#]+/, '$1***');
}
