import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle, Home, Loader2, Search } from 'lucide-react';
import Logo from '@/components/Logo';
import { supabase, supabaseAnonKey, supabaseUrl } from '@/lib/supabase';

type ConfirmedOrder = {
  order_number?: string | null;
  external_ref?: string | null;
  customer_email?: string | null;
  note?: string | null;
  id?: string;
};

const orderNumberFromNote = (note: unknown) => {
  const first = String(note ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) ?? '';
  return /^RP-[A-Z0-9]+$/i.test(first) ? first.toUpperCase() : '';
};

const publicOrderNumber = (order: ConfirmedOrder | null) =>
  String(order?.external_ref ?? '').trim()
  || String(order?.order_number ?? '').trim()
  || orderNumberFromNote(order?.note);

const SuccessPage = () => {
  const [searchParams] = useSearchParams();
  const [isLoading, setIsLoading] = useState(true);
  const [order, setOrder] = useState<ConfirmedOrder | null>(null);
  const [accountEmail, setAccountEmail] = useState('');

  useEffect(() => {
    const sessionId = searchParams.get('session_id');
    if (!sessionId) {
      console.error('[SuccessPage] Chýba session_id. Stripe nevrátil identifikátor platby, preto sa objednávka nedá uložiť.');
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    const confirmSession = async () => {
      const response = await fetch(`${supabaseUrl}/functions/v1/confirm-checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
        },
        body: JSON.stringify({ sessionId }),
      });
      const body = await response.json().catch(() => null);
      return { response, body };
    };

    const loadOrder = async () => {
      try {
        const { data: authData } = await supabase.auth.getUser();
        if (!cancelled) setAccountEmail(String(authData.user?.email ?? '').trim());

        let attempts = 0;
        const maxAttempts = 8;
        let delay = 1000;
        let saved: ConfirmedOrder | null = null;

        while (attempts < maxAttempts && !cancelled) {
          const { response, body } = await confirmSession();

          if (!response.ok) {
            console.error('[SuccessPage] Zápis objednávky zlyhal:', {
              status: response.status,
              error: body?.error || body?.message || response.statusText,
              code: body?.code ?? null,
            });
          }

          if (response.ok && body?.order) {
            saved = body.order as ConfirmedOrder;
            break;
          }

          attempts++;
          if (attempts < maxAttempts) {
            await new Promise((resolve) => setTimeout(resolve, delay));
            delay = Math.min(delay * 1.5, 5000);
          }
        }

        if (!cancelled && saved) setOrder(saved);
        if (!cancelled && !saved) {
          console.error('[SuccessPage] Objednávka sa do tabuľky orders neuložila. Príčina je v hláške confirm-checkout vyššie.');
        }
        if (!cancelled) setIsLoading(false);
      } catch (error) {
        console.error('[SuccessPage] Zápis objednávky zlyhal:', error);
        if (!cancelled) setIsLoading(false);
      }
    };

    loadOrder();
    return () => {
      cancelled = true;
    };
  }, [searchParams]);

  if (isLoading) {
    return (
      <div className="flex w-full flex-grow items-center justify-center bg-background">
        <div className="text-center">
          <Loader2 className="w-12 h-12 animate-spin text-primary mx-auto mb-4" />
          <p className="text-lg text-muted-foreground">Processing your order...</p>
          <p className="text-sm text-muted-foreground mt-2">This may take a few seconds</p>
        </div>
      </div>
    );
  }

  const orderId = publicOrderNumber(order);
  const customerEmail = order ? (order.customer_email || accountEmail) : '';

  return (
    <div className="relative flex w-full flex-grow flex-col bg-background">
      {/* Ambient Background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-[600px] h-[600px] bg-primary/5 rounded-full blur-[120px]" />
        <div className="absolute bottom-0 right-1/4 w-[400px] h-[400px] bg-primary/3 rounded-full blur-[100px]" />
      </div>

      {/* Header */}
      <header className="relative border-b border-border/50 backdrop-blur-sm bg-background/80">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between">
          <Logo size="md" />
        </div>
      </header>

      {/* Success Content */}
      <div className="relative flex flex-grow items-center justify-center">
        <div className="container mx-auto px-4">
          <div className="glass-card max-w-lg mx-auto p-12 text-center">
            <div className="w-20 h-20 rounded-full bg-green-500/20 flex items-center justify-center mx-auto mb-6">
              <CheckCircle className="w-10 h-10 text-green-500" />
            </div>
            
            <h1 className="text-3xl font-bold mb-4">Payment Successful!</h1>
            
            {orderId && (
              <div className="mb-4">
                <p className="text-muted-foreground mb-2">Your Order ID is</p>
                <p className="text-2xl font-mono font-bold text-primary">
                  {orderId}
                </p>
              </div>
            )}
            
            {customerEmail && (
              <div className="mb-6">
                <p className="text-muted-foreground mb-1">Email</p>
                <p className="text-lg font-medium text-foreground">
                  {customerEmail}
                </p>
              </div>
            )}
            
            <p className="text-muted-foreground mb-8">
              {orderId 
                ? 'Use this ID to track your order status. You will shortly receive an email with instructions.'
                : 'Your payment has been received. You will receive a confirmation email shortly.'}
            </p>
            
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Link to="/" className="btn-secondary flex items-center justify-center gap-2">
                <Home className="w-4 h-4" />
                Back to Home
              </Link>
              {orderId && customerEmail && (
                <Link 
                  to={`/track?id=${encodeURIComponent(orderId)}&email=${encodeURIComponent(customerEmail)}`} 
                  className="btn-primary flex items-center justify-center gap-2"
                >
                  <Search className="w-4 h-4" />
                  Track Order
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SuccessPage;
