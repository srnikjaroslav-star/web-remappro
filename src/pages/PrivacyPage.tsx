import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import Logo from '@/components/Logo';
import { useLanguage } from '@/i18n/LanguageContext';

const privacyCopy = {
  en: {
    title: 'Privacy Policy',
    updated: 'Last updated: January 2026',
    collectTitle: '1. Data We Collect',
    collectBody: 'We process personal data (Name, Email, Vehicle Information, ECU Files, Order Details) solely for order fulfillment and technical support. We collect only the minimum data necessary to provide our services effectively.',
    processorsTitle: '2. Third-Party Processors',
    processorsLead: 'Data is shared with third-party processors in compliance with GDPR:',
    processors: [
      ['Stripe', 'Payment processing (PCI-DSS compliant)'],
      ['Resend', 'Email delivery and notifications'],
      ['Supabase', 'Secure data storage and file hosting'],
    ],
    processorsTail: 'We do not sell, rent, or trade your personal data to any third parties for marketing purposes.',
    retentionTitle: '3. Data Retention',
    retentionBody: 'Personal data and order records are retained for the duration necessary to fulfill our contractual obligations and comply with legal requirements. ECU files may be retained for a limited period to provide technical support and revisions.',
    rightsTitle: '4. Your Rights Under GDPR',
    rightsLead: 'As a data subject under the General Data Protection Regulation (GDPR), you have the right to:',
    rights: [
      ['Access', 'Request a copy of your personal data'],
      ['Rectification', 'Request correction of inaccurate data'],
      ['Erasure', 'Request deletion of your data ("right to be forgotten")'],
      ['Portability', 'Request your data in a machine-readable format'],
      ['Object', 'Object to processing based on legitimate interests'],
    ],
    securityTitle: '5. Security Measures',
    securityBody: 'We implement appropriate technical and organizational measures to protect your personal data against unauthorized access, alteration, disclosure, or destruction. All data transmissions are encrypted using TLS/SSL protocols.',
    cookiesTitle: '6. Cookies',
    cookiesBody: 'We use essential cookies required for the operation of our website. We do not use tracking or advertising cookies. Session data is used solely to maintain your order state during the checkout process.',
    contactTitle: '7. Contact & Data Controller',
    contactLead: 'For any privacy-related inquiries or to exercise your rights, please contact our Data Protection contact at',
    region: 'Slovakia, European Union',
  },
  sk: {
    title: 'Ochrana súkromia',
    updated: 'Posledná aktualizácia: január 2026',
    collectTitle: '1. Údaje, ktoré spracúvame',
    collectBody: 'Osobné údaje (meno, e-mail, údaje o vozidle, súbory ECU a údaje objednávky) spracúvame výlučne na vybavenie objednávky a technickú podporu. Zhromažďujeme len minimálny rozsah údajov potrebný na účinné poskytnutie našich služieb.',
    processorsTitle: '2. Sprostredkovatelia',
    processorsLead: 'Údaje sa poskytujú sprostredkovateľom v súlade s nariadením GDPR:',
    processors: [
      ['Stripe', 'spracovanie platieb (v súlade s PCI-DSS)'],
      ['Resend', 'doručovanie e-mailov a oznámení'],
      ['Supabase', 'bezpečné uloženie údajov a hosting súborov'],
    ],
    processorsTail: 'Vaše osobné údaje nepredávame, neprenajímame ani neposkytujeme tretím stranám na marketingové účely.',
    retentionTitle: '3. Doba uchovávania',
    retentionBody: 'Osobné údaje a záznamy o objednávkach uchovávame po dobu potrebnú na splnenie zmluvných povinností a dodržanie zákonných požiadaviek. Súbory ECU môžeme uchovávať obmedzený čas na účely technickej podpory a revízií.',
    rightsTitle: '4. Vaše práva podľa GDPR',
    rightsLead: 'Ako dotknutá osoba podľa všeobecného nariadenia o ochrane údajov (GDPR) máte právo na:',
    rights: [
      ['Prístup', 'vyžiadať si kópiu svojich osobných údajov'],
      ['Opravu', 'požadovať opravu nepresných údajov'],
      ['Výmaz', 'požadovať vymazanie svojich údajov („právo na zabudnutie“)'],
      ['Prenosnosť', 'požadovať svoje údaje v strojovo čitateľnom formáte'],
      ['Námietku', 'namietať proti spracúvaniu založenému na oprávnených záujmoch'],
    ],
    securityTitle: '5. Bezpečnostné opatrenia',
    securityBody: 'Uplatňujeme primerané technické a organizačné opatrenia na ochranu osobných údajov pred neoprávneným prístupom, zmenou, sprístupnením alebo zničením. Všetky prenosy údajov sú šifrované protokolmi TLS/SSL.',
    cookiesTitle: '6. Súbory cookie',
    cookiesBody: 'Používame nevyhnutné súbory cookie potrebné na prevádzku webovej stránky. Nepoužívame sledovacie ani reklamné súbory cookie. Údaje relácie slúžia výlučne na zachovanie stavu objednávky počas procesu platby.',
    contactTitle: '7. Kontakt a prevádzkovateľ',
    contactLead: 'V prípade otázok týkajúcich sa ochrany súkromia alebo na uplatnenie vašich práv kontaktujte náš kontakt pre ochranu údajov na',
    region: 'Slovensko, Európska únia',
  },
} as const;

const PrivacyPage = () => {
  const { language } = useLanguage();
  const text = privacyCopy[language];

  return (
    <div className="flex w-full flex-grow flex-col bg-background">
      {/* Header */}
      <header className="border-b border-border/50 backdrop-blur-sm sticky top-0 z-50 bg-background/80">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3">
            <ArrowLeft className="w-5 h-5 text-muted-foreground" />
            <Logo size="sm" />
          </Link>
        </div>
      </header>

      {/* Content */}
      <div className="container mx-auto max-w-3xl flex-grow px-4 py-12">
        <h1 className="text-3xl font-bold mb-2">{text.title}</h1>
        <p className="text-muted-foreground mb-8">{text.updated}</p>
        
        <div className="prose prose-invert max-w-none space-y-8 text-muted-foreground">
          <section className="glass-card p-6 border border-primary/20">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.collectTitle}</h2>
            <p>{text.collectBody}</p>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.processorsTitle}</h2>
            <p>{text.processorsLead}</p>
            <ul className="list-disc list-inside mt-3 space-y-2">
              {text.processors.map(([name, detail]) => (
                <li key={name}><strong>{name}</strong> — {detail}</li>
              ))}
            </ul>
            <p className="mt-3">{text.processorsTail}</p>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.retentionTitle}</h2>
            <p>{text.retentionBody}</p>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.rightsTitle}</h2>
            <p>{text.rightsLead}</p>
            <ul className="list-disc list-inside mt-3 space-y-2">
              {text.rights.map(([name, detail]) => (
                <li key={name}><strong>{name}</strong> — {detail}</li>
              ))}
            </ul>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.securityTitle}</h2>
            <p>{text.securityBody}</p>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.cookiesTitle}</h2>
            <p>{text.cookiesBody}</p>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.contactTitle}</h2>
            <p>
              {text.contactLead}{' '}
              <a href="mailto:info@remappro.eu" className="text-primary hover:underline">
                info@remappro.eu
              </a>
            </p>
            <div className="mt-4 p-4 bg-secondary/30 rounded-lg">
              <p className="text-sm text-foreground">
                <strong>REMAPPRO Digital Solutions</strong><br />
                {text.region}
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

export default PrivacyPage;
