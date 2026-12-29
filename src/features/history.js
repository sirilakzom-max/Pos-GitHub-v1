// หน้าที่ไฟล์: โหลดและแสดงประวัติบิลจาก Supabase
export function createHistoryFeature({ $, esc, money, state, queueList, saveState, getSupabase }) {
  const historyPageSize = 50;
  const historySelect = 'id,bill_number,total,subtotal,discount_amount,payment_method,created_at,status,customer_id,bill_items(id,product_id,variant_id,fraction_id,item_name,quantity,unit_price,returned_quantity)';
  let historyCursor = null;
  let historyHasMore = false;

  function renderHistory() { /* ประวัติบิลแสดงผ่านหน้าต่าง bill-history.js */ }

  async function applyFirstHistoryPage(rows) {
    const pendingReturnIds = new Set((await queueList()).filter(operation => operation.type === 'return').map(operation => operation.args.p_bill_id));
    const localById = new Map(state.salesHistory.map(row => [row.id, row]));
    state.salesHistory = rows.map(remote => {
      const local = localById.get(remote.id);
      return pendingReturnIds.has(remote.id) && local ? { ...remote, bill_items:local.bill_items } : remote;
    });
    historyCursor = rows.length ? rows[rows.length - 1].created_at : null;
    historyHasMore = rows.length === historyPageSize;
    await saveState({ salesHistory:true, meta:false });
  }

  async function loadMoreHistory() {
    if (!historyCursor || !navigator.onLine) return;
    const client = await getSupabase();
    const { data, error } = await client.from('bills').select(historySelect).order('created_at', { ascending:false }).lt('created_at', historyCursor).limit(historyPageSize);
    if (error) throw error;
    const known = new Set(state.salesHistory.map(row => row.id));
    const fresh = (data || []).filter(row => !known.has(row.id));
    state.salesHistory.push(...fresh);
    historyCursor = data?.length ? data[data.length - 1].created_at : historyCursor;
    historyHasMore = (data || []).length === historyPageSize;
    await saveState({ salesHistory:fresh, meta:false });
  }

  async function refreshHistory() {
    if (!navigator.onLine) return;
    const client = await getSupabase();
    const { data, error } = await client.from('bills').select(historySelect).order('created_at', { ascending:false }).limit(historyPageSize);
    if (error) throw error;
    await applyFirstHistoryPage(data || []);
  }

  return { renderHistory, loadMoreHistory, refreshHistory, hasMoreHistory:() => historyHasMore && navigator.onLine };
}
