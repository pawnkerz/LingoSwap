# ScanSave Food & Dining — Linear Barcode, Matching & Stacking MVP

## Core product
The original retail barcode scanner and its pricing comparison remain unchanged. Food & Dining has its own page and scanner intent.

### Food capture
- **UPC-A, UPC-E, EAN-8, EAN-13, Code 128** one-dimensional barcode camera scanning; manual value entry remains supported.
- The old Food QR capture/QR decoder was removed. Official restaurant apps may use QR codes for their own loyalty/reward redemption, but ScanSave Food does not scan or generate them.
- UPC/EAN/GTIN identifies a trade item **only when a trusted catalog maps that GTIN**. An exact match to a user-entered cart GTIN can be displayed without claiming restaurant-side verification.
- Code 128/receipt barcodes are merchant-defined. Without an authorized decoder, they are **opaque**; never guess restaurant/order/receipt/offer details or infer redemption from the characters.
- Restaurant, ZIP/branch, order channel, membership, items/quantities/unit prices, regular pre-tax subtotal, local order date/time and timezone-converted instant are entered by the shopper.
- Scanned barcode is POSTed only when the shopper initiates Food search and is not echoed, persisted or logged by the application backend. Menu/receipt photo OCR remains opt-in and on-device.

### Public source discovery
- Curated directory currently includes 22 fast-food, coffee, pizza, sandwich and fast-casual chains.
- `GET /api/dining/chains`: restaurant selection.
- `GET /api/dining/search`: legacy public discovery without QR; official restaurant promotions subject to robots.txt and bounded fetches, plus public merchant deal leads where available.
- `POST /api/dining/evaluate` (JSON, size limit 24 kB): discovery + strict eligibility and combination evaluation. Check official deals/rewards page entry points, a permitted public merchant feed and provide additional links for promo codes, bundles and local offers. External search links are **not** proof of live coupons.

## POST order-context schema
```json
{
  "restaurant_id": "wendys",
  "menu": "Combo",
  "barcode": "EXAMPLE-RECEIPT-CODE",
  "barcode_format": "code_128",
  "zip": "98338",
  "store_id": "",
  "channel": "pickup",
  "membership": true,
  "local_datetime": "2026-12-13T12:10",
  "order_at_iso": "2026-12-13T20:10:00.000Z",
  "subtotal": 30,
  "items": [{"id": "combo", "name": "Combo", "quantity": 1, "unit_price": 30, "gtin": null}],
  "promo_code": ""
}
```
This is a schema illustration; the example code is **not a real coupon or receipt**.

## Offer model and evaluation
- Each candidate stores `source_type`, `source_url`, `observed_at`, `verification_status`, `code` (when actually sourced), `barcode_presentation` (only when an authorized restaurant source declares an original restaurant-issued symbol), `automatic_discount` (only when an authorized API asserts it), `rules_complete`, `rules`, `discount`.
- Rules cover restaurant, item IDs/GTIN and quantity, ZIP/store participation, order channel, date and time windows and expiry, membership, minimum subtotal, max savings, redemption restrictions, stacking group, mutual stacking approvals and one-per-order.
- Offer classifications: `matches_published_rules`, `needs_verification`, `ineligible`. A public coupon/title without complete rules is always unverified, irrespective of its claimed percentage.
- Sources older than seven days cannot establish `matches_published_rules` under the current safety checks.
- A published-rule estimate remains **unconfirmed until restaurant checkout**. No offer in the current public-source feed has a restaurant checkout confirmation signal.
- Amounts calculated in integer cents. Item-specific discounts apply only to item-scoped prices, not unrelated cart lines. Exact timestamp expiry uses UTC instant when source provides one.
- Stack conservatively: unknown means not combinable; McDonald's official terms generally limit one deal per visit; Wendy's published rewards FAQ permits one reward and one offer per order, but the engine requires explicit mutually compatible offer rules to compute the pair. Unresolved percent/bundle sequencing is not added together.
- Rank individual candidates by eligibility and potential savings. Output ranked allowable combinations, potential pre-tax savings and estimated pre-tax total **only where amounts and terms are complete**. Never add potential savings to confirmed lifetime savings.
- Codes from external public listings may be shown with an unverified warning. Restaurant-issued barcodes are presented only from an authorized source; no universal/synthetic POS barcode generation.

## Privacy and known limitations
- Scanner cannot identify a restaurant or order from arbitrary receipt/Code 128 barcode without that restaurant's mapping/approval.
- No live restaurant checkout, ordering API, user loyalty account or private app-offer integration is connected. Thus there may be **zero** currently verified redeemable coupons even after a complete search.
- Official sites may prohibit automated reading or require location/account login; do not bypass access controls. ZIP currently helps locate public search links, not live branch-specific availability.
- No automatic coupon application/redeeming. Customer must validate code/barcode in the actual merchant app or checkout.
- Completed purchases are separately recorded only after shopper attestation and are saved locally with the existing retail lifetime ledger. Users should back up their savings history when changing devices.

## Next integrations
- Authorized restaurant-issued offer feeds with structured item IDs, eligibility restrictions, current price and expiry.
- Approved order/receipt barcode decoders and live location/menu data.
- Approved loyalty account permissions, checkout verification, explicit stacking/discount-order semantics.
- Full-service independent restaurants, once source provenance and terms become reliable.

## Test coverage
`node --test scansave/dining-offers.test.js` covers GTIN validation, merchant-specific Code128 opaqueness, full and missing eligibility, min/order/channel/location/date/membership, published-rule savings, discounts bounded to item scopes, time expiry, public source staleness, source-forged barcode rejection and conservative McDonald's/Wendy's stacking.
