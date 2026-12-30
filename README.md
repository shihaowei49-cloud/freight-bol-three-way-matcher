# Freight BOL Three-Way Matcher

A zero-dependency ESM library that compares normalized freight invoices, bills of lading (BOLs), and rate confirmations. It reports linehaul, fuel and accessorial differences, reconciles payment when available, and calculates an owner-operator settlement with itemized deductions.

[Interactive audit ledger](https://shihaowei49-cloud.github.io/freight-bol-three-way-matcher/) · [FreightAudit Workbench](https://freightaudit.cairndock.com/) · [How to Dispute a Freight Invoice](https://freightaudit.cairndock.com/how-to-dispute-a-freight-invoice) · [Freight Fuel Surcharge Calculator](https://freightaudit.cairndock.com/tools/freight-fuel-surcharge-calculator)

## Quick start

With Node.js 20 or later, import from the checkout or install the checkout as a local ESM package. Run `node --test` to test it.

```js
import { auditFreight, calculateDriverSettlement } from './src/index.js';

const shipment = { loadId: 'L-142', bolNumber: 'BOL-773' };
const audit = auditFreight({
  invoice: {
    ...shipment, linehaulCents: 150_000, fuelSurchargeCents: 21_743,
    accessorials: [{ type: 'detention', amountCents: 7_550 }],
  },
  billOfLading: {
    ...shipment, miles: 505.65,
    accessorialEvidence: [{ type: 'detention', reference: 'Signed gate record' }],
  },
  rateConfirmation: {
    loadId: 'L-142', linehaulCents: 150_000, miles: 505.65,
    fuelSurcharge: { type: 'perMile', centsPerMile: 43 },
    accessorials: [{ type: 'detention', amountCents: 7_500 }],
  },
  rules: { accessorialTolerancesCents: { detention: 50 } },
});
console.log(audit.varianceCents, audit.needsReview); // 50 false

const [linehaul, fuel, detention] = audit.rows;
const settlement = calculateDriverSettlement({
  linehaulCents: linehaul.expectedCents,
  fuelSurchargeCents: fuel.expectedCents,
  accessorialCents: detention.expectedCents,
  driverShareBps: 7_500,
  deductions: [{ label: 'Fuel advance', amountCents: 15_000 }],
});
console.log(settlement.netPayCents); // 126743, or $1,267.43
```

## API

Monetary inputs are nonnegative safe integers in cents. Rates in basis points are integers from 0 to 10,000. Mileage accepts up to three decimal places. Money above the safe integer range throws. Results use plain objects and integer number-valued cents.

### `auditFreight({ invoice, billOfLading, rateConfirmation, rules })`

| Record | Required | Optional |
| --- | --- | --- |
| `invoice` | `loadId`, `bolNumber`, `linehaulCents` | `fuelSurchargeCents`, `accessorials`, `totalCents` (printed total), `paidCents` |
| `billOfLading` | `loadId`, `bolNumber` | `miles`, `accessorialEvidence` as `{ type, reference }` rows |
| `rateConfirmation` | `loadId`, `linehaulCents` | `bolNumber`, `miles` (required for per-mile fuel), `fuelSurcharge`, `accessorials` |
| `rules` | None | `accessorialTolerancesCents` keyed by accessorial type |

- Document identifiers match exactly. A BOL mileage mismatch is reported when both the BOL and rate confirmation supply miles. Contracted fuel uses `{ type: 'perMile', centsPerMile }` with confirmed miles or `{ type: 'percentage', basisPoints }` with confirmed linehaul. Fuel rounds half up to cents. Omitted fuel terms imply zero expected fuel.
- Each accessorial list takes one `{ type, amountCents }` row per lowercase code. Examples include `detention`, `lumper`, and `layover`. Aggregate same-type charges upstream, and supply evidence references from the BOL or its attachments. Expected amounts require both a contract line and an evidence reference. Tolerances default to zero, include their boundary, and leave unsupported charges flagged. Validate document contents and authorizations upstream.
- Wait-time rules and per-occurrence caps belong in upstream normalization. Supply each accessorial amount authorized for the load under its contract terms.
- `rows` reports expected, billed, signed variance, tolerance, and status per charge. Accessorial rows also include the authorized amount and evidence reference. `issues` reports document link, mileage, and printed-total mismatches.
- `varianceCents` is invoiced minus expected. `overchargeCents` and `shortPayCents` report flagged positive and negative charge differences as separate nonnegative totals, with `shortPayCents` representing expected charges underbilled on the invoice. When `paidCents` is supplied, `paymentVarianceCents` is actual payment minus the expected total, with `paymentShortPayCents` and `paymentOverpayCents` reporting the directions separately. Payment fields are null when payment is absent.

### `calculateDriverSettlement(options)`

Pass `linehaulCents` and optionally `fuelSurchargeCents`, `accessorialCents`, and `deductions` as `{ label, amountCents }` rows. `driverShareBps` applies to linehaul. `fuelShareBps` and `accessorialShareBps` apply to their respective categories. Each share defaults to 10,000 and rounds half up to whole cents per category. The result includes `earningsCents`, `grossPayCents`, itemized `deductions`, `totalDeductionsCents`, and `netPayCents`. A negative net preserves the remaining balance after deductions. Use the actual settlement agreement and approved charges.

## Freight invoice dispute workflow & fuel surcharge verification

When three-way matching flags an unauthorized accessorial, a missing BOL detention/lumper receipt, or a rate-confirmation fuel discrepancy:

- **Carrier Overcharge Dispute Packets**: Follow the step-by-step evidence checklist and dispute packet workflow in [How to Dispute a Freight Invoice](https://freightaudit.cairndock.com/how-to-dispute-a-freight-invoice) to reconcile billed vs. contracted charges before releasing payment.
- **Per-Mile & Percentage Fuel Surcharge Verification**: Audit DOE diesel bracket tables, cents-per-mile schedules, and basis-point linehaul surcharges in the [Freight Fuel Surcharge Calculator](https://freightaudit.cairndock.com/tools/freight-fuel-surcharge-calculator).
- **Full Audit Workbench**: Run multi-load three-way invoice, BOL, and rate-confirmation audits in [FreightAudit](https://freightaudit.cairndock.com/).

## Demo and license

Set GitHub Pages to serve `/docs`, or serve that folder with a local static server. The page includes per-mile and percentage fuel examples, missing evidence, and offsetting charge variances. It calculates in the browser using a byte-for-byte copy of `src/index.js`.

[MIT license](LICENSE)
