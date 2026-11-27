/*
 * MIT License
 * Copyright (c) 2026 shihaowei49-cloud contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * See LICENSE for the full license text.
 */

const BASIS_POINTS = 10_000n;
const MILE_SCALE = 1_000n;
const MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);

function cents(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(field + ' must be a nonnegative safe integer in cents');
  }
  return value;
}

function outputCents(value, field) {
  if (value > MAX_SAFE_CENTS || value < -MAX_SAFE_CENTS) {
    throw new RangeError(field + ' exceeds the safe integer cent range');
  }
  return Number(value);
}

function basisPoints(value, field) {
  if (!Number.isInteger(value) || value < 0 || value > 10_000) {
    throw new RangeError(field + ' must be an integer from 0 to 10000');
  }
  return BigInt(value);
}

function scaledMiles(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(field + ' must be a nonnegative number');
  }
  const [whole, fraction = ''] = String(value).split('.');
  if (!/^\d+$/.test(whole) || fraction.length > 3 || !/^\d*$/.test(fraction)
      || value > Number.MAX_SAFE_INTEGER) {
    throw new RangeError(field + ' must have at most three decimal places and be in range');
  }
  return BigInt(whole) * MILE_SCALE + BigInt(fraction.padEnd(3, '0'));
}

function roundedCents(numerator, divisor, field) {
  return outputCents((numerator + divisor / 2n) / divisor, field);
}

function requireRecord(value, field) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(field + ' must be an object');
  }
  return value;
}

function text(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(field + ' must be a nonempty string');
  }
  return value;
}

function accessorialType(value) {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(value)) {
    throw new TypeError('Accessorial type must be a lowercase code such as detention');
  }
  return value;
}

function accessorialAmounts(lines, field) {
  if (!Array.isArray(lines)) throw new TypeError(field + ' must be an array');
  const amounts = new Map();
  for (const { type, amountCents } of lines) {
    accessorialType(type);
    if (amounts.has(type)) throw new RangeError(field + ' contains a duplicate type: ' + type);
    amounts.set(type, cents(amountCents, field + ' amount for ' + type));
  }
  return amounts;
}

function accessorialEvidence(items) {
  if (!Array.isArray(items)) throw new TypeError('accessorialEvidence must be an array');
  const evidence = new Map();
  for (const { type, reference } of items) {
    accessorialType(type);
    if (evidence.has(type)) throw new RangeError('Duplicate evidence type: ' + type);
    evidence.set(type, text(reference, 'Evidence reference for ' + type));
  }
  return evidence;
}

function expectedFuel(term, linehaul, confirmedMiles) {
  if (term === undefined) return 0;
  requireRecord(term, 'rateConfirmation.fuelSurcharge');
  switch (term.type) {
    case 'perMile': {
      if (confirmedMiles === undefined) {
        throw new RangeError('Per-mile fuel surcharge requires rateConfirmation.miles');
      }
      const rate = cents(term.centsPerMile, 'fuelSurcharge.centsPerMile');
      return roundedCents(confirmedMiles * BigInt(rate), MILE_SCALE, 'Expected fuel surcharge');
    }
    case 'percentage': {
      const rate = basisPoints(term.basisPoints, 'fuelSurcharge.basisPoints');
      return roundedCents(BigInt(linehaul) * rate, BASIS_POINTS, 'Expected fuel surcharge');
    }
    default:
      throw new RangeError('Fuel surcharge type must be perMile or percentage');
  }
}

function compareCharge(category, type, expectedCents, billedCents, toleranceCents) {
  const varianceCents = billedCents - expectedCents;
  let status = 'match';
  if (varianceCents !== 0) {
    if (Math.abs(varianceCents) <= toleranceCents) status = 'within_tolerance';
    else status = varianceCents > 0 ? 'overcharge' : 'short_pay';
  }
  return { category, type, expectedCents, billedCents, toleranceCents, varianceCents, status };
}

