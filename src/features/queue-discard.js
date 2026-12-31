// หน้าที่ไฟล์: ย้อนผลในเครื่องเมื่อยกเลิกรายการค้างส่ง
import { roundMoney } from '../core/config.js';

// ชนิดที่ย้อนค่าในเครื่องได้ไม่ครบ ต้องดึงข้อมูลจริงจากเซิร์ฟเวอร์หลังยกเลิก (จึงต้องออนไลน์)
export const needsServerRefresh = type => ['receive-goods', 'adjust-stock', 'pay-payable', 'delete-entity'].includes(type);

export function revertOperation(state, operation) {
  const products = new Map(), customers = new Map(), salesHistory = new Map(), payables = new Map();
  const del = { bills: [], cashEntries: [], purchaseHistory: [] };
  const args = operation.args || {};
  const moveStock = (item, sign) => {
    const product = state.products.find(p => p.variants.some(v => v.id === item.variant_id));
    const variant = product?.variants.find(v => v.id === item.variant_id);
    if (!variant) return;
    const ratio = item.fraction_id ? Number(variant.fractions?.find(f => f.id === item.fraction_id)?.ratio || 1) : 1;
    variant.stock = Math.round((Number(variant.stock || 0) + sign * Number(item.quantity) / ratio) * 1e6) / 1e6;
    products.set(product.id, product);
  };
  const addDebt = (id, amount) => {
    const customer = state.customers.find(c => c.id === id);
    if (!customer) return;
    customer.debt = roundMoney(Math.max(0, Number(customer.debt || 0) + amount));
    customers.set(customer.id, customer);
  };
  const dropCashEntry = () => {
    state.cashEntries = state.cashEntries.filter(row => row.id !== operation.localId);
    if (operation.localId) del.cashEntries.push(operation.localId);
  };

  if (operation.type === 'sale') {
    const bill = state.bills.find(row => row.billNumber === operation.billNumber);
    if (bill) {
      for (const item of bill.items) moveStock(item, 1);
      if (bill.method === 'CREDIT' && bill.customerId) addDebt(bill.customerId, -bill.total);
      state.bills = state.bills.filter(row => row !== bill);
      del.bills.push(bill.id);
    }
  } else if (operation.type === 'cash-entry') {
    dropCashEntry();
  } else if (operation.type === 'customer-payment') {
    addDebt(args.p_customer_id, Number(args.p_amount || 0));
    dropCashEntry();
  } else if (operation.type === 'return') {
    state.pendingReturns = state.pendingReturns.filter(row => row.returnRef !== args.p_return_ref);
    const bill = state.salesHistory.find(row => row.id === args.p_bill_id);
    for (const item of args.p_items || []) {
      const billItem = bill?.bill_items?.find(row => row.id === item.bill_item_id);
      if (billItem) billItem.returned_quantity = Math.max(0, Number(billItem.returned_quantity || 0) - Number(item.quantity || 0));
      moveStock(item, -1);
    }
    if (bill) {
      if (!bill.bill_items.every(item => Number(item.returned_quantity || 0) >= Number(item.quantity))) bill.status = 'COMPLETED';
      salesHistory.set(bill.id, bill);
    }
  } else if (operation.type === 'receive-goods') {
    for (const item of args.p_items || []) moveStock(item, -1);
    state.purchaseHistory = state.purchaseHistory.filter(row => row.clientRef !== args.p_client_ref);
    del.purchaseHistory.push(args.p_client_ref);
  } else if (operation.type === 'adjust-stock') {
    if (args.p_mode === 'ADD') moveStock({ variant_id: args.p_variant_id, quantity: args.p_value }, -1);
  } else if (operation.type === 'pay-payable') {
    const payable = state.payables.find(row => row.id === args.p_payable_id);
    if (payable) { payable.status = 'UNPAID'; payables.set(payable.id, payable); }
    dropCashEntry();
  }
  return { products: [...products.values()], customers: [...customers.values()], salesHistory: [...salesHistory.values()], payables: [...payables.values()], del };
}
