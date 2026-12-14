# ScanSave Food & Dining MVP — Phase 1

## Product scope
- Barcode-powered retail comparison remains the default ScanSave mode.
- Sixth bottom-navigation tab: Food.
- Search/select 22 quick-service, pizza, coffee, sandwich, and fast-casual chains.
- Search text by menu item/meal/bundle and optional U.S. five-digit ZIP.
- Camera QR/barcode capture. Restaurant QR values are treated as untrusted text, never automatically opened or redeemed.
- Optional menu, receipt, or offer photo; on-device OCR via Tesseract.js v7 loaded only on user action.
- Public official restaurant offer pages checked **only where robots.txt allows**, with a bounded request/response size, no redirects, and a ten- to thirty-minute cache.
- Optional publicly listed third-party merchant deal leads explicitly marked unverified.
- Official deals and rewards links, manufacturer-like promotion searches, bundle searches, location-specific search links.
- Receipt-confirmed dining records stored locally in the existing `ss-purchases-v1` ledger with `category: food`.
- Overall yearly/all-time totals include Food and Shopping; category breakdown shows Food separately (not in addition).

## Data contract
`GET /api/dining/chains?q=&category=`
- Returns curated chain directory, category, official deals and rewards URLs.
- A restaurant-directory entry **does not** establish live coupon feed access.

`GET /api/dining/search?chain=<id>&menu=<query>&zip=<5 digits>`
- Returns chain, checked_at, official check status, public feed status, offers, and source links.
- `verification: advertised_publicly` means an offer phrase was seen on a permitted official public page. Not account or location verified.
- `verification: not_verified_for_menu_item` means a third-party lead, not a redeemable coupon.
- `verified_usable_count` remains 0 until a future authenticated/approved retailer verification channel establishes account, branch, cart and expiration eligibility.
- No automatically counted savings; do not label an external search snippet as a verified coupon.

## Security and privacy
- No arbitrary URL fetching or bypassing robots restrictions.
- No personal restaurant account credentials stored in ScanSave.
- QR/barcode content remains on the device unless user explicitly follows a link; the Food search does **not** transmit raw QR payloads or receipt images.
- Browser OCR downloads Tesseract.js code/language data and processes image data on-device; results must be reviewed.
- Menu/receipt photo is not uploaded to the ScanSave backend. Local object URLs are created for preview only.
- Receipt-verified savings are **user-attested**, not restaurant-API verified.
- Back up local savings on the Savings tab before changing browsers/devices.

## Current limits
- Full-service and independent restaurants are later-phase work.
- No retailer-issued loyalty barcode generation, account-specific app offers, or purchase execution.
- ZIP only changes external local-search shortcuts; it is not live store availability filtering.
- No universal online coupon search engine or guaranteed live chain offer coverage.
- Exact ready-to-redeem status cannot be proven for account/location-specific promotions without authorized retailer integration.

## Next iteration
- Authenticated, authorized restaurant offer feeds.
- Menu item identification matched to an authorized menu catalog.
- Location/branch-aware eligibility and app deeplinks.
- Receipt OCR fields as suggestions (never automatic financial totals), optional order confirmation.
- Full-service restaurant discovery, happy hours, private offers with consent.
- First-party accounts for multi-device saved histories with RLS.