/**
 * Compare normalized invoice, bill of lading, and rate confirmation records.
 * Charge variances are billed minus expected. Payment variance is paid minus expected.
 */
export function auditFreight({ invoice, billOfLading, rateConfirmation, rules = {} } = {}) {
  requireRecord(invoice, 'invoice');
  requireRecord(billOfLading, 'billOfLading');
  requireRecord(rateConfirmation, 'rateConfirmation');
  requireRecord(rules, 'rules');

  const issues = [];
  const loadId = text(rateConfirmation.loadId, 'rateConfirmation.loadId');
  for (const [document, record] of [['invoice', invoice], ['billOfLading', billOfLading]]) {
    const actual = text(record.loadId, document + '.loadId');
    if (actual !== loadId) {
      issues.push({ code: 'load_id_mismatch', document, expected: loadId, actual });
    }
  }
  const bolNumber = text(billOfLading.bolNumber, 'billOfLading.bolNumber');
  for (const [document, actual] of [
    ['invoice', text(invoice.bolNumber, 'invoice.bolNumber')],
    ['rateConfirmation', rateConfirmation.bolNumber],
  ]) {
    if (document === 'rateConfirmation' && actual === undefined) continue;
    text(actual, document + '.bolNumber');
    if (actual !== bolNumber) {
      issues.push({ code: 'bol_number_mismatch', document, expected: bolNumber, actual });
    }
  }

  const confirmedMiles = rateConfirmation.miles === undefined ? undefined
    : scaledMiles(rateConfirmation.miles, 'rateConfirmation.miles');
  if (billOfLading.miles !== undefined) {
    const bolMiles = scaledMiles(billOfLading.miles, 'billOfLading.miles');
    if (confirmedMiles !== undefined && confirmedMiles !== bolMiles) {
      issues.push({ code: 'mileage_mismatch', document: 'billOfLading',
        expected: rateConfirmation.miles, actual: billOfLading.miles });
    }
  }

  const expectedLinehaul = cents(rateConfirmation.linehaulCents, 'rateConfirmation.linehaulCents');
  const rows = [
    compareCharge('linehaul', 'linehaul', expectedLinehaul,
      cents(invoice.linehaulCents, 'invoice.linehaulCents'), 0),
    compareCharge('fuel', 'fuel_surcharge',
      expectedFuel(rateConfirmation.fuelSurcharge, expectedLinehaul, confirmedMiles),
      cents(invoice.fuelSurchargeCents === undefined ? 0 : invoice.fuelSurchargeCents,
        'invoice.fuelSurchargeCents'), 0),
  ];

  const { accessorialTolerancesCents = {} } = rules;
  const tolerances = new Map();
  for (const [type, amount] of Object.entries(
    requireRecord(accessorialTolerancesCents, 'accessorialTolerancesCents'),
  )) {
    tolerances.set(accessorialType(type), cents(amount, 'Tolerance for ' + type));
  }
  const billed = accessorialAmounts(
    invoice.accessorials === undefined ? [] : invoice.accessorials, 'invoice.accessorials',
  );
  const authorized = accessorialAmounts(
    rateConfirmation.accessorials === undefined ? [] : rateConfirmation.accessorials,
    'rateConfirmation.accessorials',
  );
  const bolMatches = !issues.some(({ code, document }) => code === 'bol_number_mismatch'
    || (code === 'load_id_mismatch' && document === 'billOfLading'));
  const evidence = accessorialEvidence(
    billOfLading.accessorialEvidence === undefined ? [] : billOfLading.accessorialEvidence,
  );
  for (const type of new Set([...authorized.keys(), ...billed.keys()])) {
    const billedCents = billed.get(type) ?? 0;
    const reference = bolMatches ? (evidence.get(type) ?? null) : null;
    const authorizedCents = authorized.get(type) ?? null;
    const expectedCents = reference === null ? 0 : authorizedCents ?? 0;
    const row = compareCharge('accessorial', type, expectedCents, billedCents, tolerances.get(type) ?? 0);
    if (billedCents > 0 && authorizedCents === null) row.status = 'unauthorized';
    else if (billedCents > 0 && reference === null) row.status = 'missing_evidence';
    rows.push({ ...row, authorizedCents, evidenceReference: reference });
  }

  let expectedTotal = 0n;
  let invoicedTotal = 0n;
  let overcharge = 0n;
  let shortPay = 0n;
  for (const row of rows) {
    expectedTotal += BigInt(row.expectedCents);
    invoicedTotal += BigInt(row.billedCents);
    // Preserve both directions even when they offset in the invoice total.
    if (row.status !== 'within_tolerance') {
      overcharge += BigInt(Math.max(0, row.varianceCents));
      shortPay += BigInt(Math.max(0, -row.varianceCents));
    }
  }
  const expectedTotalCents = outputCents(expectedTotal, 'Expected total');
  const invoicedTotalCents = outputCents(invoicedTotal, 'Invoice total');
  if (invoice.totalCents !== undefined) {
    const actual = cents(invoice.totalCents, 'invoice.totalCents');
    if (actual !== invoicedTotalCents) {
      issues.push({ code: 'invoice_total_mismatch', document: 'invoice',
        expected: invoicedTotalCents, actual });
    }
  }
  const paidCents = invoice.paidCents === undefined ? null : cents(invoice.paidCents, 'invoice.paidCents');
  const paymentVarianceCents = paidCents === null ? null : paidCents - expectedTotalCents;
  const needsReview = issues.length > 0 || overcharge !== 0n || shortPay !== 0n
    || (paymentVarianceCents !== null && paymentVarianceCents !== 0);

  return {
    loadId, bolNumber, needsReview, issues, rows,
    expectedTotalCents,
    invoicedTotalCents,
    varianceCents: invoicedTotalCents - expectedTotalCents,
    overchargeCents: Number(overcharge),
    shortPayCents: Number(shortPay),
    paidCents,
    paymentVarianceCents,
    paymentShortPayCents: paidCents === null ? null : Math.max(0, -paymentVarianceCents),
    paymentOverpayCents: paidCents === null ? null : Math.max(0, paymentVarianceCents),
  };
}

