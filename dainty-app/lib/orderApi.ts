import { supabase } from './supabase';

/**
 * Customer-facing order access.
 * Customers never read or write the preorders table directly. They go through
 * secure database functions that only return or change the order they ask for.
 * If those functions are not installed yet, we fall back to the old direct
 * table calls so checkout keeps working during the switch-over.
 */

type Row = Record<string, any>;
type DbError = { code?: string; message?: string } | null;

function functionMissing(error: DbError) {
  if (!error) return false;
  return error.code === 'PGRST202' || /could not find the function/i.test(error.message || '');
}

function cleanId(id: string) {
  return String(id || '').trim().replace(/^#/, '');
}

export async function fetchOrderById(rawId: string): Promise<{ data: Row | null; error: DbError }> {
  const id = cleanId(rawId);
  if (!id) return { data: null, error: null };
  const { data, error } = await supabase.rpc('get_preorder', { p_id: id });
  if (!error) return { data: (Array.isArray(data) ? data[0] : data) || null, error: null };
  if (functionMissing(error)) {
    const res = await supabase.from('preorders').select('*').eq('id', id).maybeSingle();
    return { data: res.data, error: res.error };
  }
  return { data: null, error };
}

export async function fetchOrdersByIds(ids: string[]): Promise<Row[]> {
  const clean = Array.from(new Set(ids.map(cleanId).filter(Boolean))).slice(0, 100);
  if (clean.length === 0) return [];
  const { data, error } = await supabase.rpc('get_preorders', { p_ids: clean });
  if (!error) return (data as Row[]) || [];
  if (functionMissing(error)) {
    const res = await supabase.from('preorders').select('*').in('id', clean).order('created_at', { ascending: false });
    return res.data || [];
  }
  console.warn('Could not load orders:', error);
  return [];
}

/** Find orders by exact order number or by full WhatsApp number. */
export async function findOrders(query: string): Promise<Row[]> {
  const q = String(query || '').trim();
  if (!q) return [];
  const { data, error } = await supabase.rpc('find_preorders', { p_query: q });
  if (!error) return (data as Row[]) || [];
  if (functionMissing(error)) {
    const results: Row[] = [];
    const byId = await supabase.from('preorders').select('*').eq('id', cleanId(q).toUpperCase());
    if (byId.data) results.push(...byId.data);
    const digits = q.replace(/[^0-9]/g, '');
    if (digits.length >= 10) {
      const byPhone = await supabase.from('preorders').select('*').ilike('customer_phone', `%${digits.slice(-10)}%`);
      (byPhone.data || []).forEach((row) => {
        if (!results.some((r) => r.id === row.id)) results.push(row);
      });
    }
    return results;
  }
  console.warn('Could not search orders:', error);
  return [];
}

/** Create or update an order that has not been paid for yet. */
export async function saveCustomerOrder(record: Row): Promise<{ error: DbError }> {
  const { error } = await supabase.rpc('save_preorder', { p_order: record });
  if (!error) return { error: null };
  if (functionMissing(error)) {
    const res = await supabase.from('preorders').upsert([record]);
    return { error: res.error };
  }
  return { error };
}

/** Keep the email entered at checkout with this order (shows the order in My Account for that email). */
export async function saveOrderEmail(id: string, email: string): Promise<void> {
  const clean = (email || '').trim().toLowerCase();
  if (!id || !clean) return;
  try {
    await supabase.rpc('set_preorder_email', { p_id: cleanId(id), p_email: clean });
  } catch {
    /* checkout carries on even if this can't be saved */
  }
}

/** Mark an order as paid by the customer (awaiting Dainty confirmation), optionally with a receipt. */
export async function submitOrderPayment(
  id: string,
  customer?: { name?: string; phone?: string; address?: string } | null,
  receiptUrl?: string | null
): Promise<{ error: DbError }> {
  const { error } = await supabase.rpc('submit_preorder_payment', {
    p_id: cleanId(id),
    p_name: customer?.name || null,
    p_phone: customer?.phone || null,
    p_address: customer?.address || null,
    p_receipt_url: receiptUrl || null,
  });
  if (!error) return { error: null };
  if (functionMissing(error)) {
    const payload: Row = { status: 'awaiting_confirmation' };
    if (customer?.name) payload.customer_name = customer.name;
    if (customer?.phone) payload.customer_phone = customer.phone;
    if (customer?.address) payload.customer_address = customer.address;
    if (receiptUrl) {
      const existing = await supabase.from('preorders').select('admin_notes').eq('id', cleanId(id)).maybeSingle();
      const notes = String(existing.data?.admin_notes || '').replace(/<!--dainty_receipt:.*?-->/g, '').trim();
      payload.admin_notes = `${notes}\n<!--dainty_receipt:${receiptUrl}-->`.trim();
    }
    const res = await supabase.from('preorders').update(payload).eq('id', cleanId(id));
    return { error: res.error };
  }
  return { error };
}

/** Update the customer's name, phone and location on an unpaid order. */
export async function updateOrderCustomer(
  id: string,
  customer: { name?: string; phone?: string; address?: string }
): Promise<{ error: DbError }> {
  const { error } = await supabase.rpc('update_preorder_customer', {
    p_id: cleanId(id),
    p_name: customer.name || null,
    p_phone: customer.phone || null,
    p_address: customer.address || null,
  });
  if (!error) return { error: null };
  if (functionMissing(error)) {
    const res = await supabase
      .from('preorders')
      .update({ customer_name: customer.name, customer_phone: customer.phone, customer_address: customer.address })
      .eq('id', cleanId(id));
    return { error: res.error };
  }
  return { error };
}
