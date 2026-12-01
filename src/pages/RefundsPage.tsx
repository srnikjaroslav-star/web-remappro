import { Link } from 'react-router-dom';
import { ArrowLeft, AlertTriangle } from 'lucide-react';
import Logo from '@/components/Logo';
import { useLanguage } from '@/i18n/LanguageContext';

const refundsCopy = {
  en: {
    title: 'Refund Policy',
    updated: 'Last updated: January 2026',
    noticeTitle: 'Important Notice',
    noticeBefore: 'Due to the nature of digital goods, ',
    noticeStrong: 'all sales are final',
    noticeAfter: '. Please read this policy carefully before placing your order.',
    withdrawalTitle: '1. Digital Goods & EU Consumer Rights',
    withdrawalBody: 'Under EU law (Directive 2011/83/EU on consumer rights), the right of withdrawal is lost at the moment the performance has begun with the consumer\'s prior express consent and acknowledgment that they thereby lose their right of withdrawal.',
    withdrawalBefore: 'By clicking ',
    withdrawalStrong: '"Proceed to Payment"',
    withdrawalAfter: ' and completing your order, you expressly consent to the immediate performance of the service and acknowledge that you lose your right to a 14-day withdrawal period once the tuning file has been processed and made available for download.',
    whyTitle: '2. Why Refunds Are Not Possible',
    whyBody: 'Each tuning file is custom-created for your specific vehicle based on the ECU file you provide. Once our engineers have processed your file and created your custom tune, the service has been fully rendered. Unlike physical goods, digital tuning files cannot be "returned" as they have already been created and delivered.',
    remediesTitle: '3. When We May Provide Remedies',
    remediesLead: 'While refunds are not available, we are committed to customer satisfaction. We may provide remedies in the following situations:',
    remedies: [
      ['Technical Issues', 'If our file does not function correctly due to our error, we will provide a corrected file at no additional cost'],
      ['Unprocessable Files', 'If we are unable to process your ECU file for technical reasons, we will issue a full refund'],
      ['Service Cancellation', 'If you cancel before we begin processing your file, a refund may be issued minus any processing fees'],
    ],
    revisionsTitle: '4. File Revisions',
    revisionsBody: 'If you are not satisfied with the results of your tune, we offer file revisions. Please contact us with specific feedback about what adjustments you would like, and our engineers will work with you to optimize the file to your preferences.',
    disputeTitle: '5. Dispute Resolution',
    disputeBefore: 'If you believe you are entitled to a refund or have a dispute regarding our services, please contact us at',
    disputeAfter: 'with your order number and a detailed description of the issue. We will review your case and respond within 48 business hours.',
    chargebackTitle: '6. Chargebacks',
    chargebackBody: 'Filing a chargeback with your payment provider without first contacting us constitutes a breach of these terms. We maintain detailed records of all orders, consent acknowledgments, and file deliveries. Fraudulent chargebacks will be contested with full documentation.',
    contactTitle: '7. Contact',
    contactLead: 'For refund inquiries or service issues, please contact:',
    emailLabel: 'Email',
    region: 'Slovakia, European Union',
  },
  sk: {
    title: 'Reklamačný poriadok',
    updated: 'Posledná aktualizácia: január 2026',
    noticeTitle: 'Dôležité upozornenie',
    noticeBefore: 'Vzhľadom na povahu digitálneho obsahu sú ',
    noticeStrong: 'všetky predaje konečné',
    noticeAfter: '. Pred odoslaním objednávky si tento poriadok pozorne prečítajte.',
    withdrawalTitle: '1. Digitálny obsah a práva spotrebiteľa v EÚ',
    withdrawalBody: 'Podľa práva EÚ (smernica 2011/83/EÚ o právach spotrebiteľov) právo na odstúpenie od zmluvy zaniká v okamihu, keď sa začalo s plnením s predchádzajúcim výslovným súhlasom spotrebiteľa a s jeho potvrdením, že týmto súhlasom stráca právo na odstúpenie od zmluvy.',
    withdrawalBefore: 'Kliknutím na ',
    withdrawalStrong: '„Pokračovať k platbe“',
    withdrawalAfter: ' a dokončením objednávky výslovne súhlasíte s okamžitým začatím poskytovania služby a beriete na vedomie, že stratíte právo na 14-dňovú lehotu na odstúpenie od zmluvy, len čo bol tuningový súbor spracovaný a sprístupnený na stiahnutie.',
    whyTitle: '2. Prečo vrátenie platby nie je možné',
    whyBody: 'Každý tuningový súbor sa vytvára na mieru pre konkrétne vozidlo na základe súboru ECU, ktorý poskytnete. Len čo naši technici súbor spracujú a vytvoria úpravu na mieru, služba je v plnom rozsahu poskytnutá. Na rozdiel od hmotného tovaru digitálne tuningové súbory nemožno „vrátiť“, pretože už boli vytvorené a dodané.',
    remediesTitle: '3. Kedy môžeme poskytnúť nápravu',
    remediesLead: 'Hoci vrátenie platby nie je dostupné, dbáme na spokojnosť zákazníkov. Nápravu môžeme poskytnúť v týchto prípadoch:',
    remedies: [
      ['Technické problémy', 'ak náš súbor nefunguje správne v dôsledku našej chyby, poskytneme opravený súbor bez ďalších nákladov'],
      ['Nespracovateľné súbory', 'ak súbor ECU nemôžeme z technických dôvodov spracovať, vrátime platbu v plnej výške'],
      ['Zrušenie služby', 'ak objednávku zrušíte skôr, ako začneme súbor spracúvať, platbu možno vrátiť po odpočítaní prípadných poplatkov za spracovanie'],
    ],
    revisionsTitle: '4. Revízie súboru',
    revisionsBody: 'Ak nie ste spokojní s výsledkom úpravy, ponúkame revízie súboru. Kontaktujte nás s konkrétnou spätnou väzbou, aké úpravy požadujete, a naši technici s vami súbor doladia podľa vašich požiadaviek.',
    disputeTitle: '5. Riešenie sporov',
    disputeBefore: 'Ak sa domnievate, že máte nárok na vrátenie platby, alebo máte spor týkajúci sa našich služieb, kontaktujte nás na',
    disputeAfter: 'a uveďte číslo objednávky a podrobný opis problému. Váš prípad posúdime a odpovieme do 48 pracovných hodín.',
    chargebackTitle: '6. Spätné zúčtovanie (chargeback)',
    chargebackBody: 'Podanie chargebacku u poskytovateľa platobných služieb bez predchádzajúceho kontaktu s nami predstavuje porušenie týchto podmienok. Vedieme podrobné záznamy o všetkých objednávkach, potvrdeniach súhlasu a dodaniach súborov. Neoprávnené chargebacky budeme namietať s úplnou dokumentáciou.',
    contactTitle: '7. Kontakt',
    contactLead: 'V prípade otázok k vráteniu platby alebo k službe nás kontaktujte:',
    emailLabel: 'E-mail',
    region: 'Slovensko, Európska únia',
  },
} as const;

