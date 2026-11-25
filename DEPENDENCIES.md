# Direct dependencies

Every version is pinned exactly and was at least two weeks old when added (decision B7). The full tree is checked by `node scripts/check-deps.mjs`: permissive licences only, with `lightningcss` (MPL-2.0, build tool) as the one named exception pending confirmation (B9).

| Package | Dependency | Version | Licence | Kind |
|---|---|---|---|---|
| (root) | @types/node | 26.6.6 | MIT | dev |
| (root) | tsx | 4.23.15 | MIT | dev |
| (root) | typescript | 7.0.2 | Apache-2.0 | dev |
| (root) | vitest | 4.0.18 | MIT | dev |
| packages/crypto | @hpke/chacha20poly1305 | 1.8.0 | MIT | runtime |
| packages/crypto | @hpke/core | 1.9.0 | MIT | runtime |
| packages/crypto | @hpke/dhkem-x25519 | 1.8.0 | MIT | runtime |
| packages/crypto | @noble/curves | 2.4.0 | MIT | runtime |
| apps/relay | @fastify/rate-limit | 11.2.1 | MIT | runtime |
| apps/relay | fastify | 5.12.7 | MIT | runtime |
| apps/portal-api | @fastify/cookie | 11.1.5 | MIT | runtime |
| apps/portal-api | @fastify/rate-limit | 11.2.1 | MIT | runtime |
| apps/portal-api | @fastify/static | 10.1.8 | MIT | runtime |
| apps/portal-api | @simplewebauthn/server | 14.0.3 | MIT | runtime |
| apps/portal-api | fastify | 5.12.7 | MIT | runtime |
| apps/portal-web | @simplewebauthn/browser | 14.0.0 | MIT | runtime |
| apps/portal-web | react | 19.2.9 | MIT | runtime |
| apps/portal-web | react-dom | 19.2.9 | MIT | runtime |
| apps/portal-web | react-router | 8.5.1 | MIT | runtime |
| apps/portal-web | @playwright/test | 1.64.1 | Apache-2.0 | dev |
| apps/portal-web | @types/react | 19.3.0 | MIT | dev |
| apps/portal-web | @types/react-dom | 19.3.0 | MIT | dev |
| apps/portal-web | @vitejs/plugin-react | 6.1.2 | MIT | dev |
| apps/portal-web | vite | 8.3.5 | MIT | dev |
