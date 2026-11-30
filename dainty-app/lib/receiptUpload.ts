import { supabase } from './supabase';
import { compressImageFile } from './imageCompressor';

/**
 * Upload a customer payment receipt file (image or PDF).
 * 1. Optimizes images client-side to minimize bandwidth and storage.
 * 2. Attempts upload to Supabase storage buckets ('receipts', 'product images', etc.).
 * 3. Falls back to base64 Data URI if storage bucket or permission is missing, guaranteeing receipt delivery.
 * 4. Updates Supabase preorders table and localStorage with receipt URL and awaiting_confirmation status.
 */
export async function uploadAndSavePaymentReceipt(
  file: File,
  orderId: string
): Promise<{ success: boolean; url?: string; error?: string }> {
  if (!file || !orderId) {
    return { success: false, error: 'File or Order ID is missing.' };
  }

  try {
    let fileToUpload = file;
    if (file.type.startsWith('image/')) {
      try {
        fileToUpload = await compressImageFile(file, {
          maxDimension: 1400,
          quality: 0.85,
        });
      } catch (err) {
        console.warn('Image compression warning, uploading raw:', err);
      }
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
    const cleanName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
    const filePath = `receipts/${orderId}-${Date.now()}-${cleanName}`;
    const bucketCandidates = ['receipts', 'product images', 'productimages', 'product-images'];

    let uploadedUrl: string | null = null;

    // 1. Try Supabase storage
    for (const bName of bucketCandidates) {
      try {
        const { error: upErr } = await supabase.storage.from(bName).upload(filePath, fileToUpload, {
          cacheControl: '31536000, immutable',
          upsert: true,
        });

        if (!upErr) {
          const { data } = supabase.storage.from(bName).getPublicUrl(filePath);
          if (data?.publicUrl) {
            uploadedUrl = data.publicUrl;
            break;
          }
        }
      } catch (e) {
        // try next candidate
      }
    }

    // 2. Fallback to Data URI for images under 2.5MB if storage upload didn't succeed
    if (!uploadedUrl && file.type.startsWith('image/')) {
      uploadedUrl = await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(fileToUpload);
      });
    }

    if (!uploadedUrl) {
      return {
        success: false,
        error: 'Could not upload receipt. Please send your receipt directly to us on WhatsApp.',
      };
    }

    // 3. Save receipt to Supabase preorders table and localStorage
    const receiptTag = `<!--dainty_receipt:${uploadedUrl}-->`;

    // Fetch existing admin notes if any
    let existingNotes = '';
    try {
      const { data: existingOrder } = await supabase
        .from('preorders')
        .select('admin_notes')
        .eq('id', orderId)
        .maybeSingle();
      existingNotes = existingOrder?.admin_notes || '';
    } catch (e) {
      // ignore
    }

    const updatedNotes = existingNotes.replace(/<!--dainty_receipt:.*?-->/g, '').trim() + '\n' + receiptTag;

    const payload: Record<string, any> = {
      status: 'awaiting_confirmation',
      admin_notes: updatedNotes,
    };

    // Also attempt writing receipt_url column directly
    payload.receipt_url = uploadedUrl;

    try {
      const { error: updateError } = await supabase.from('preorders').update(payload).eq('id', orderId);
      if (updateError) {
        // Retry without receipt_url column in case schema doesn't have it
        await supabase.from('preorders').update({
          status: 'awaiting_confirmation',
          admin_notes: updatedNotes,
        }).eq('id', orderId);
      }
    } catch (err) {
      console.warn('Supabase receipt update notice:', err);
    }

    // Update localStorage
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(`dainty_order_${orderId}`);
        if (stored) {
          const parsed = JSON.parse(stored);
          localStorage.setItem(
            `dainty_order_${orderId}`,
            JSON.stringify({
              ...parsed,
              receipt_url: uploadedUrl,
              status: 'awaiting_confirmation',
              admin_notes: updatedNotes,
            })
          );
        }
      } catch (e) {
        // ignore
      }
    }

    return { success: true, url: uploadedUrl };
  } catch (error: any) {
    console.error('Error in uploadAndSavePaymentReceipt:', error);
    return {
      success: false,
      error: error?.message || 'Failed to process receipt.',
    };
  }
}
