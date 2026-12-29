# ¡Aventura Española! frontend audit

**Historical audit** — These results describe the local frontend audit based on `7097a00`. The subsequent release removes the 3D views and updates the map, sign-in, routing, Camino privacy and policy pages. The WebGL checks below refer only to the pre-removal build.

## Scope and method

The app uses React, TypeScript, Tailwind, Vite multi-page entries and a shared GameContext. App.tsx maps browser history and session state to student views, private portal checks and modal overlays. Direct loads of About, FAQ, Guide and Syllabus use static documents. In-app Syllabus navigation uses the interactive coverage dialog. Verbs opens the study plan and Vocabulary opens the review notebook. These existing mappings are preserved.

The source inventory covered 92 frontend and static files, including 33 React components. The scan checked local links and assets, button and form markup, images, effects, listeners and timers. Manual review focused on routing, student progression, Camino, data loading and overlay behavior. Runtime coverage is itemized below. The audit did not exercise every branch of every component.

## A. Verified defects and fixes

Each path under components, services, hooks, context or utils is relative to `src/`. Severity reflects impact on learning, reliability or accessibility. No critical defect was confirmed.

| Severity | Location | Observed failure or code path and cause | Change |
| --- | --- | --- | --- |
| High | components/JourneyHub.tsx, components/FloatingChatbot.tsx, services/caminoConversation.ts | Both panels included introductory cards in model history. Failed requests could leave orphan prompts. The server appends the newest prompt separately. | Build at most three completed user and tutor pairs. Include the Spanish answer and English meaning. Exclude introductory, failed and pending turns. |
| High | services/geminiService.ts, services/caminoKnowledgeService.ts | Partial keyword overlap could replay a learned answer. The offline translator could match a single familiar word in a longer phrase, including a negated sentence. | Remove fuzzy answer reuse and previous examples from the live prompt. Identify explicit translation requests before keyword fallback. Keep the supplied phrase intact and clarify missing input. Use exact offline matches or disclose when a full translation cannot be verified. |
| High | components/FloatingChatbot.tsx | Closing a pending chat reset the display while the old request could still append its response. Older retry buttons also referenced the latest failure. | Invalidate requests on close and unmount. Match results to their request and retry the specific failed message. |
| Medium | components/JourneyHub.tsx, components/FloatingChatbot.tsx | State-only busy checks left a short duplicate-submit window. Floating Enter handling could submit during text composition. | Use immediate request guards, explicit input names, keyboard composition handling, live logs, loading feedback and retry controls. Preserve an unsent draft when using a suggestion. |
| Medium | services/geminiService.ts | Non-string values from a malformed answer could be passed to React or text formatting code. | Check response fields before rendering. Handle both supported response shapes. |
| Medium | components/FloatingChatbot.tsx, index.css, journey.css | Dragging was unbounded. The opening animation retained a transform after completion. Resizing could leave controls off-screen. | Clamp position, reset on resize or minimize, remove the retained transform, constrain height and scroll only the conversation. |
| High | components/AssignmentsPage.tsx, services/assignmentsService.ts | A new request, a failed read without cache and a verified empty list could all display the same empty message. | Track loading and unavailable states, identify cached copies, offer Retry and show a sign-in link for guests. Ignore superseded responses. Lock inputs outside the open window. |
| High | App.tsx, context/GameContext.tsx, services/authDatabaseService.ts | Guest views and route handlers could run while the student session was being restored, including a transient guest study plan on a direct link. | Wait for the existing session check, show loading feedback and bound the client request to 15 seconds. Keep the portal gates independent. |
| High | App.tsx, utils/courseProgress.ts, components/LevelModal.tsx | A missing level returned index −1 and skipped the prior-level guard. The boss prompt was tied to level number 10 even if the curriculum changed. | Require an existing level in an unlocked city and preserve the previous-level rule. Use completion records for the active lesson set when offering a boss mission. |
| Medium | components/JourneyHub.tsx, components/WorldMap.tsx, components/CityScreen.tsx, components/StudyPlanModal.tsx, components/Navbar.tsx | Several denominators assumed exactly ten lessons, two per tier or three cities per module. The map could select the first city after all were complete. | Derive counts from the current curriculum, preserve saved boss passes, align the next playable target, and avoid rounding incomplete lesson progress up to 100%. |
| Medium | App.tsx | The main Continue action did not set the lesson URL. A paused lesson could reopen after refreshing /learn. Some route transitions retained an old city or overlay. | Update history for learning, city selection, pause and unlock continuation. Clear stale overlays on route changes. |
| Medium | components/JourneyHub.tsx | Module jumps and arrows used different fixed pixel offsets despite responsive card widths. | Measure the rail and selected card. Scroll to the actual selection and respect reduced motion for arrow steps. |
| High | components/WorldMap.tsx, journey.css | At 320 CSS pixels the document was 718 pixels wide. The map's minimum scene width expanded its parent. | Constrain the map wrapper and retain horizontal panning inside the map only. Keep locked pins available for explaining requirements. |
| High | components/LevelModal.tsx, components/BossMissionModal.tsx, journey.css | The narrow lesson header clipped Pause. Speech actions were interactive elements nested inside answer buttons. | Wrap and resize the header, and use sibling answer and pronunciation buttons with separate names and pressed states. |
| Medium | components/LevelModal.tsx, components/BossMissionModal.tsx | Review context could use the generic prompt while the player saw a teacher's dialogue. Edits to dialogue could miss the tutor reset. | Use the displayed dialogue prompt for review and speech. Reset question state and the tutor lock when the active prompt changes. |
| Medium | components/CityScreen.tsx, components/LevelDetailsModal.tsx | Click-only level cards excluded keyboard users. Several difficulty labels used pale foregrounds on pale backgrounds. | Support Enter and Space on available levels, expose lock state, add an accessible preview and strengthen contrast. |
| Medium | hooks/useDialogFocus.ts, components/{Navbar,SettingsModal,StudyPlanModal,ReviewNotebookModal,SyllabusCoverageModal,AchievementsModal,LevelDetailsModal}.tsx | Several close buttons lacked names. Keyboard focus could escape overlays, and the floating tutor obscured other dialogs. | Name dialogs and dismiss controls, move focus on open, contain Tab, support Escape and restore focus. Hide the floating panel while one of these overlays is active. |
| Medium | components/SyllabusCoverageModal.tsx, components/SettingsModal.tsx | City labels ignored the supplied navigation callback. Coverage was printed as 100%. Settings claimed an active database and tutor connection without checking either. | Link only unlocked cities, calculate topic coverage, describe the signed-in account accurately and provide a working Open Camino action. |
| Medium | components/AuthScreen.tsx | Switching between sign-in and registration preserved the password and its visibility. A switch could happen during submission. | Clear the password, reset masking and disable switching while pending. |
| Medium | components/Adventure3DScene.tsx | The renderer had no unavailable-WebGL path. Window-level keys also ran while typing or using overlays. An obsolete shadow setting produced a console warning. | Show a Path or Levels recovery message, guard keyboard handling, use the supported shadow mode and release the renderer, scene resources and notification timers. |
| Medium | vite.config.ts | The original Vite preview sent local clean resource paths to the React fallback. About, FAQ and Guide showed the 404 screen. The deployed static URLs already worked. | Resolve only the four public document paths to their existing index files in development and preview. The Vercel routing configuration is unchanged. |

