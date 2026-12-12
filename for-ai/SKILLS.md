# Skill routing

<!-- for-ai:shared-skills:start -->
## Shared project skill baseline

At project entry, read `references/skill-composition.md` in the installed
`for-ai` skill. Load the selected skill bodies and their relevant references.

| Scope | Route |
| --- | --- |
| Shell output | Use `rtk` for supported compact output. Use raw reads for editing, parsers, hashes, and exact evidence. |
| Execution and delegation | Select the route with `saia-task-router`. Use local tools for deterministic work and the current chat for small or context-heavy tasks. Apply the skill before delegation and send only provider-authorized inputs. |
| Lifecycle | Use GSD Core and `gsd-help` to select the workflow. Resume `.planning/` and `gsd-progress` when present. Apply the outcome and evidence checks inline for small changes. |
| Engineering | Use `superpowers-using-superpowers` to select relevant `superpowers-*` practices. Use `ponytail` for the smallest complete implementation. |

Use the [project checklist](PROJECT.md#goal-and-acceptance) until an established
workflow owns active task state. Keep one plan and evidence record. Before
handoff record verified outcomes, blockers, the next concrete action, and the
Git state last observed. Use the actual tools available in the session.

If a shared dependency is missing, record the fallback. Raw shell commands
cover unavailable RTK. The project checklist and named verification gates cover
unavailable GSD or Superpowers checks for a small local task. Continue in the
current chat if SAIA is unavailable. Follow current user authorization for Git
operations and publication.
<!-- for-ai:shared-skills:end -->

## Lamplight routes

| Task | Conditional skill and scope |
| --- | --- |
| Text-bearing HTML/CSS and browser UI | `uncodixfy-pretext` with `ponytail`. Measure touched bounded text with Pretext and verify the rendered layout. Use `uncodixfy` for visual guidance. |
| A panel requested to stretch on both axes without scrolling | Read `references/accordion-stretch.md` from `uncodixfy-pretext` and check supported panel dimensions. |
| Controls, keyboard, focus, accessible names, or announcements | `agents-inc-accessibility`. Combine interaction and layout checks for the same browser run. |
| Measured browser loading, rendering, or latency | `agents-inc-web-performance`. Measure the affected browser path against a reproducible baseline. |
| State architecture or explicit MobX evaluation | `mobx-integration`. The UI currently uses plain JavaScript with server-owned bulb state. |

For application state, accessibility, or measured performance work, use the
installed `for-ai` skill's `references/agents-inc-composition.md` to coordinate
applicable skills. Use the [verification gates](VERIFICATION.md) for Python
server, Shelly adapter, PWA, and context changes.
