import { auditFreight, calculateDriverSettlement } from './lib.js';

function sampleLoad() {
  const identity = { loadId: 'L-142', bolNumber: 'BOL-773' };
  return {
    invoice: {
      ...identity, linehaulCents: 150_000, fuelSurchargeCents: 21_743,
      accessorials: [
        { type: 'detention', amountCents: 7_550 },
        { type: 'lumper', amountCents: 6_000 },
        { type: 'layover', amountCents: 10_000 },
      ],
    },
    billOfLading: {
      ...identity, miles: 505.65,
      accessorialEvidence: [
        { type: 'detention', reference: 'Signed gate record' },
        { type: 'lumper', reference: 'Receipt 024' },
        { type: 'layover', reference: 'Approval 491' },
      ],
    },
    rateConfirmation: {
      ...identity, miles: 505.65, linehaulCents: 150_000,
      fuelSurcharge: { type: 'perMile', centsPerMile: 43 },
      accessorials: [
        { type: 'detention', amountCents: 7_500 },
        { type: 'lumper', amountCents: 6_000 },
        { type: 'layover', amountCents: 10_000 },
      ],
    },
    rules: { accessorialTolerancesCents: { detention: 50 } },
    settlement: {
      driverShareBps: 7_500,
      deductions: [
        { label: 'Fuel advance', amountCents: 15_000 },
        { label: 'Trailer lease', amountCents: 7_000 },
      ],
    },
  };
}
const presets = {
  perMile: sampleLoad(),
  percent: sampleLoad(),
  evidence: sampleLoad(),
  offsets: sampleLoad(),
};
presets.percent.rateConfirmation.fuelSurcharge = { type: 'percentage', basisPoints: 1_450 };
presets.percent.invoice.fuelSurchargeCents = 21_750;
presets.evidence.billOfLading.accessorialEvidence.splice(1, 1);
presets.offsets.invoice.linehaulCents += 100;
presets.offsets.invoice.accessorials[0].amountCents = 7_400;
presets.offsets.invoice.paidCents = 190_000;

const form = document.querySelector('#calculator');
const preset = document.querySelector('#preset');
const input = document.querySelector('#input');
const error = document.querySelector('#error');
const status = document.querySelector('#status');
const result = document.querySelector('#result');

const chargeNames = { linehaul: 'Linehaul', fuel_surcharge: 'Fuel surcharge' };
const earningsNames = { linehaul: 'Linehaul share', fuelSurcharge: 'Fuel share', accessorial: 'Accessorial share' };

function element(tag, label) {
  const node = document.createElement(tag);
  if (label !== undefined) node.textContent = label;
  return node;
}

function usd(cents) {
  const sign = cents < 0 ? '-' : '';
  const value = BigInt(Math.abs(cents));
  return sign + '$' + (value / 100n).toLocaleString('en-US') + '.' + String(value % 100n).padStart(2, '0');
}

function appendMetrics(values) {
  const list = element('dl');
  list.className = 'metrics';
  for (const [label, value] of values) {
    const item = element('div');
    item.append(element('dt', label), element('dd', usd(value)));
    list.append(item);
  }
  result.append(list);
}

function appendTable(caption, columns, rows) {
  const table = element('table');
  const head = table.createTHead().insertRow();
  for (const column of columns) {
    const cell = element('th', column);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.append(element('td', value));
  }
  table.createCaption().textContent = caption;
  const wrapper = element('div');
  wrapper.className = 'table-scroll';
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute('aria-label', caption);
  wrapper.append(table);
  result.append(wrapper);
}

function settlementFor(terms, rows) {
  if (terms === undefined) return null;
  if (terms === null || typeof terms !== 'object' || Array.isArray(terms)) {
    throw new TypeError('settlement must be an object');
  }
  const [linehaul, fuel, ...accessorials] = rows;
  return calculateDriverSettlement({
    ...terms,
    linehaulCents: linehaul.expectedCents,
    fuelSurchargeCents: fuel.expectedCents,
    accessorialCents: accessorials.reduce((total, row) => total + row.expectedCents, 0),
  });
}

function calculate() {
  result.replaceChildren();
  error.hidden = true;
  error.textContent = '';
  status.textContent = '';
  try {
    const config = JSON.parse(input.value);
    const report = auditFreight(config);
    const settlement = settlementFor(config.settlement, report.rows);
    status.textContent = report.needsReview ? 'Review required.' : 'Matched under the stated rules.';
    appendMetrics([
      ['Expected', report.expectedTotalCents],
      ['Invoiced', report.invoicedTotalCents],
      ['Net variance', report.varianceCents],
    ]);
    appendTable('Charge comparison', ['Charge', 'Expected', 'Billed', 'Variance', 'Check', 'Evidence'],
      report.rows.map((row) => [
        row.category === 'accessorial' ? row.type : chargeNames[row.type],
        usd(row.expectedCents), usd(row.billedCents), usd(row.varianceCents),
        row.status.replaceAll('_', ' '), row.evidenceReference ?? '—',
      ]));
    appendMetrics([['Flagged overcharges', report.overchargeCents], ['Flagged underbilling', report.shortPayCents]]);
    if (report.paidCents !== null) {
      appendMetrics([
        ['Paid', report.paidCents], ['Payment shortfall', report.paymentShortPayCents],
        ['Payment overage', report.paymentOverpayCents],
      ]);
    }
    if (report.issues.length > 0) {
      appendTable('Document issues', ['Document', 'Issue', 'Expected', 'Actual'],
        report.issues.map(({ document, code, expected, actual }) => [
          document, code.replaceAll('_', ' '),
          code === 'invoice_total_mismatch' ? usd(expected) : expected,
          code === 'invoice_total_mismatch' ? usd(actual) : actual,
        ]));
    }
    if (settlement) {
      appendTable('Contract-side settlement preview', ['Line', 'Amount'], [
        ...Object.entries(settlement.earningsCents).map(([name, amount]) => [earningsNames[name], usd(amount)]),
        ['Gross driver pay', usd(settlement.grossPayCents)],
        ...settlement.deductions.map(({ label, amountCents }) => [label, usd(-amountCents)]),
        ['Total deductions', usd(-settlement.totalDeductionsCents)],
        ['Driver net pay', usd(settlement.netPayCents)],
      ]);
    }
  } catch (reason) {
    error.textContent = reason.message;
    error.hidden = false;
  }
}

function loadExample() {
  input.value = JSON.stringify(presets[preset.value], null, 2);
  calculate();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  calculate();
});
preset.addEventListener('change', loadExample);
loadExample();
