import type { FastifyBaseLogger } from 'fastify';
import type { OtpChannel } from '@chantier/shared';

/**
 * Envoi d'un code à usage unique (mot de passe oublié) par SMS ou WhatsApp.
 *
 * Aucun fournisseur n'est branché pour l'instant (aucun compte ouvert, rien de payé) :
 * - `console`  : développement et tests. Le code est écrit dans les journaux du serveur.
 *                INTERDIT en production (le serveur refuse de démarrer, voir env.ts).
 * - `disabled` : production tant qu'aucun fournisseur n'est choisi. La fonction répond
 *                « indisponible » ; le patron remet le mot de passe depuis l'écran Comptes.
 * Un vrai fournisseur (SMS d'un opérateur, API WhatsApp Business) implémentera la même interface.
 */
export interface OtpSender {
  readonly available: boolean;
  send(phone: string, channel: OtpChannel, code: string): Promise<void>;
}

export class ConsoleOtpSender implements OtpSender {
  readonly available = true;
  constructor(private readonly log: FastifyBaseLogger) {}
  async send(phone: string, channel: OtpChannel, code: string): Promise<void> {
    // Développement uniquement : le numéro est tronqué, le code affiché pour tester à la main.
    this.log.warn({ channel, phone: `…${phone.slice(-4)}` }, `[OTP de développement] code ${code}`);
  }
}

export class DisabledOtpSender implements OtpSender {
  readonly available = false;
  async send(): Promise<void> {
    throw new Error('Aucun fournisseur SMS/WhatsApp configuré');
  }
}

/** Pour les tests : garde les codes envoyés en mémoire. */
export class MemoryOtpSender implements OtpSender {
  readonly available = true;
  readonly sent: { phone: string; channel: OtpChannel; code: string }[] = [];
  async send(phone: string, channel: OtpChannel, code: string): Promise<void> {
    this.sent.push({ phone, channel, code });
  }
}