const RefundsPage = () => {
  const { language } = useLanguage();
  const text = refundsCopy[language];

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
          {/* Important Notice */}
          <section className="glass-card p-6 border-2 border-amber-500/50 bg-amber-500/5">
            <div className="flex items-start gap-4">
              <AlertTriangle className="w-8 h-8 text-amber-500 flex-shrink-0 mt-1" />
              <div>
                <h2 className="text-xl font-semibold text-amber-400 mb-3">{text.noticeTitle}</h2>
                <p className="text-foreground">
                  {text.noticeBefore}<strong>{text.noticeStrong}</strong>{text.noticeAfter}
                </p>
              </div>
            </div>
          </section>

          <section className="glass-card p-6 border border-primary/20">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.withdrawalTitle}</h2>
            <p>{text.withdrawalBody}</p>
            <p className="mt-4">
              {text.withdrawalBefore}<strong>{text.withdrawalStrong}</strong>{text.withdrawalAfter}
            </p>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.whyTitle}</h2>
            <p>{text.whyBody}</p>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.remediesTitle}</h2>
            <p>{text.remediesLead}</p>
            <ul className="list-disc list-inside mt-3 space-y-2">
              {text.remedies.map(([name, detail]) => (
                <li key={name}><strong>{name}</strong> — {detail}</li>
              ))}
            </ul>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.revisionsTitle}</h2>
            <p>{text.revisionsBody}</p>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.disputeTitle}</h2>
            <p>
              {text.disputeBefore}{' '}
              <a href="mailto:info@remappro.eu" className="text-primary hover:underline">
                info@remappro.eu
              </a>
              {' '}{text.disputeAfter}
            </p>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.chargebackTitle}</h2>
            <p>{text.chargebackBody}</p>
          </section>

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.contactTitle}</h2>
            <p>{text.contactLead}</p>
            <div className="mt-4 p-4 bg-secondary/30 rounded-lg">
              <p className="text-sm text-foreground">
                <strong>REMAPPRO Digital Solutions</strong><br />
                {text.emailLabel}:{' '}
                <a href="mailto:info@remappro.eu" className="text-primary hover:underline">
                  info@remappro.eu
                </a><br />
                {text.region}
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

export default RefundsPage;
