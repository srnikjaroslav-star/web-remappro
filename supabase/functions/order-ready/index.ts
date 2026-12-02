import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { loadEmailSupplierFooter } from "../_shared/clientNotice.ts";
import { portalOrderUrl } from "../_shared/statusEmail.ts";
import { requireStaffCaller } from "../_shared/staffCaller.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const SENDER = "REMAPPRO <info@remappro.eu>";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Initialize Supabase client (will be initialized in handler)
let supabase: any = null;

interface NotifyRequest {
  orderId: string;
  orderNumber: string;
  customerEmail: string;
  customerName: string;
  carBrand: string;
  carModel: string;
  resultFileUrl?: string;
  importantNote?: string | null;
}

const handler = async (req: Request): Promise<Response> => {
  console.log("send-order-ready function called");

  if (req.method === "OPTIONS") {
    return new Response(null, { 
      status: 200, 
      headers: corsHeaders 
    });
  }

  const denied = await requireStaffCaller(req, corsHeaders);
  if (denied) return denied;

  try {
    const {
      orderId,
      orderNumber,
      customerEmail,
      customerName,
      carBrand,
      carModel,
      importantNote,
      important_note, // Pridané pre kompatibilitu
    }: any = await req.json();

    console.log(`Sending notification for order ${orderNumber} to ${customerEmail}`);

    if (!customerEmail) {
      throw new Error("Customer email is required");
    }

    if (!RESEND_API_KEY) {
      throw new Error("RESEND_API_KEY is not configured");
    }

    // CRITICAL: Initialize Supabase client and fetch important_note from database
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    
    let importantNoteFromDB: string | null = null;
    
    if (supabaseUrl && supabaseServiceKey) {
      supabase = createClient(supabaseUrl, supabaseServiceKey);
      
      try {
        console.log(`Fetching important_note from DB for order ${orderId}...`);
        const { data: orderData, error: orderError } = await supabase
          .from('orders')
          .select('important_note')
          .eq('id', orderId)
          .single();

        if (!orderError && orderData) {
          importantNoteFromDB = orderData.important_note;
          console.log(`✅ Fetched important_note from DB for order ${orderId}:`, importantNoteFromDB ? `"${importantNoteFromDB.substring(0, 50)}..."` : 'no note');
        } else {
          console.warn(`⚠️ Could not fetch important_note from DB for order ${orderId}:`, orderError?.message);
        }
      } catch (dbError) {
        console.error(`❌ Error fetching important_note from DB:`, dbError);
      }
    } else {
      console.warn('⚠️ Supabase credentials not configured, using important_note from payload only');
    }

    // Agresívne zlúčenie všetkých možných zdrojov dát
    const finalImportantNote = importantNoteFromDB || important_note || importantNote || null;
    console.log("Final note to be sent:", finalImportantNote);

    const displayOrderId = orderNumber || orderId.slice(0, 8).toUpperCase();
    const vehicleInfo = `${carBrand || ''} ${carModel || ''}`.trim() || 'your vehicle';
    const downloadUrl = portalOrderUrl(displayOrderId);
    
    // Sanitize important note for email display
    const sanitizedImportantNote = finalImportantNote 
      ? finalImportantNote
          .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
          .replace(/<[^>]+>/g, '')
          .replace(/javascript:/gi, '')
          .replace(/on\w+\s*=/gi, '')
          .trim()
      : null;

    const emailFooter = await loadEmailSupplierFooter();
    const emailHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
      </head>
      <body style="margin: 0; padding: 24px; background-color: #f4f7fb; color: #0f172a; font-family: Arial, sans-serif;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f4f7fb;">
          <tr>
            <td align="center">
              <table width="600" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border: 1px solid #dbe7f5; border-radius: 12px;">
                <!-- Header with Logo -->
                <tr>
                  <td style="padding: 28px 32px 18px; text-align: center; border-bottom: 3px solid #0e63c4;">
                    <h1 style="margin: 0; font-size: 36px; font-weight: 800; letter-spacing: 3px;">
                      <span style="color: #0f172a;">REMAP</span><span style="color: #0e63c4;">PRO</span>
                    </h1>
                    <p style="margin: 12px 0 0; color: #64748b; font-size: 12px; text-transform: uppercase; letter-spacing: 2px;">
                      Professional ECU Tuning
                    </p>
                  </td>
                </tr>
                
                <!-- Main Content -->
                <tr>
                  <td style="padding: 50px 40px;">
                    <h2 style="margin: 0 0 20px; color: #0f172a; font-size: 24px; text-align: center;">
                      🏁 Your Tuning File is Ready!
                    </h2>
                    
                    <p style="margin: 0 0 20px; color: #0f172a; font-size: 16px; line-height: 1.6;">
                      Hi${customerName ? ` ${customerName}` : ''},
                    </p>
                    
                    <p style="margin: 0 0 ${sanitizedImportantNote ? '0' : '30'}px; color: #0f172a; font-size: 16px; line-height: 1.6;">
                      Great news! The ECU tuning for <strong style="color: #0f172a;">${vehicleInfo}</strong> has been completed and your modified file is ready for download.${sanitizedImportantNote ? `<br /><br />
                      <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f8fafc; border: 1px solid #dbe7f5; border-left: 4px solid #0e63c4; margin-top: 15px;">
                        <tr>
                          <td style="padding: 15px;">
                            <p style="margin: 0 0 10px; color: #0e63c4; font-size: 14px; font-weight: bold;">
                              IMPORTANT:
                            </p>
                            <p style="margin: 0; color: #0f172a; font-size: 15px; line-height: 1.6;">
                              ${sanitizedImportantNote.replace(/\n/g, '<br>')}
                            </p>
                          </td>
                        </tr>
                      </table>` : ''}
                    </p>
                    
                    <!-- Order Box -->
                    <table width="100%" cellpadding="0" cellspacing="0" style="background-color: #f8fafc; border: 1px solid #dbe7f5; border-radius: 8px; margin-bottom: 30px;">
                      <tr>
                        <td style="padding: 20px; text-align: center;">
                          <p style="margin: 0 0 8px; color: #64748b; font-size: 14px; text-transform: uppercase; letter-spacing: 1px;">
                            Order ID
                          </p>
                          <p style="margin: 0; color: #0e63c4; font-size: 28px; font-weight: bold; font-family: 'Monaco', 'Consolas', monospace;">
                            ${displayOrderId}
                          </p>
                        </td>
                      </tr>
                    </table>
                    
                    <!-- CTA Button -->
                    <table width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td align="center">
                          <a href="${downloadUrl}" 
                             style="background-color: #0e63c4; color: #ffffff; padding: 12px 25px; text-decoration: none; font-weight: bold; border-radius: 4px; display: inline-block;">
                            Download Your File
                          </a>
                        </td>
                      </tr>
                    </table>
                    
                    <p style="margin: 30px 0 0; color: #64748b; font-size: 14px; line-height: 1.6; text-align: center;">
                      If the button doesn't work, visit our order tracking page and enter your Order ID and email address.
                    </p>
                  </td>
                </tr>
                
                <!-- Footer -->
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

    console.log("Sanitized Note for HTML:", sanitizedImportantNote);
    console.log("Email HTML contains important note:", emailHtml.includes('IMPORTANT:') ? 'YES' : 'NO');

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: SENDER,
        to: [customerEmail],
        subject: `Your Tuning File is Ready! - Order ${displayOrderId}`,
        html: emailHtml,
      }),
    });

    const rawBody = await res.text();
    let emailResponse: any = null;
    try {
      emailResponse = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      emailResponse = { raw: rawBody };
    }

    if (!res.ok) {
      console.error("Resend API error:", {
        status: res.status,
        statusText: res.statusText,
        body: emailResponse,
      });

      return new Response(
        JSON.stringify({
          success: false,
          error: "Resend API request failed",
          resend: {
            status: res.status,
            statusText: res.statusText,
            body: emailResponse,
          },
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json", ...corsHeaders },
        }
      );
    }

    console.log("Email sent successfully:", emailResponse);

    return new Response(JSON.stringify({ success: true, data: emailResponse }), {
      status: 200,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  } catch (error: any) {
    console.error("Error sending notification email:", error);
    return new Response(
      JSON.stringify({ success: false, error: error.message }),
      {
        status: 500,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      }
    );
  }
};

serve(handler);