## B. Visual and accessibility changes

- Preserved the existing postcard artwork, fonts, color palette, map and game layouts. Increased text contrast on locked cards, progress labels, difficulty badges and actions.
- Reduced padding on narrow Camino panels, wrapped long messages and improved Spanish, pronunciation and meaning separation. Inputs and send controls fit the available width.
- Kept the 320-pixel lesson header usable, compacted the study filters and wrapped mission controls. Preserved intentional scrolling in the city rail and interactive map.
- Added focus feedback, named close controls, modal keyboard behavior, selectable state for filters and separate audio controls.

## C. Functional changes

- Both tutor panels share history construction, explicit translation handling and safer retries. The quiz lock remains in place.
- Continue, city preview, module navigation, assignment loading and session recovery now have distinct and testable behavior.
- XP, coins, stars, lives, lesson completions and boss results still come from the existing game state. The course bar measures lessons. Boss milestones remain separate.
- Added 14 regression cases in `src/test/frontendAudit.test.ts`. Removed unused imports and an unused avatar helper. Cleared hint, status and 3D notification timers on cleanup.

## D. Backend safety

No changes to `api/`, `server/`, `supabase/`, schema, migrations, RLS, service configuration, endpoint structures, payload contracts, authentication rules, learning data or rewards. No change to `vercel.json`, package manifests or the lockfile. Client-side status flags are local UI metadata. The Vite change only resolves local static page URLs. QA tools and test services stayed in ignored scratch storage. No production records or real accounts were modified.

