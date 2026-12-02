import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { jsPDF } from "https://esm.sh/jspdf@2.5.1";
import { documentIssueAllowed, keepOrAssignDocumentNumber } from "../_shared/accountingNumber.ts";
import { loadEmailSupplierFooter } from "../_shared/clientNotice.ts";
import { requireStaffCaller } from "../_shared/staffCaller.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
// Fix odosielateľa: Použi testovací sender ak nemáš overenú doménu
const SENDER = Deno.env.get("RESEND_SENDER_EMAIL") || "onboarding@resend.dev";
const BCC_EMAIL = Deno.env.get("RESEND_BCC_EMAIL") || "";

interface InvoiceRequest {
  orderId: string;
  orderNumber: string;
  customerEmail: string;
  customerName?: string;
  totalAmount: number;
  taxAmount?: number;
  documentType?: 'INVOICE' | 'CREDIT_NOTE';
  refundReason?: string;
}

serve(async (req) => {
  // PRVÝ RIADOK: Handle OPTIONS preflight request - return immediately
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const denied = await requireStaffCaller(req, corsHeaders);
  if (denied) return denied;

  console.log("Generate invoice function called");
  console.log("Request method:", req.method);

  try {
    const payload: InvoiceRequest = await req.json();
    console.log("[generate-invoice] Received request:", JSON.stringify(payload, null, 2));

    if (payload.documentType !== "CREDIT_NOTE") {
      return new Response(JSON.stringify({
        success: false,
        error: "Faktúra sa vystavuje a odosiela len pri nákupe kreditového balíka.",
      }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { orderId, orderNumber, customerEmail, customerName, totalAmount, taxAmount, documentType, refundReason } = payload;

    // Validate required fields
    if (!orderId || !customerEmail) {
      throw new Error("Missing required fields: orderId and customerEmail are required");
    }

    const isCreditNote = documentType === 'CREDIT_NOTE';
    const multiplier = isCreditNote ? -1 : 1;

    // Calculate amounts
    const rawTotal = typeof totalAmount === 'string' ? parseFloat(totalAmount) : (totalAmount || 0);
    const rawTax = typeof taxAmount === 'string' ? parseFloat(taxAmount) : (taxAmount || 0);

    let finalTotal: number;
    let finalTax: number;
    let finalSubtotal: number;

    if (isCreditNote && Math.abs(rawTotal) > 0) {
      // Pre dobropis: suma / 1.20 = základ dane, suma - základ dane = DPH
      const absTotal = Math.abs(rawTotal);
      finalSubtotal = (absTotal / 1.20) * multiplier;
      finalTax = (absTotal - (absTotal / 1.20)) * multiplier;
      finalTotal = absTotal * multiplier;
    } else {
      if (rawTax > 0) {
        finalSubtotal = (Math.abs(rawTotal) - Math.abs(rawTax)) * multiplier;
        finalTax = Math.abs(rawTax) * multiplier;
        finalTotal = Math.abs(rawTotal) * multiplier;
      } else {
        const absTotal = Math.abs(rawTotal);
        finalSubtotal = (absTotal / 1.20) * multiplier;
        finalTax = (absTotal - (absTotal / 1.20)) * multiplier;
        finalTotal = absTotal * multiplier;
      }
    }

    console.log("[generate-invoice] Calculated amounts:", {
      isCreditNote,
      finalTotal: finalTotal.toFixed(2),
      finalTax: finalTax.toFixed(2),
      finalSubtotal: finalSubtotal.toFixed(2),
    });

    // Generate PDF (simplified for now)
    const safeOrderNumber = orderNumber || orderId.slice(0, 8).toUpperCase();
    const issueGate = await documentIssueAllowed(orderId, isCreditNote ? "credit" : "invoice");
    if (issueGate === "exists") {
      return new Response(JSON.stringify({ success: true, alreadyIssued: true }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (issueGate !== "ok") {
      return new Response(JSON.stringify({
        success: false,
        error: issueGate === "missing" ? "Order was not found" : "Document is not due yet",
      }), {
        status: issueGate === "missing" ? 404 : 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const invoiceNumber = await keepOrAssignDocumentNumber(orderId, isCreditNote ? "credit" : "invoice");
    
    const doc = new jsPDF();
    const invoiceTitle = isCreditNote ? "DOBROPIS / CREDIT NOTE" : "FAKTÚRA / INVOICE";

    doc.setFontSize(20);
    doc.text(invoiceTitle, 20, 20);
    doc.setFontSize(12);
    doc.text(`Číslo: ${invoiceNumber}`, 20, 35);
    doc.text(`Zákazník: ${customerName || 'Customer'}`, 20, 45);
    doc.text(`Email: ${customerEmail}`, 20, 55);
    doc.text(`Celková suma: ${finalTotal.toFixed(2)} €`, 20, 65);
    doc.text(`Základ dane: ${finalSubtotal.toFixed(2)} €`, 20, 75);
    doc.text(`DPH: ${finalTax.toFixed(2)} €`, 20, 85);

    // Kontrola PDF knižnice: Uisti sa, že PDF je správne vygenerovaný
    let pdfBase64: string;
    try {
      const dataUri = doc.output('datauristring');
      if (!dataUri || !dataUri.includes(',')) {
        throw new Error("PDF generation failed - invalid data URI");
      }
      pdfBase64 = dataUri.split(',')[1];
      if (!pdfBase64) {
        throw new Error("PDF generation failed - empty base64 content");
      }
      console.log("[generate-invoice] PDF generated successfully, size:", pdfBase64.length);
    } catch (pdfError: any) {
      console.error("[generate-invoice] PDF generation error:", pdfError);
      throw new Error(`PDF generation failed: ${pdfError.message}`);
    }

    // Bulletproof Storage: Uprav kód tak, aby pri zlyhaní zápisu do Storage nezrúbal celú funkciu
    let pdfUrl: string | null = null;
    let storageError: any = null;
    
    try {
      const supabaseUrl = Deno.env.get("SUPABASE_URL");
      const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      
      if (supabaseUrl && supabaseKey) {
        const supabase = createClient(supabaseUrl, supabaseKey);
        const bucketName = isCreditNote ? 'credit-notes' : 'invoices';
        const fileName = isCreditNote ? `CN-${orderId}.pdf` : `${invoiceNumber}.pdf`;
        const filePath = isCreditNote ? `credit-notes/${fileName}` : `${fileName}`;
        
        console.log(`[generate-invoice] Uploading PDF to Storage bucket: ${bucketName}, path: ${filePath}`);
        
        // Convert base64 to Uint8Array
        const pdfBytes = Uint8Array.from(atob(pdfBase64), c => c.charCodeAt(0));
        
        const { data: uploadData, error: uploadError } = await supabase.storage
          .from(bucketName)
          .upload(filePath, pdfBytes, {
            contentType: 'application/pdf',
            upsert: true,
          });
        
        if (uploadError) {
          console.error(`[generate-invoice] Storage upload error (non-fatal):`, uploadError);
          storageError = uploadError;
          // Continue without PDF URL - email will still be sent
        } else {
          console.log(`[generate-invoice] PDF uploaded to Storage:`, uploadData);
          
          // Get public URL
          const { data: urlData } = supabase.storage
            .from(bucketName)
            .getPublicUrl(filePath);
          
          pdfUrl = urlData.publicUrl;
          console.log(`[generate-invoice] PDF public URL:`, pdfUrl);
        }
      } else {
        console.warn("[generate-invoice] SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not configured - skipping Storage upload");
      }
    } catch (storageException: any) {
      console.error("[generate-invoice] Storage exception (non-fatal):", storageException);
      storageError = storageException;
      // Continue without PDF URL - email will still be sent
    }

    // Email templates
    // Kontrola premenných: Zabezpeč, že všetky premenné existujú
    const isRefund = isCreditNote;
    const finalOrderNumber = orderNumber || orderId.slice(0, 8).toUpperCase();
    const finalCustomerEmail = customerEmail || '';
    const finalCustomerName = customerName || 'Customer';
    
    // Kontrola: items, subtotal - pre dobropis neposielame, takže použijeme prázdne hodnoty
    const items = (payload as any).items || [];
    const subtotal = finalSubtotal;
    
    console.log("[generate-invoice] Variable check:", {
      finalOrderNumber,
      finalCustomerEmail,
      finalCustomerName,
      invoiceNumber,
      itemsCount: items.length,
      subtotal: subtotal.toFixed(2),
    });

    const emailFooter = await loadEmailSupplierFooter();

    // REFUND_TEMPLATE - Samostatná šablóna pre dobropisy
    const REFUND_TEMPLATE = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin: 0; padding: 24px; background-color: #f4f7fb; color: #0f172a; font-family: Arial, sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f4f7fb;">
        <tr>
          <td align="center">
            <table width="600" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border: 1px solid #dbe7f5; border-radius: 12px;">
              <tr>
                <td style="padding: 28px 32px 18px; text-align: center; border-bottom: 3px solid #0e63c4;">
                  <h1 style="margin: 0; font-size: 36px; font-weight: 800; letter-spacing: 3px;">
                    <span style="color: #0f172a;">REMAP</span><span style="color: #0e63c4;">PRO</span>
                  </h1>
                  <p style="margin: 15px 0 0; color: #b91c1c; font-size: 18px; font-weight: 700;">
                    🔄 OPRAVNÝ DOKLAD / DOBROPIS
                  </p>
                </td>
              </tr>
              <tr>
                <td style="padding: 28px 32px;">
                  <h2 style="margin: 0 0 25px; color: #b91c1c; font-size: 32px; font-weight: 700; text-align: center;">
                    OPRAVNÝ DOKLAD / DOBROPIS
                  </h2>
                  <p style="margin: 0 0 20px; color: #0f172a; font-size: 16px; line-height: 1.6;">
                    Dobrý deň,
                  </p>
                  <p style="margin: 0 0 20px; color: #0f172a; font-size: 16px; line-height: 1.6;">
                    Vaša objednávka ${finalOrderNumber} bola stornovaná. Suma bola vrátená na Váš účet.
                  </p>
                  <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f8fafc; border-radius: 8px; margin: 20px 0; border: 1px solid #dbe7f5; border-left: 4px solid #b91c1c;">
                    <tr>
                      <td style="padding: 20px;">
                        <p style="margin: 0 0 8px; color: #64748b; font-size: 12px; text-transform: uppercase;">Položka</p>
                        <p style="margin: 0 0 15px; color: #0f172a; font-size: 14px;">Storno objednávky ${finalOrderNumber}</p>
                        <p style="margin: 0 0 8px; color: #64748b; font-size: 12px; text-transform: uppercase;">Celková suma</p>
                        <p style="margin: 0; color: #b91c1c; font-size: 28px; font-weight: 700;">${finalTotal.toFixed(2)} €</p>
                      </td>
                    </tr>
                  </table>
                  ${refundReason ? `<p style="margin: 20px 0; color: #64748b; font-size: 14px;"><strong>Dôvod:</strong> ${refundReason}</p>` : ''}
                </td>
              </tr>
              <tr>
                <td style="padding: 14px 32px 22px; border-top: 1px solid #e2e8f0; text-align: center;">
                  <p style="margin: 0; color: #64748b; font-size: 12px; line-height: 1.6;">
                    ${emailFooter}
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
    `;

    // INVOICE_TEMPLATE - Samostatná šablóna pre faktúry
    const INVOICE_TEMPLATE = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin: 0; padding: 24px; background-color: #f4f7fb; color: #0f172a; font-family: Arial, sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f4f7fb;">
        <tr>
          <td align="center">
            <table width="600" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border: 1px solid #dbe7f5; border-radius: 12px;">
              <tr>
                <td style="padding: 28px 32px 18px; text-align: center; border-bottom: 3px solid #0e63c4;">
                  <h1 style="margin: 0; font-size: 36px; font-weight: 800; letter-spacing: 3px;">
                    <span style="color: #0f172a;">REMAP</span><span style="color: #0e63c4;">PRO</span>
                  </h1>
                  <p style="margin: 15px 0 0; color: #0e63c4; font-size: 14px; font-weight: 600;">
                    ✅ Payment Confirmed
                  </p>
                </td>
              </tr>
              <tr>
                <td style="padding: 28px 32px;">
                  <h2 style="margin: 0 0 25px; color: #0f172a; font-size: 28px; font-weight: 700;">
                    Thank you for your order!
                  </h2>
                  <p style="margin: 0 0 20px; color: #0f172a; font-size: 16px; line-height: 1.6;">
                    Dobrý deň,
                  </p>
                  <p style="margin: 0 0 20px; color: #0f172a; font-size: 16px; line-height: 1.6;">
                    Ďakujeme za Vašu objednávku ${finalOrderNumber}. V prílohe nájdete faktúru na sumu ${Math.abs(finalTotal).toFixed(2)} €.
                  </p>
                </td>
              </tr>
              <tr>
                <td style="padding: 14px 32px 22px; border-top: 1px solid #e2e8f0; text-align: center;">
                  <p style="margin: 0; color: #64748b; font-size: 12px; line-height: 1.6;">
                    ${emailFooter}
                  </p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
    `;

    // Logika prepínania: Použi správnu šablónu
    const currentHtml = isRefund ? REFUND_TEMPLATE : INVOICE_TEMPLATE;
    const currentSubject = isRefund 
      ? `Dobropis k objednávke ${finalOrderNumber}` 
      : `Faktúra k objednávke ${finalOrderNumber}`;

    console.log("[generate-invoice] Email template selection:", {
      isRefund,
      template: isRefund ? 'REFUND_TEMPLATE' : 'INVOICE_TEMPLATE',
      subject: currentSubject,
    });

    // Hĺbkové logovanie odosielania
    console.log("SENDING EMAIL TO:", finalCustomerEmail, "WITH SUBJECT:", currentSubject);
    console.log("SENDER:", SENDER);
    console.log("RESEND_API_KEY present:", !!RESEND_API_KEY);

    // Email sending with try-catch and .catch()
    let emailSent = false;
    let emailError: any = null;

    if (RESEND_API_KEY) {
      try {
        // Logovanie: Payload pred odoslaním mailu
        const emailPayload = {
          from: SENDER,
          to: [finalCustomerEmail],
          bcc: BCC_EMAIL ? [BCC_EMAIL] : undefined,
          subject: currentSubject,
          html: currentHtml,
          attachments: pdfBase64 ? [
            {
              filename: isRefund ? `CN-${orderId}.pdf` : `${invoiceNumber}.pdf`,
              content: pdfBase64,
            },
          ] : undefined,
        };
        
        console.log("Payload pred odoslaním mailu:", JSON.stringify({
          from: emailPayload.from,
          to: emailPayload.to,
          subject: emailPayload.subject,
          hasHtml: !!emailPayload.html,
          hasAttachments: !!emailPayload.attachments,
          attachmentFilename: emailPayload.attachments[0]?.filename,
        }, null, 2));

        // Overenie odosielateľa: Skontroluj, či pole from: presne súhlasí
        console.log("Overenie odosielateľa - FROM field:", emailPayload.from);
        console.log("Overenie odosielateľa - SENDER constant:", SENDER);
        console.log("Overenie odosielateľa - Match:", emailPayload.from === SENDER);

        // Debuguj Resend: Použi fetch s lepším error handlingom
        let emailRes: Response;
        try {
          emailRes = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${RESEND_API_KEY}`,
            },
            body: JSON.stringify(emailPayload),
          });
        } catch (fetchError: any) {
          console.error("EMAIL FAILED - Fetch error:", fetchError);
          emailError = fetchError;
          return new Response(
            JSON.stringify({ 
              success: false,
              error: `Fetch failed: ${fetchError.message}`,
              catchError: fetchError.message 
            }), 
            { 
              status: 500, 
              headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
            }
          );
        }

        const emailResult = await emailRes.text();
        console.log("Resend API response status:", emailRes.status);
        console.log("Resend API response body:", emailResult);

        if (!emailRes.ok) {
          let parsedError: any;
          try {
            parsedError = JSON.parse(emailResult);
          } catch {
            parsedError = { raw: emailResult };
          }
          
          emailError = {
            status: emailRes.status,
            statusText: emailRes.statusText,
            body: parsedError,
          };
          
          console.error("RESEND ERROR:", JSON.stringify(emailError, null, 2));
          return new Response(
            JSON.stringify({ 
              success: false,
              error: parsedError.message || `Resend API error: ${emailRes.status}`,
              resendError: emailError
            }), 
            { 
              status: 400, 
              headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
            }
          );
        }

        emailSent = true;
        console.log("Email sent successfully via Resend");

      } catch (resendError: any) {
        emailError = resendError;
        console.error("EMAIL FAILED:", JSON.stringify({
          message: resendError.message,
          stack: resendError.stack,
          name: resendError.name,
          cause: resendError.cause,
        }, null, 2));
        
        // Ak odosielanie zlyhá, funkcia NESMIE vrátiť status 200
        throw new Error(`Email sending failed: ${resendError.message}`);
      }
    } else {
      console.warn("RESEND_API_KEY not configured - skipping email sending");
    }

    // Return success only if email was sent successfully
    if (!emailSent && RESEND_API_KEY) {
      throw new Error("Email sending failed - check logs for details");
    }

    return new Response(
      JSON.stringify({ 
        success: true, 
        message: emailSent ? 'Email sent successfully' : 'PDF generated (email skipped - no API key)',
        invoiceNumber,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      }
    );

  } catch (error: any) {
    console.error("Generate invoice error:", error);
    console.error("Error stack:", error.stack);
    console.error("Error details:", {
      message: error.message,
      name: error.name,
      cause: error.cause,
    });
    
    // Ak odosielanie zlyhá, funkcia NESMIE vrátiť status 200
    const statusCode = error.message?.includes('Missing') || error.message?.includes('required') || error.message?.includes('invalid') 
      ? 400 
      : 500;
    
    return new Response(
      JSON.stringify({ 
        success: false,
        error: error.message || 'Unknown error occurred',
        details: Deno.env.get('DENO_ENV') === 'development' ? error.stack : undefined,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: statusCode,
      }
    );
  }
});
