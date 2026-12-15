import { apiErrorSchema } from '@chantier/shared';
import { ApiRequestError } from '../sync/session';
import { session, syncClient } from '../sync/runtime';

/**
 * Appels aux routes « en ligne uniquement » (comptes, paramètres, paie, exports).
 * Ces écrans ont besoin du réseau : sans lui, l'appel échoue avec le code `offline`.
 */
async function request(path: string, init: RequestInit): Promise<Response> {
  if (!navigator.onLine) throw new ApiRequestError(0, 'offline');
  let response: Response;
  try {
    response = await session.fetch(path, init, await syncClient.deviceId());
  } catch {
    throw new ApiRequestError(0, 'offline');
  }
  if (!response.ok) {
    const json: unknown = await response.json().catch(() => null);
    const parsed = apiErrorSchema.safeParse(json);
    throw new ApiRequestError(
      response.status,
      parsed.success ? parsed.data.error.code : `http_${response.status}`,
    );
  }
  return response;
}

export async function apiGet<T>(path: string): Promise<T> {
  const response = await request(path, { method: 'GET' });
  return (await response.json()) as T;
}

export async function apiSend<T>(
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await request(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Télécharge un fichier produit par le serveur (PDF, Excel). */
export async function apiFile(path: string, fallbackName: string): Promise<File> {
  const response = await request(path, { method: 'GET' });
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const blob = await response.blob();
  return new File([blob], match?.[1] ?? fallbackName, { type: blob.type });
}

/** Code d'erreur stable d'un appel (pour la traduction), `unknown` sinon. */
export function errorCode(error: unknown): string {
  return error instanceof ApiRequestError ? error.code : 'unknown';
}
