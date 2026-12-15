import { useTranslation } from 'react-i18next';
import { useSession } from '../../sync/hooks';

/** Rubriques de la note, dans l'ordre de lecture. */
const SECTIONS = ['who', 'what', 'why', 'access', 'duration', 'hosting', 'rights'] as const;

/**
 * Note d'information sur les données personnelles (loi n° 2008-12).
 * `account` : pour la personne qui se connecte ; `worker` : à lire ou remettre à un ouvrier.
 */
export function PrivacyNotice({ kind }: { kind: 'account' | 'worker' }) {
  const { t } = useTranslation();
  const { company } = useSession();
  const name = company?.name ?? '';
  return (
    <div className="space-y-4" data-testid={`privacy-notice-${kind}`}>
      <p className="text-base text-ink-soft">
        {t(kind === 'account' ? 'privacy.intro' : 'privacy.workerIntro', { company: name })}
      </p>
      {SECTIONS.map((section) => (
        <section key={section}>
          <h2 className="text-lg font-bold">{t(`privacy.${kind}.${section}.title`)}</h2>
          <p className="mt-1 text-base text-ink-soft">
            {t(`privacy.${kind}.${section}.body`, { company: name })}
          </p>
        </section>
      ))}
    </div>
  );
}
