# Web app progress

Person B's tracking list. Screen rules are in [specs/web.md](../../specs/web.md). Updated 17 December 2026.

## Pull requests

| PR | What | Status |
|---|---|---|
| [#1](https://github.com/Dheeraj08-AU/Socios/pull/1) | Phase 1 screen specification | Merged |
| [#3](https://github.com/Dheeraj08-AU/Socios/pull/3) | Typed fixtures | Merged |
| [#4](https://github.com/Dheeraj08-AU/Socios/pull/4) | Spec aligned with the contract | Merged |
| [#5](https://github.com/Dheeraj08-AU/Socios/pull/5) | App shell, PWA manifest, CSP | Merged |
| [#6](https://github.com/Dheeraj08-AU/Socios/pull/6) | React Bits home effects | Merged |
| [#7](https://github.com/Dheeraj08-AU/Socios/pull/7) | Responsive layout and ShapeGrid | Merged |
| [#9](https://github.com/Dheeraj08-AU/Socios/pull/9) | Agents and permissions list screens | Open |
| [#10](https://github.com/Dheeraj08-AU/Socios/pull/10) | Grant form, merchant search and review | Open |
| [#11](https://github.com/Dheeraj08-AU/Socios/pull/11) | Permission change and revoke | Open |
| [#12](https://github.com/Dheeraj08-AU/Socios/pull/12) | Agent registration and token issue | Open |
| [#13](https://github.com/Dheeraj08-AU/Socios/pull/13) | T-01 Playwright test against mocks | Open |
| [#14](https://github.com/Dheeraj08-AU/Socios/pull/14) | Payment list and states | Open |
| [#15](https://github.com/Dheeraj08-AU/Socios/pull/15) | Approval requests | Open |
| [#16](https://github.com/Dheeraj08-AU/Socios/pull/16) | Stop button and in-flight payments | Open |
| [#17](https://github.com/Dheeraj08-AU/Socios/pull/17) | Passkey sign-in and account menu | Open |
| [#18](https://github.com/Dheeraj08-AU/Socios/pull/18) | Upcoming payments and recurring charges | Open |
| [#19](https://github.com/Dheeraj08-AU/Socios/pull/19) | Notification alerts and list | Open |
| [#20](https://github.com/Dheeraj08-AU/Socios/pull/20) | Case tracking | Open |
| [#21](https://github.com/Dheeraj08-AU/Socios/pull/21) | Ask box and memory on or off | Open |

## Phase 1

- [x] App shell, navigation, light and dark mode
- [x] Installable PWA manifest and icon
- [x] Content security policy and security headers
- [x] Typed fixtures for every view, payment state and error code
- [x] Agents list, with each agent's active permissions
- [x] Agent registration and token issue
- [x] Permissions list with Active, Expired and Revoked tabs
- [x] Permission detail (read-only view)
- [x] Grant form, merchant search and review
- [x] Change and revoke
- [x] Home shows the active permissions summary
- [x] Passkey sign-in and sign-out against the development mock
- [x] Account menu. `GET /me` is assumed until A publishes the type.
- [x] T-01 Playwright test against mocks, including passkey sign-in with a virtual authenticator

## Waiting on A

- [ ] Real `/v1` API. Until then the screens read a development mock built from the fixtures.
- [ ] `GET /me` response type. The screens currently assume id, email, display name and memory on/off.
- [ ] Sign-in HTTP routes. The mock assumes options endpoints under `/auth/register` and `/auth/login`.
- [ ] Trusted merchant list (P-07), needed before an allow list can be granted
- [ ] Category list confirmation (P-08)

## Later phases

- [x] Phase 2: payment list and states
- [x] Phase 3: approval screen and in-app notification list and pop-up. Web push waits on C's push route.
- [x] Phase 4: stop button and in-flight payments
- [x] Phase 5: payment history with reasons is the payments list and detail
- [x] Phase 5: upcoming and recurring, shown as not completed
- [x] Phase 5: alerts
- [x] Phase 5: cases
- [x] Phase 5: ask box, AI summary label, and memory on/off
- [x] Phase 6: skip link, offline notice, and a wrapping header. A full contrast audit still needs a person.
