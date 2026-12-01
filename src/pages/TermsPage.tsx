import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import Logo from '@/components/Logo';
import { useLanguage } from '@/i18n/LanguageContext';

const termsCopy = {
  en: {
    title: 'Terms & Conditions',
    updated: 'Last updated: January 2026',
    sections: [
      {
        title: '1. Service Description',
        body: 'REMAPPRO provides software optimization services for motorsport and off-road use only. By using our services, the client acknowledges that modifications may void vehicle warranties and may not be compliant with local road emission laws.',
      },
      {
        title: '2. Disclaimer of Liability',
        body: 'REMAPPRO is not liable for any mechanical failures, engine damage, or legal consequences arising from the use of our software. All files are provided "as-is" without any warranties, express or implied, including but not limited to warranties of merchantability, fitness for a particular purpose, or non-infringement.',
      },
      {
        title: '3. Intended Use',
        body: 'Our tuning files are designed exclusively for vehicles used in controlled environments such as race tracks, private property, or off-road conditions. The client assumes full responsibility for ensuring compliance with all applicable laws and regulations in their jurisdiction before using our services on any vehicle.',
      },
      {
        title: '4. Warranty Implications',
        body: 'The client acknowledges and accepts that ECU modifications may void the manufacturer\'s warranty on the vehicle and its components. REMAPPRO shall not be held responsible for any warranty claims denied by vehicle manufacturers or dealers as a result of using our services.',
      },
      {
        title: '5. File Delivery',
        body: 'Upon successful payment, tuning files will be processed and made available for download through our secure portal. Delivery times vary based on complexity but typically range from 2-4 hours during business hours. The client is responsible for correctly flashing the provided file to their ECU.',
      },
      {
        title: '6. Intellectual Property',
        body: 'All tuning files, software, and related materials provided by REMAPPRO are protected by intellectual property laws. Files are licensed for use on the specified vehicle only and may not be copied, redistributed, resold, or shared with third parties.',
      },
      {
        title: '7. Governing Law',
        body: 'These terms shall be governed by and construed in accordance with the laws of the Slovak Republic and the European Union. Any disputes arising from these terms shall be subject to the exclusive jurisdiction of the courts of Slovakia.',
      },
    ],
    contactTitle: '8. Contact',
    contactLead: 'For questions regarding these terms, please contact us at',
  },
  sk: {
    title: 'Obchodné podmienky',
    updated: 'Posledná aktualizácia: január 2026',
    sections: [
      {
        title: '1. Opis služby',
        body: 'REMAPPRO poskytuje služby softvérovej optimalizácie výlučne na použitie v motoršporte a mimo verejných komunikácií (off-road). Použitím našich služieb klient berie na vedomie, že úpravy môžu spôsobiť zánik záruky vozidla a nemusia byť v súlade s miestnymi predpismi o emisiách pre prevádzku na pozemných komunikáciách.',
      },
      {
        title: '2. Vylúčenie zodpovednosti',
        body: 'REMAPPRO nezodpovedá za mechanické poruchy, poškodenie motora ani za právne následky vzniknuté používaním nášho softvéru. Všetky súbory sa poskytujú „tak, ako sú“, bez akýchkoľvek záruk, výslovných alebo predpokladaných, vrátane, nie však výlučne, záruk predajnosti, vhodnosti na konkrétny účel alebo neporušenia práv tretích osôb.',
      },
      {
        title: '3. Určené použitie',
        body: 'Naše tuningové súbory sú určené výlučne pre vozidlá používané v kontrolovanom prostredí, ako sú pretekárske trate, súkromné pozemky alebo podmienky off-road. Klient preberá plnú zodpovednosť za zabezpečenie súladu so všetkými uplatniteľnými právnymi predpismi vo svojej jurisdikcii pred použitím našich služieb na akomkoľvek vozidle.',
      },
      {
        title: '4. Dôsledky pre záruku',
        body: 'Klient berie na vedomie a súhlasí s tým, že úpravy riadiacej jednotky (ECU) môžu spôsobiť zánik záruky výrobcu na vozidlo a jeho súčasti. REMAPPRO nezodpovedá za zamietnutie záručných nárokov výrobcom alebo predajcom vozidla v dôsledku použitia našich služieb.',
      },
      {
        title: '5. Dodanie súboru',
        body: 'Po úspešnej úhrade sa tuningové súbory spracujú a sprístupnia na stiahnutie prostredníctvom nášho zabezpečeného portálu. Dodacie lehoty sa líšia podľa zložitosti, spravidla však predstavujú 2 až 4 hodiny počas prevádzkových hodín. Za správne nahratie poskytnutého súboru do riadiacej jednotky zodpovedá klient.',
      },
      {
        title: '6. Duševné vlastníctvo',
        body: 'Všetky tuningové súbory, softvér a súvisiace materiály poskytované spoločnosťou REMAPPRO sú chránené predpismi o duševnom vlastníctve. Súbory sa licencujú na použitie výlučne na určenom vozidle a nesmú sa kopírovať, ďalej šíriť, predávať ani poskytovať tretím osobám.',
      },
      {
        title: '7. Rozhodné právo',
        body: 'Tieto podmienky sa riadia a vykladajú v súlade s právnym poriadkom Slovenskej republiky a právom Európskej únie. Spory vzniknuté z týchto podmienok patria do výlučnej právomoci súdov Slovenskej republiky.',
      },
    ],
    contactTitle: '8. Kontakt',
    contactLead: 'V prípade otázok k týmto podmienkam nás kontaktujte na',
  },
} as const;

const TermsPage = () => {
  const { language } = useLanguage();
  const text = termsCopy[language];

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
          {text.sections.map((section, index) => (
            <section key={section.title} className={index === 0 ? 'glass-card p-6 border border-primary/20' : 'glass-card p-6'}>
              <h2 className="text-xl font-semibold text-foreground mb-4">{section.title}</h2>
              <p>{section.body}</p>
            </section>
          ))}

          <section className="glass-card p-6">
            <h2 className="text-xl font-semibold text-foreground mb-4">{text.contactTitle}</h2>
            <p>
              {text.contactLead}{' '}
              <a href="mailto:info@remappro.eu" className="text-primary hover:underline">
                info@remappro.eu
              </a>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
};

export default TermsPage;