/** Apply the agreed share to each earnings category before itemized deductions. */
export function calculateDriverSettlement({
  linehaulCents,
  fuelSurchargeCents = 0,
  accessorialCents = 0,
  driverShareBps = 10_000,
  fuelShareBps = 10_000,
  accessorialShareBps = 10_000,
  deductions = [],
} = {}) {
  const earningsCents = {};
  for (const [category, amount, share, shareField] of [
    ['linehaul', linehaulCents, driverShareBps, 'driverShareBps'],
    ['fuelSurcharge', fuelSurchargeCents, fuelShareBps, 'fuelShareBps'],
    ['accessorial', accessorialCents, accessorialShareBps, 'accessorialShareBps'],
  ]) {
    earningsCents[category] = roundedCents(
      BigInt(cents(amount, category + 'Cents')) * basisPoints(share, shareField),
      BASIS_POINTS, category + ' earnings',
    );
  }
  const gross = Object.values(earningsCents).reduce((sum, amount) => sum + BigInt(amount), 0n);
  if (!Array.isArray(deductions)) throw new TypeError('deductions must be an array');
  let deducted = 0n;
  const deductionLines = [];
  for (const { label, amountCents } of deductions) {
    text(label, 'Deduction label');
    deducted += BigInt(cents(amountCents, 'Deduction amount'));
    deductionLines.push({ label, amountCents });
  }
  return {
    earningsCents,
    grossPayCents: outputCents(gross, 'Gross pay'),
    deductions: deductionLines,
    totalDeductionsCents: outputCents(deducted, 'Total deductions'),
    netPayCents: outputCents(gross - deducted, 'Net pay'),
  };
}
