'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const coupons = require('../lib/coupons');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');

// These fixtures stay in memory; tests deliberately do not import lib/store.js.
function checkoutItems() {
  return [
    { id: 1, sku: 'RICE-1', name: 'Rice', hsn: '1006', price: 100, qty: 1 },
    { id: 2, sku: 'TEA-1', name: 'Tea', hsn: '0902', price: 100, qty: 1 }
  ];
}

function billedOrder(items, couponCode) {
  const coupon = coupons.normalizeCode(couponCode);
  const totals = pricing.computeTotals(items, coupon);

  return {
    id: 1001,
    date: '29/11/2026',
    status: 'completed',
    customer: 'In-memory customer',
    paymentMode: 'cash',
    coupon,
    items,
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total
  };
}

test('checkout applies HSN slabs after proportionally apportioning coupon discount', () => {
  const items = checkoutItems();
  const totals = pricing.computeTotals(items, 'WELCOME');

  assert.equal(totals.subtotal, 200);
  assert.equal(totals.discount, 10);
  assert.equal(totals.taxable, 190);
  assert.equal(totals.tax, 21.85);
  assert.equal(totals.cgst, 10.93);
  assert.equal(totals.sgst, 10.92);
  assert.equal(totals.total, 211.85);
  assert.deepEqual(totals.lines.map((line) => ({
    hsn: line.hsn,
    gstPercent: line.gstPercent,
    discount: line.discount,
    taxable: line.taxable,
    tax: line.tax
  })), [
    { hsn: '1006', gstPercent: 5, discount: 5, taxable: 95, tax: 4.75 },
    { hsn: '0902', gstPercent: 18, discount: 5, taxable: 95, tax: 17.1 }
  ]);
});

test('invoice uses checkout HSN slabs and post-discount taxable values', () => {
  const order = billedOrder(checkoutItems(), 'WELCOME');
  const figures = invoice.computeInvoiceFigures(order);

  // routes/orders.js stores hsn on order lines but does not store gstRate.
  assert.equal(Object.hasOwn(order.items[0], 'gstRate'), false);
  assert.deepEqual(figures.rows.map((row) => ({
    hsn: row.hsn,
    gstPercent: row.gstPercent,
    line: row.line,
    lineTax: row.lineTax
  })), [
    { hsn: '1006', gstPercent: 5, line: 100, lineTax: 4.75 },
    { hsn: '0902', gstPercent: 18, line: 100, lineTax: 17.1 }
  ]);
  assert.equal(figures.subtotal, 200);
  assert.equal(figures.tax, 21.85);
  assert.equal(figures.discount, 10);
  assert.equal(figures.cgst, 10.93);
  assert.equal(figures.sgst, 10.92);
  assert.equal(figures.total, 211.85);
});

test('invoice honors checkout coupon validation and max-discount rules', () => {
  const items = [{ id: 3, sku: 'BULK', name: 'Bulk rice', hsn: '1006', price: 3000, qty: 1 }];
  const order = billedOrder(items, 'WHOLESALE15');
  const checkout = pricing.computeTotals(items, 'WHOLESALE15');
  const invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.equal(checkout.discount, 400); // Checkout caps this coupon at ₹400.
  assert.equal(invoiceFigures.tax, 130); // 5% GST on the ₹2,600 post-discount taxable value.
  assert.equal(invoiceFigures.discount, 400); // Checkout caps this coupon at ₹400.
  assert.equal(invoiceFigures.total, 2730);

  const expiredItems = [{ id: 4, sku: 'PROMO', name: 'Promo item', hsn: '1006', price: 1000, qty: 1 }];
  assert.equal(coupons.validate('DIWALI20', 1000).valid, false);
  assert.equal(pricing.computeTotals(expiredItems, 'DIWALI20').discount, 0);
  assert.equal(invoice.computeInvoiceFigures(billedOrder(expiredItems, 'DIWALI20')).discount, 0);
});

test('printable invoice agrees with the in-memory billed total', () => {
  const order = billedOrder(checkoutItems(), 'WELCOME');
  const html = invoice.render(order);

  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
  assert.match(html, /GST Amt/);
  assert.match(html, /GST %/);
});
