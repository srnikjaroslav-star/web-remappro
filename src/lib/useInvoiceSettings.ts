import { useEffect, useState } from 'react';
import {
  loadInvoiceSettings,
  peekInvoiceSettings,
  subscribeInvoiceSettings,
  type InvoiceSettings,
} from '@/lib/invoiceSettings';

export const useInvoiceSettings = (): InvoiceSettings => {
  const [settings, setSettings] = useState(peekInvoiceSettings);

  useEffect(() => {
    let active = true;
    loadInvoiceSettings()
      .then((next) => {
        if (active) setSettings(next);
      })
      .catch(() => undefined);
    return subscribeInvoiceSettings((next) => {
      if (active) setSettings(next);
    });
  }, []);

  return settings;
};
