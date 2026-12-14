/**
 * Erreur applicative : `code` est une clé stable (traduite côté interface),
 * `message` un complément lisible pour le développeur.
 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'AppError';
  }
}

export const badRequest = (code = 'validation', message?: string) =>
  new AppError(400, code, message);
export const unauthorized = (code = 'unauthorized', message?: string) =>
  new AppError(401, code, message);
export const forbidden = (code = 'forbidden', message?: string) => new AppError(403, code, message);
export const notFound = (code = 'not_found', message?: string) => new AppError(404, code, message);
export const conflict = (code = 'conflict', message?: string) => new AppError(409, code, message);
