# SwiftScan

Point a phone camera at a barcode, label, or item and get an AI-estimated price range, a deal verdict, and store links.

## Environment variables

Copy `.env.example` to `.env` for local development. On Vercel, set the same names in Project Settings → Environment Variables.

Variables prefixed with `VITE_` are embedded when the frontend is built. After changing one, redeploy so the new build picks it up.

### AdSense

| Variable | Required | What it does |
| --- | --- | --- |
| `VITE_ADSENSE_CLIENT_ID` | No | Publisher ID, `ca-pub-` followed by digits. When this is unset or not in that form, SwiftScan does not add the AdSense script or account meta tag, and ad slots render nothing. |
| `VITE_ADSENSE_SLOT_ID` | No | Numeric ad unit slot ID. The banner on a scan result renders only when this and `VITE_ADSENSE_CLIENT_ID` are both set. |

### Scan AI (Gemini, with optional Claude fallback)

Photo recognition, text search, and price analysis call Google Gemini first. Set `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) on the server. That key is what the free Gemini credit covers.

Claude is a fallback only. It runs when the Gemini call errors, times out, hits a rate limit or quota (including HTTP 429 or 5xx), or returns text that cannot be parsed into the shape the app expects. A successful Gemini response never calls Claude. If `ANTHROPIC_API_KEY` is unset, nothing changes and the server does not try Claude.

| Variable | Required | What it does |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes, for scans | Gemini API key. Scans return "not configured" when this is unset. |
| `ANTHROPIC_API_KEY` | No | Anthropic API key. Enables the Claude fallback. Leave unset to keep Gemini-only behavior. |
| `ANTHROPIC_MODEL` | No | Claude model id. Defaults to `claude-haiku-5-5` (cheapest current Haiku that accepts images and text). |

On Vercel, set `ANTHROPIC_API_KEY` and, only if you want a different model, `ANTHROPIC_MODEL` under Project Settings → Environment Variables for Production (and Preview, if you want the fallback there). Do not commit either value.

### Admin model compare

`ADMIN_COMPARE_TOKEN` is optional and should stay unset. When it is set, `POST /api/admin/compare-ai` with `Authorization: Bearer <token>` runs the same scan prompt through the Gemini model chain and through Claude at the same time, and returns both parsed results with latency, token counts, and an estimated list-price cost. It does not use the free-scan quota and does not write scan results to the database. Without the variable, or with a missing or wrong token, that path responds 404. The limit is 30 comparisons per hour per server instance.

Other optional settings (Stripe, sign-in, price alerts, affiliate tags) are listed in `.env.example`.
