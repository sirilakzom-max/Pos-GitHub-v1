// หน้าที่ไฟล์: สร้างลูกค้า ผู้จำหน่าย และหมวดหมู่
import { newId } from "../core/config.js";
import { getState } from "./repository.js";

export function addCustomer({ name, phone = '', address = '', creditLimit = 50000 }) {
  const customer = { id: newId(), name: String(name || '').trim(), phone, address, creditLimit: Number(creditLimit || 0), debt: 0, openingDebt: 0, debtSeeded: false, active: true, dirty: true, serverSynced: false };
  if (!customer.name) throw new Error('กรุณาระบุชื่อลูกค้า');
  if (!(customer.creditLimit >= 0)) throw new Error('วงเงินเครดิตไม่ถูกต้อง');
  getState().customers.unshift(customer);
  return customer;
}

export function addSupplier({ name, phone = '', address = '' }) {
  const supplier = { id: newId(), name: String(name || '').trim(), phone, address, dirty: true, serverSynced: false };
  if (!supplier.name) throw new Error('กรุณาระบุชื่อซัพพลายเออร์');
  getState().suppliers.unshift(supplier);
  return supplier;
}

export function addCategory({ name, parentId = null }) {
  const category = { id: newId(), name: String(name || '').trim(), parentId: parentId || null, icon: '📁', color: '#4f46e5', displayOrder: getState().categories.length + 1, dirty: true, serverSynced: false };
  if (!category.name) throw new Error('กรุณาระบุชื่อหมวดหมู่');
  if (parentId && !getState().categories.some(c => c.id === parentId && !c.parentId)) throw new Error('เลือกหมวดหลักที่ถูกต้อง');
  if (getState().categories.some(c => (c.parentId || null) === (parentId || null) && c.name.trim().toLocaleLowerCase('th') === category.name.toLocaleLowerCase('th'))) throw new Error('ชื่อหมวดหมู่ซ้ำในระดับเดียวกัน');
  getState().categories.push(category);
  return category;
}

