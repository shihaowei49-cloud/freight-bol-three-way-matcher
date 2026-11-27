import assert from 'node:assert/strict';
import test from 'node:test';
import { auditFreight, calculateDriverSettlement } from '../src/index.js';

function load() {
  return {
    invoice: {
      loadId: 'L-14', bolNumber: 'B-14', linehaulCents: 150_000, fuelSurchargeCents: 21_743,
      accessorials: [
        { type: 'detention', amountCents: 7_550 },
        { type: 'lumper', amountCents: 6_000 },
        { type: 'layover', amountCents: 10_000 },
      ],
    },
    billOfLading: {
      loadId: 'L-14', bolNumber: 'B-14', miles: 505.65,
      accessorialEvidence: [
        { type: 'detention', reference: 'Signed gate times' },
        { type: 'lumper', reference: 'Receipt 024' },
        { type: 'layover', reference: 'Approval 491' },
      ],
    },
    rateConfirmation: {
      loadId: 'L-14', bolNumber: 'B-14', miles: 505.65,
      linehaulCents: 150_000, fuelSurcharge: { type: 'perMile', centsPerMile: 43 },
      accessorials: [
        { type: 'detention', amountCents: 7_500 },
        { type: 'lumper', amountCents: 6_000 },
        { type: 'layover', amountCents: 10_000 },
      ],
    },
    rules: { accessorialTolerancesCents: { detention: 50 } },
  };
}

test('agreed fractional miles produce the correct surcharge and tolerances are inclusive', () => {
  const result = auditFreight(load());
  assert.equal(result.expectedTotalCents, 195_243);
  assert.equal(result.invoicedTotalCents, 195_293);
  assert.equal(result.varianceCents, 50);
  assert.equal(result.needsReview, false);
  assert.equal(result.rows[1].expectedCents, 21_743);
  assert.equal(result.rows[2].status, 'within_tolerance');
  assert.equal(result.rows[2].evidenceReference, 'Signed gate times');
  assert.equal(result.overchargeCents, 0);
  assert.equal(result.paymentShortPayCents, null);
});

test('percentage and per-mile surcharge round half a cent up using agreed inputs', () => {
  const input = load();
  input.rateConfirmation.linehaulCents = 1_005;
  input.invoice.linehaulCents = 1_000;
  input.rateConfirmation.fuelSurcharge = { type: 'percentage', basisPoints: 1_000 };
  input.invoice.fuelSurchargeCents = 100;
  const percentage = auditFreight(input);
  assert.equal(percentage.rows[1].expectedCents, 101);
  assert.equal(percentage.rows[1].status, 'short_pay');
  input.rateConfirmation.miles = 1.5;
  input.rateConfirmation.fuelSurcharge = { type: 'perMile', centsPerMile: 1 };
  assert.equal(auditFreight(input).rows[1].expectedCents, 2);
});

test('flags all three document links, mileage and an incorrect printed total', () => {
  const input = load();
  input.invoice.loadId = 'L-15';
  input.billOfLading.loadId = 'L-16';
  input.invoice.bolNumber = 'B-15';
  input.rateConfirmation.bolNumber = 'B-16';
  input.billOfLading.miles++;
  input.invoice.totalCents = 1;
  const result = auditFreight(input);
  assert.deepEqual(result.issues.map(({ code, document }) => [code, document]), [
    ['load_id_mismatch', 'invoice'], ['load_id_mismatch', 'billOfLading'],
    ['bol_number_mismatch', 'invoice'], ['bol_number_mismatch', 'rateConfirmation'],
    ['mileage_mismatch', 'billOfLading'], ['invoice_total_mismatch', 'invoice'],
  ]);
  assert.equal(result.needsReview, true);
  assert.equal(result.rows[1].expectedCents, 21_743);
});

test('a mismatched bill of lading cannot substantiate a $75 detention charge', async (t) => {
  for (const [document, field, value] of [
    ['billOfLading', 'loadId', 'L-99'],
    ['invoice', 'bolNumber', 'B-99'],
    ['rateConfirmation', 'bolNumber', 'B-99'],
  ]) {
    await t.test(`${document}.${field} mismatch`, () => {
      const input = load();
      input[document][field] = value;
      input.invoice.accessorials = [{ type: 'detention', amountCents: 7_500 }];
      input.rateConfirmation.accessorials = [{ type: 'detention', amountCents: 7_500 }];
      input.rules.accessorialTolerancesCents.detention = 7_500;

      const result = auditFreight(input);
      const detention = result.rows.find(({ type }) => type === 'detention');
      assert.equal(detention.expectedCents, 0);
      assert.equal(detention.status, 'missing_evidence');
      assert.equal(detention.evidenceReference, null);
      assert.equal(result.overchargeCents, 7_500);
      assert.equal(result.expectedTotalCents, 171_743);
    });
  }
});

