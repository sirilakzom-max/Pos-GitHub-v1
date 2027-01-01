// หน้าที่ไฟล์: หน้าต่างประวัติบิลในหน้าขาย (ดู พิมพ์ซ้ำ คืนสินค้า)
const METHODS = { CASH:'เงินสด', TRANSFER:'โอนเงิน', CREDIT:'ขายเชื่อ' };

// รวมบิลในเครื่องที่ยังไม่อยู่ในประวัติ กับประวัติจากเซิร์ฟเวอร์ เรียงใหม่ไปเก่า
export function mergeBills(localBills = [], history = []) {
  const known = new Set(history.map(row => row.bill_number));
  const local = localBills.filter(bill => !known.has(bill.billNumber))
    .map(bill => ({ ...bill, pending:bill.syncStatus === 'pending' }));
  const synced = history.map(row => ({
    id:row.id, billNumber:row.bill_number, createdAt:row.created_at, method:row.payment_method, status:row.status,
    subtotal:Number(row.subtotal || 0), discountAmount:Number(row.discount_amount || 0), total:Number(row.total || 0),
    items:row.bill_items || [], pending:false,
  }));
  return [...local, ...synced].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function canReturn(bill) {
  return !bill.pending && bill.status !== 'REFUNDED' && Date.now() - new Date(bill.createdAt) <= 3 * 86400000
    && bill.items.some(item => item.id && Number(item.returned_quantity || 0) < Number(item.quantity || 0));
}

export function createBillHistory({ $, esc, money, state, historyFeature, printReceipt, returnBill, showError }) {
  let query = '';

  function renderList() {
    const list = $('bill-history-list');
    if (!list) return;
    const bills = mergeBills(state.bills, state.salesHistory).filter(bill => String(bill.billNumber).toLowerCase().includes(query));
    list.innerHTML = bills.length ? bills.map(bill => `<div class="card stack"><div class="row between"><b>${money(bill.total)}</b><span class="muted">${esc(METHODS[bill.method] || bill.method)}${bill.pending ? ' · รอซิงก์' : bill.status === 'REFUNDED' ? ' · คืนแล้ว' : ''}</span></div><div class="muted" style="font-size:12px">${esc(bill.billNumber)} · ${new Date(bill.createdAt).toLocaleString('th-TH')}</div><details><summary>${bill.items.length} รายการ</summary>${bill.items.map(item => `<div class="row between"><span>${esc(item.item_name)} × ${esc(item.quantity)}</span><span>${money(item.quantity * item.unit_price)}</span></div>`).join('')}</details><div class="row"><button type="button" class="btn small grow" data-reprint="${esc(bill.billNumber)}">พิมพ์ใบเสร็จ</button>${canReturn(bill) ? `<button type="button" class="btn small grow" data-history-return="${esc(bill.id)}">คืนสินค้า</button>` : ''}</div></div>`).join('') : '<div class="empty">ไม่พบบิล</div>';
    $('bill-history-more').classList.toggle('hidden', !historyFeature.hasMoreHistory());
  }

  async function open() {
    query = '';
    const root = $('modal-root');
    root.innerHTML = `<div class="modal"><div class="modal-box stack"><div class="row between"><h2 style="margin:0;font-size:18px">ประวัติบิล</h2><button type="button" class="btn small" id="bill-history-close">ปิด</button></div><input id="bill-history-search" class="field" aria-label="ค้นหาเลขที่บิล" placeholder="ค้นหาเลขที่บิล"><div id="bill-history-list" class="stack"></div><button type="button" class="btn hidden" id="bill-history-more">โหลดบิลเก่าเพิ่ม</button></div></div>`;
    $('bill-history-close').onclick = () => root.innerHTML = '';
    $('bill-history-search').oninput = event => { query = event.target.value.trim().toLowerCase(); renderList(); };
    $('bill-history-more').onclick = () => historyFeature.loadMoreHistory().then(renderList).catch(showError);
    $('bill-history-list').onclick = event => {
      const reprint = event.target.closest('[data-reprint]');
      const back = event.target.closest('[data-history-return]');
      if (back) return returnBill(back.dataset.historyReturn);
      if (!reprint) return;
      const bill = mergeBills(state.bills, state.salesHistory).find(row => row.billNumber === reprint.dataset.reprint);
      if (bill) printReceipt(bill, null);
    };
    renderList();
    try { await historyFeature.refreshHistory(); renderList(); }
    catch (error) { console.warn('[SMART-POS] bill history uses saved data:', error.message || error); }
  }

  return { open };
}
