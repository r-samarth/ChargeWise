# ChargeWise design system

## 1. Brand direction

ChargeWise's current identity uses a deep navy base, electric blue-to-teal gradients, a road/lightning/location-pin symbol, and the tagline **“Go farther. Charge smarter.”**

Primary brand assets:
- `frontend/public/chargewise-logo.svg` — horizontal wordmark and tagline used in the application.
- `frontend/public/favicon.svg` — compact symbol for browser tabs and app icon metadata.
- `frontend/index.html` — document title, description, theme colour, and favicon references.

Keep logo usage consistent across header, footer, browser tab, and shareable surfaces. Do not crop or distort the supplied lockup. For small sizes, use the symbol-only favicon rather than shrinking the full wordmark until it is illegible.

## 2. UI foundations

The application currently combines light translucent surfaces with dark navy brand accents. The logo artwork itself uses dark navy `#07172D`, electric blue `#0868F5`, and teal `#11D6B8`. Existing UI tokens in `frontend/src/index.css` include:
- Ink/slate: `#0F172A`, `#1E293B`, `#334155`, `#475569`, `#64748B`, `#94A3B8`.
- Blue: `#1E40AF`, `#1D4ED8`, `#2563EB`, `#3B82F6`.
- Teal: `#115E59`, `#0F766E`, `#0D9488`.
- Semantic amber and rose for warning/error states.
- Display font stack: Plus Jakarta Sans, Inter, system fallbacks.
- Body font stack: Inter, system fallbacks.

The exact values in `frontend/src/index.css` are canonical. Update this document when tokens change.

## 3. Components and surfaces

- `.cw-glass-nav`: sticky translucent navigation.
- `.cw-card`, `.cw-card-muted`, `.cw-card-highlight`, `.cw-card-deep`: card surface variants.
- `.cw-btn-primary`, `.cw-btn-secondary`: primary and secondary actions.
- Status pills: distinguish verified, warning, unavailable, and unknown states without implying certainty beyond the data.
- Maps: Leaflet with explicit attribution and responsive controls.

## 4. Accessibility requirements

- Use semantic buttons and links; do not use clickable non-semantic text.
- Preserve visible keyboard focus and a skip-to-content link.
- Provide meaningful alt text for informative images; mark decorative imagery as decorative.
- Keep text contrast sufficient on translucent surfaces.
- Ensure controls have accessible names and mobile touch targets.
- Do not rely on colour alone to convey active/inactive or verification states.
- Respect reduced-motion preferences for non-essential animation.

## 5. Product honesty

Visual polish must not imply a capability that the data or backend cannot guarantee:
- Unknown connector availability remains unknown.
- Static map records are not live availability.
- Estimated routing/energy values are labelled as estimates.
- Active station listing does not mean a charger is currently operational.