test('unauthorized and unsupported accessorials need review even inside a tolerance', () => {
  const input = load();
  input.invoice.accessorials.push({ type: 'washout', amountCents: 30 });
  input.billOfLading.accessorialEvidence = input.billOfLading.accessorialEvidence.filter(
    ({ type }) => type !== 'lumper',
  );
  input.rules.accessorialTolerancesCents.lumper = 6_000;
  input.rules.accessorialTolerancesCents.washout = 100;
  const result = auditFreight(input);
  const rows = new Map(result.rows.map((row) => [row.type, row]));
  assert.equal(rows.get('washout').status, 'unauthorized');
  assert.equal(rows.get('lumper').status, 'missing_evidence');
  assert.equal(rows.get('lumper').authorizedCents, 6_000);
  assert.equal(rows.get('lumper').expectedCents, 0);
  assert.equal(result.overchargeCents, 6_030);
  assert.equal(result.needsReview, true);
});

test('a net-zero invoice preserves opposite variances and a separate payment shortage', () => {
  const input = load();
  input.invoice.linehaulCents += 100;
  input.invoice.accessorials[0].amountCents = 7_400;
  input.invoice.paidCents = 190_000;
  const result = auditFreight(input);
  assert.equal(result.varianceCents, 0);
  assert.equal(result.overchargeCents, 100);
  assert.equal(result.shortPayCents, 100);
  assert.equal(result.paymentVarianceCents, -5_243);
  assert.equal(result.paymentShortPayCents, 5_243);
  assert.equal(result.paymentOverpayCents, 0);
});

test('evidenced accessorials omitted from an invoice show a shortage', () => {
  const input = load();
  input.invoice.accessorials.pop();
  assert.equal(auditFreight(input).shortPayCents, 10_000);
  input.billOfLading.accessorialEvidence.pop();
  assert.equal(auditFreight(input).shortPayCents, 0);
});

test('supports an invoice with linehaul only and checks overpayment if supplied', () => {
  const identity = { loadId: 'L-1', bolNumber: 'B-1' };
  const contract = { loadId: 'L-1', linehaulCents: 10_000 };
  const result = auditFreight({
    invoice: { ...identity, linehaulCents: 10_000, paidCents: 10_001 },
    billOfLading: identity, rateConfirmation: contract,
  });
  assert.equal(result.expectedTotalCents, 10_000);
  assert.equal(result.paymentOverpayCents, 1);
  assert.equal(result.needsReview, true);
});

test('rejects invalid charges, ambiguous duplicate lines and incomplete per-mile terms', () => {
  const input = load();
  input.invoice.linehaulCents = -1;
  assert.throws(() => auditFreight(input), /safe integer/);
  input.invoice.linehaulCents = 150_000;
  input.invoice.accessorials.push(input.invoice.accessorials[0]);
  assert.throws(() => auditFreight(input), /duplicate type: detention/);
  input.invoice.accessorials.pop();
  assert.throws(() => auditFreight({ ...input, rateConfirmation: {
    ...input.rateConfirmation, miles: undefined,
  } }), /requires rateConfirmation.miles/);
  input.rateConfirmation.linehaulCents = Number.MAX_SAFE_INTEGER;
  assert.throws(() => auditFreight(input), /Expected total exceeds/);
});

test('settlement itemizes earnings shares and deductions without mutating input', () => {
  const deductions = Object.freeze([
    Object.freeze({ label: 'Fuel advance', amountCents: 15_000 }),
    Object.freeze({ label: 'Trailer lease', amountCents: 7_000 }),
  ]);
  const result = calculateDriverSettlement({
    linehaulCents: 150_000, driverShareBps: 7_500,
    fuelSurchargeCents: 21_743, accessorialCents: 23_500, accessorialShareBps: 5_000, deductions,
  });
  assert.deepEqual(result, {
    earningsCents: { linehaul: 112_500, fuelSurcharge: 21_743, accessorial: 11_750 },
    grossPayCents: 145_993, deductions, totalDeductionsCents: 22_000, netPayCents: 123_993,
  });
});

test('settlements preserve negative balances, round half-cents and reject overflow', () => {
  assert.equal(calculateDriverSettlement({
    linehaulCents: 101, driverShareBps: 5_000,
    deductions: [{ label: 'Advance', amountCents: 100 }],
  }).netPayCents, -49);
  assert.throws(() => calculateDriverSettlement({
    linehaulCents: Number.MAX_SAFE_INTEGER, fuelSurchargeCents: 1,
  }), /Gross pay exceeds/);
  assert.throws(() => calculateDriverSettlement({ linehaulCents: 1, driverShareBps: 10_001 }), /0 to 10000/);
});