## E. Verification results

| Check | Actual result |
| --- | --- |
| npm test | 318 passed across 29 files, including the 14 new cases |
| TypeScript forced project build | Passed |
| npm run build | Passed. Main JS was 1,993.58 kB minified and 526.66 kB gzip. Vite reported its large-chunk advisory. |
| npm run lint | Exit 0 with 156 warnings and no errors. The previous synchronized release had 216 warnings. |
| Git whitespace | Passed |
| Source scan | 13 distinct local asset paths and 13 literal internal href targets existed. No missing local image reference was detected. |
| Live read-only smoke test | Home, Learn, Map, Quiz, Verbs, Vocabulary, Settings, About, Guide, FAQ and Syllabus returned HTTP 200 with their expected document titles. This checked the deployed baseline. |
| Local responsive checks | 14 views × 5 viewport widths = 70 combinations. No document overflow, flagged out-of-bounds controls outside intentional scrollers, or visible broken loaded images in the final sample. |
| Accessibility sample | Eight axe rules on the 14 views at 320 px. No final violations in the sample. Rules covered button and link names, image alt text, input labels, valid ARIA attributes, contrast, nested controls and dialog names. |
| Local Chrome interactions | 29 passed checks plus a WebGL canvas launch. Covered form language and mode, login, dashboard progress, carousel, module and city locks, keyboard previews and focus, Camino, lesson navigation, assignment recovery, study filters, Settings and interactive Syllabus. |
| Guest and fallback checks | Six additional guest views at 320 px. With WebGL disabled, opening 3D showed recovery guidance and Path remained usable. |
| Console | No uncaught page exceptions in the final interaction run. The signed-out player request returned 401 as expected. An intentional 502 exercised the assignment error state and successful retry. The Three.js warning was resolved. |

**Viewport matrix** — 1440, 1024, 768, 375 and 320 CSS pixels. The views were sign-in, signed-in home, Learn, Map, Madrid city, Quiz, Verbs, Vocabulary, Settings, direct Syllabus, Guide, About, FAQ and the static 404 document. In-app syllabus navigation was exercised separately. The local Chrome run used an isolated browser profile, the project's offline demo student and controlled responses for chat timing and assignment errors. The test fixtures were never shipped in the application.

**Regression caught during implementation** — An intermediate change made the final milestone depend on current lesson records as well as boss passes. The existing WorldMap test failed. The original boss-pass rule was restored and the unchanged test passed in the final suite.

## F. Remaining limitations and release follow-up

- This patch is local. The browser results concern the local production build. No authenticated production publishing, submission, admin mutation or live AI quality evaluation occurred in this pass.
- The chat checks verify the precise outgoing prompt, correct history boundaries, offline examples, failure handling and race behavior. They cannot guarantee the accuracy of a remote model. Unknown offline translations may require a connection.
- Admin and Super Admin paths were covered by source review and existing automated tests. Full signed-in portal workflows, every lesson and boss, all festival interactions, real-device audio and microphone behavior, Safari, Firefox and screen-reader testing remain outside the browser sample.
- The accessibility sample does not establish full WCAG compliance. Intentional horizontal rails still scroll. Remote photo availability may change.
- Lint warnings remain, including React ref and effect diagnostics. The main bundle remains large. Neither warning class was suppressed.
- Deployment configuration observation only — the existing Permissions-Policy disables microphone access. Live recording may be unavailable even where a browser supports speech input. No policy or backend change was made. No confirmed backend defect was established by the isolated tests.
