# Changelog

## 5.7.2

A patch release. Hardens reload readiness, package/store/comment state integrity, input validation, and client lifecycle cleanup across the review app and job host, and modularizes core controllers and test suites. Commands, flags, URLs, record schemas, publications and acts keep their behavior. The `@rig-c/play` (`1.28.0`) and `@rig-c/parts` (`2.80.0`) pins are unchanged.

### Fixed

* Gate `#send-comments` on the mounted publication's display receipt and prevent a retained host from submitting against its replacement, closing the reload race behind intermittent `CHECKPOINT_BROWSER_WAIT comment-only act` timeouts. Release late persistence/playback/reference/video resources on disposed rigs, cancel held animation drags on draft replacement, redraw once on lost bone selection, and refuse sparse or inherited curve holes and malformed selection indices (#1510, #1512).
* Validate `review.json` entries (refusing directories, escaping links, and dangling entries), verify scene admission against the hashed model bytes, preserve the 512 KiB event-byte bound for package producer plans, retain read-only SQLite adoption across failed first mutations, verify job storage/inserts/crops/tombstones, keep automatic animation undo IDs independent of explicit groups, and invalidate stale stage-comment interactions and pins (#1511, #1513).
* Preserve raw view refusal descriptions on Korean refresh (#1499), observe both disposal rejections before draining snapshots (#1461), and reject ambiguous job inputs, stale snapshots, non-string digests, inherited lookup keys, and invalid comment, editor, playback, recovery, overlay, strip, mesh, and motion-edit boundaries across `src/` and `web/`.

### Changed

* Decompose `web/main.ts`, `web/animation-inspection.ts`, `web/pair-screen.ts`, `web/rebuild-client.ts`, `web/job-session.ts`, `src/job-api.ts`, `src/job-source.ts`, `src/job-front.ts`, `src/job-contract.ts`, `src/rebuild.ts`, paired i18n catalogs, and large browser/unit test suites into focused acyclic modules with zero new dependency cycles.
* Move toolchain to TypeScript 7 and `bun lint` (removing ESLint), refresh dev pins (`@rig-c/parts` `2.80.0`, `@rig-c/play` `1.28.0`), and reduce translation writes and stale screen bindings (#1411, #1415, #1417, #1484, #1489).

## 5.7.1

A patch release. When a rig is rebuilt and republished into the same job host, the open job page now shows the new result even if its saved view cannot be applied. Commands, flags, URLs, record schemas, publications and acts keep their behavior.

### Fixed

* When a republished rig replaced the one on screen, the job page carried over the earlier saved camera region. If the new framing could not fit that region within zoom 0.25 to 8, the page kept the earlier rig with a `VIEW_CAMERA_RANGE` banner, and sending a comment was refused because the source was stale. The page now opens the new result at Fit in that case. A saved region that fits is still applied, and the stale-source refusal is unchanged (#1407, #1408).
* The `@rig-c/parts` dev pin moves to 2.79.1.

## 5.7.0

A minor release. A printed Review URL now opens however it is opened: typed, from a link on another site, through a browser extension, or on reload. The capabilities and tokens keep gating everything they gated before. Commands, flags, URLs, record schemas, publications and acts keep their behavior.

### Changed

* The job host, the `rig-review open` workspace host, the control server and every `/api/live` upgrade no longer refuse a request because of its `Origin` or `Sec-Fetch-Site`. Where a capability or token was already required, it is now the only gate. The listeners stay loopback-only, and no route sends `Access-Control-*` headers, so a page on another site still cannot read a response (#1403, #1404).
* An `Origin` check stays only on a route with no token that writes or changes content on disk. Those routes are local comments, compare session changes, producer runs, strip export and the standalone Parts crop on the direct `rig-review` servers (#1403, #1404).
* The `@rig-c/parts` dev pin moves to 2.79.0.

### Removed

* The refusal codes `JOB_SAME_ORIGIN_REQUIRED`, `WORKSPACE_SAME_ORIGIN_REQUIRED` and `CONTROL_SAME_ORIGIN_REQUIRED` are removed, with their catalog entries. When you move your Review pin to this release, update any consumer test that asserts one of them so it checks the route's new result (#1403, #1404).

## 5.6.0

A minor release. A job host started by a generator can publish deterministically, and its publications say so. Live hosts, commands, flags, URLs, record schemas and acts keep their behavior.

### Added

* `startJobHost` takes an optional `seeded: {seed, at}`. `seed` is 1 to 128 characters of `[A-Za-z0-9._-]`, and `at` is a UTC ISO 8601 instant the caller pins. The option exists only on the start API; there is no environment variable, CLI flag or request field for it.
  * Under the option, the job ID derives from the seed alone. The publication ID and the public `instanceKey` derive from the seed, job, generation and `sourceHash`. Event cursors derive from the event index, and act IDs from the publication and `submissionId`.
  * Every `publishedAt`, act `at` and project interview evaluation time equals `at`.
  * The same seed, `at` and package bytes give byte-identical publications, publish receipts, `published` events and act@10 records, in any project or state directory.
  * The values that stay random reach no publication or act. They are listed beside the option in the docs (#1400, #1401).
* `JobPublication.seeded: true` marks a publication made by a seeded host, on the stored record, the publish receipt, the `published` event, status and the display envelope. A live host never writes it. Acts are not marked, and the act@10 decoder is unchanged (#1400, #1401).
* A new refusal, `JOB_HOST_SEED_CONFLICT`, means the derived job ID is already held for a different root in the same state directory. Under a seed:
  * the same seed and root after close refuses `JOB_CLOSED`;
  * a second page reusing a `submissionId` with different content refuses `JOB_IDEMPOTENCY_CONFLICT`;
  * seeded and live starts on one listener refuse each other with `JOB_HOST_REUSE_MISMATCH` (#1400, #1401).
* Tests and the docs now state that a current-rig manifest may declare `frames`, the recorded `rigc-frames/1` clock. Review seals it, and animate pins then store the producer frame index (#1397, #1398).

### Changed

* The `@rig-c/parts` dev pin moves to 2.75.0.

## 5.5.0

A minor release. Comment acts on package publications now list the publication's sealed files. Commands, flags, URLs, `./job-host`, record schemas and publications keep their behavior.

### Added

* A `rig-review/act@10` comment act on a package publication (the `current` selector, rig, draft, post and parts) carries an optional `source.files`. It lists the `{path, sha256}` rows of the publication's sealed files, in seal order. Review's act writer fills it from the publication the send was matched and re-checked against, so a consumer can bind a comment to a sealed spec, such as the rig config, without re-deriving it. A seal that changed before the send still refuses with `JOB_ACT_SOURCE_STALE`. The decoder checks the row shape, unique paths, the order and the existing 4,096-row cap. It does not check the list against `sourceHash`. Record acts already carried `files` and are unchanged. Stored acts without the field decode unchanged, and the publication, its source binding and `sourceHash` do not change (#1394, #1395).

### Compatibility

* An act@10 decoder from Review 5.4.0 or earlier refuses a package act carrying `source.files` with `JOB_ACT_INVALID`. A consumer that reads act@10 through `parseCommentOnlyAct` must move to 5.5.0 before reading acts written by 5.5.0.

## 5.4.0

A minor release. Publications record when they were committed, and on the parts view the Difference switch works without the original painting. Commands, flags, URLs, `./job-host`, record schemas and acts keep their behavior.

### Added

* A job publication carries an optional `publishedAt`, a UTC ISO 8601 time that Review sets once when the publication commits. It appears on the publish result, the `published` event, job status and the retained display envelope. Exact replays and retained reads keep the first value. Publications stored before this omit it, and it is outside `source.sourceHash` and every other content hash. A consumer may compare it with times it records itself (#1391, #1392).

### Fixed

* On the parts view, the Difference switch stayed disabled when a publication declared `painting_in_rig` but had no original painting, although the server could draw the difference. It now follows the server's `differenceAvailable` alone. Reference and Side by side still refuse with `REFERENCE_ABSENT` (#1388, #1389).

### Changed

* The `@rig-c/parts` dev pin moves to 2.74.0.

## 5.3.2

A patch. A published question set shows its prompt and options on the job page again, read-only. Commands, flags, URLs, `./job-host`, record schemas and acts keep their behavior.

### Fixed

* When Create published an option set as the job's head, the job page showed its pictures and Comments but not the question's prompt or options. The right panel now shows a read-only **Question** card above Comments for each set. The card gives the prompt on one line and each option's label with its effect beneath, and it marks the recommended option. When there are several sets, the first card is open and the others are closed. There is still no answer form, so answers stay in chat. The cards follow the head: a question published after a current-rig head shows its card, and a later head with no questions removes it (#1385, #1386).

### Changed

* The `@rig-c/parts` dev pin moves to 2.73.0.

## 5.3.1

A patch. On the parts view, a click-placed pin now saves its comment. Commands, flags, URLs, `./job-host`, record schemas and acts keep their behavior.

### Fixed

* On the parts view, a click to pin opened the comment box, but saving was refused with `PARTS_COMMENT_EMPTY`. Only a dragged area could be saved. A click now records the one image pixel under the pointer as a 1×1 region, and its part chips pick the frontmost part under that pixel. Empty dragged regions and stored records are still refused (#1382, #1383).
* After a comment refusal, the error on the act row now clears when a comment is saved (#1383).

### Changed

* The rig screen's top bar, right panel and main view moved out of `web/main.ts` into shared modules. Nothing visible changes (#1378, #1379, #1381).
* The `@rig-c/parts` dev pin moves to 2.72.0.

## 5.3.0

A minor. Compare and the owner workspace now open in the one shared rig workspace, and a Build A or Build B pinned comment can carry a frame range. Commands, flags, URLs, `./job-host`, record schemas and acts keep their behavior (#1363).

### Added

* A pinned comment on Build A or Build B may carry an inclusive frame range that contains its frame. Before, the range had to be that single frame. Old records still parse (#1364).

### Changed

* `review compare a b` and `open --compare` open the shared rig workspace instead of a separate Compare page. Reference, Build A and Build B share one viewport and one playhead. Setup and Animate act on the last active rig pane, and a click on Reference moves the camera focus only. The Compare mode tab holds provenance, the synchronization trace, the frame-strip export and the pair's comments. Feedback JSON and Issue Markdown sit beside Send comments on a pair (#1365, #1366, #1367).
* Owner workspace targets are tabs in the shared header instead of retained frames. A long title is shortened with a tooltip, and a target's status shows only when it is unavailable. With two or more targets the header has no title, and there is one language picker. The page's Content-Security-Policy no longer has `frame-src` (#1368).
* The local servers share one listener and one route dispatch for producer tools, Parts reads and comment writes. The number of `Bun.serve` sites drops from five to two. Route tests compare status, headers and bytes against the earlier routes (#1369, #1370, #1372, #1373, #1374, #1375).
* The docs describe Compare as a mode of the workspace and owner targets as tabs (#1371).
* Internal `src/` and `web/` exports that nothing used were removed or made private. They are outside the supported import surface (docs/STABILITY.md) (#1357, #1360, #1362).
* The rig screen's bottom panel (inspector instruments and transport) moved out of `web/main.ts` into the modules that already own those tools. Nothing visible changes (#1377).
* The `@rig-c/parts` dev pin moves to 2.71.0.

### Removed

* Compare's separate frame-range feedback form. A range is entered as Start and End on a pinned comment on pane A or B. A side and range without a pin, named-bone and obscured-slot targets, and feedback on a scratch Apply build are no longer form fields (#1365).
* The frame-strip export's "entered start–end frames" mode. The feedback-ranges mode and `strip compare --frames` remain (#1365).

## 5.2.0

A minor. A `current` rig publication can now carry chest landmarks, so the Chest regions / Landmarks editor is seeded on a current-path rig page as it is on a `rig`-selector page. Other selectors, schema identifiers and acts keep their behavior.

### Added

* `current` publications with `output: "rig"` may declare `chestLandmarks`, under the same parser and the same model, config and seed binding as the `rig` selector. The config may be any file the reader declares in `files`, not only the project's default config path. A `chest-landmarks` carrier made on that page names the displayed model and carries the current selector and record hash. `current` parts and direction publications still refuse chest landmarks, and the other numbered-only declarations stay refused on `current` (#1344).

### Changed

* The `@rig-c/parts` dev pin moves to 2.70.0.

## 5.1.2

A patch with one fix.

### Fixed

* A comment send with pinned image comments is no longer refused `JOB_BODY_LIMIT` above 256 KiB. The comment-only act now gets the capture bound the verdict kinds already had, so a candidate or job page stores all of its comments with their crops. Plain comments keep the 256 KiB bound (#1350).

### Changed

* The `@rig-c/parts` dev pin moves to 2.68.0.

## 5.1.1

A patch with one fix.

### Fixed

* A job page no longer opens the inspector drawer over the main view on load when the window is too short for the docked panel. The page selects its tab as before and keeps the drawer closed, as a plain package page does (#1347).

## 5.1.0

A minor. Review publishes a composed candidate take from Create as its own comment-only job, through the new `candidate` package selector. Existing selectors, schema identifiers and acts keep their behavior.

### Added

* Publish a composed candidate take as its own comment-only Review job. The candidate selector seals the receipt and take, and comments carry the option identity in the existing source binding (#1341).
* The candidate selector admits the sealed receipt `rig-create/candidate-preview@1` and take descriptor `rig-create/candidate-take@1`. A bad receipt refuses with `JOB_CANDIDATE_RECEIPT_MISMATCH` and a bad take with `JOB_CANDIDATE_TAKE_SEAL_MISMATCH`. Older Review versions refuse the selector with `JOB_REQUEST_INVALID`, so consumers reading candidate acts pin 5.1.0 (#1341).

### Changed

* Job snapshots clone source files on filesystems that support it, and copy them elsewhere. Seals and refusals are unchanged (#1343).
* The `@rig-c/parts` dev pin moves to 2.64.0.

## 5.0.0

Review is now a comment-only inspection tool. Reviewers leave comments; Review no longer records new verdicts, sign-offs, checkpoints or asks, and every stored decision stays readable and replayable. Review also plays an authored scene camera from Create's sealed `sceneReport`.

**Read before upgrading:**

* **Fresh decision submissions refuse.** New `review-verdict`, `parts-verdict`, sign-off and checkpoint submissions through the job act port refuse with `JOB_ACT_KIND_DISABLED`, and the standalone and joined parts verdict writes are retired. Callers that wrote decisions through Review must stop; replaying a committed act is unchanged.
* **Removed public API.** The job API drops `ask`, `ask-batch` and the `askBatch` capability; the CLI drops `session ask`; `--picks-dir`, `POST /api/interview/picks` and `interviewPicksRecord` are gone; `@rig-c/review/job-host` drops the decision submission exports; `JobStatus` drops `enabledActKinds`; review-verdict types drop `image-review`; `GET /api/stage-parts` drops `verdictReadOnlyReason`; and `GET /api/interview` drops `questions[].set.context` for standalone reviews and package publications. Each entry below names its replacement or the reader that remains.
* **Camera packages need the exact pins.** A package with `sceneReport` needs `@rig-c/play` 1.28.0, and Create must pin this Review version: earlier Review versions skip `sceneReport` without refusing the package.
* **`current` direction@4 opens only as a job publication.** `rig-review <manifest>` on a package whose direction is `rig-create/direction@4` refuses with `DIRECTION_SCHEMA`, as 4.24.0 specified: direction@4 is read on a `current` publication from `job open`, and the standalone and numbered paths keep @1 to @3. This is not a regression.

### Added

* Review reads the optional sealed `sceneReport` manifest entry. Authored shots play through their camera, and pinned comments and crops follow the displayed frame and projection. This requires `@rig-c/play` 1.28.0. Older Review versions silently skip `sceneReport` without refusing the package, so camera packages require Create's exact Review version pin. Review names report admission failures as `SCENE_REQUIRED`, `SCENE_SOURCE_MISMATCH`, `SCENE_CAMERA_REPORT_INVALID`, `SCENE_CAMERA_REPORT_TOO_LARGE`, `SCENE_CAMERA_MODEL_MISMATCH` or `SCENE_CAMERA_CLIP_MISMATCH`. It reports invalid camera sampling or geometry as `SCENE_CAMERA_CLOCK_INVALID` or `SCENE_CAMERA_VIEW_INVALID`, and a mismatched authored take as `DIRECTION_TAKE_MISMATCH` (#1316).

### Changed

* Leave comments on live reviews and in Compare without choosing a verdict. Send comments saves feedback locally when you open a package or parts folder (#1232).
* Output from a build on one side no longer appears while the other side is selected, and its result is shown when you return.

### Fixed

* Compare shows the wind for the selected time after a paused seek, regardless of earlier playback (#1301).
* Compare's view controls read Zoom in · Zoom out · Fit · 1:1 like Rig's, and 1:1 works as it does on Rig: the active pane goes to native scale and synced panes keep their relative view (#1282). The View switch follows with the Compare toolbar migration.
* Compare refuses a reading seek past the shared clip instead of seeking to a different time (#1302).
* Compare keeps the selected chest-row bones when Apply, Undo or Reset reloads the picked build (#1304).
* Compare shows the Idle refusal instead of the other side's tracks when the picked side has no producer handoff (#1305).
* Idle, dial, and animation previews stay visible in Compare while you use the turn pad (#1303).
* A checkpoint without a note no longer shows the "Record checkpoint notes and outcomes." placeholder, and the empty Review notes row is hidden (#1225).
* The missing-model refusal keeps only its first sentence, "This request has no compiled model." (#1225).
* The parts Difference operand reads "Previous draft · <id>" instead of "Previous accepted draft · <id>" (#1225).

### Removed

* **BREAKING.** Removed `--picks-dir`, `POST /api/interview/picks`, the `interviewPicksRecord` export and the per-question `saved` field in `GET /api/interview`. Historical `rig-review/interview-picks@1` files still parse. Legacy workspace state accepts and ignores `picksDir`, and new state omits it (#1225).
* **BREAKING in 5.0.0.** The job API removes `ask` and `ask-batch`, their request and response types, and the `askBatch` capability. The CLI removes `session ask`. Stored asks and acts remain readable through history and act retrieval (#1225).
* Fresh `parts-verdict` and `review-verdict` job submissions refuse with `JOB_ACT_KIND_DISABLED`. A committed submission still replays its stored act (#1233).
* Retired standalone parts verdict and package session writes, including the parts CLI's durable save notifications. Send comments saves feedback locally, and existing verdicts and sessions remain readable (#1233).
* Retired the joined rig+parts verdict POST. The standalone server returns HTTP 405 for `POST /api/stage-parts/verdict`. Send comments saves comments locally on the joined package, and existing joined verdict files remain readable through GET and HEAD exports (#1318).
* **Breaking in 5.0.0.** `GET /api/stage-parts` drops `verdictReadOnlyReason` when the stage parts view is read-only. `readOnly` remains on the response (#1225).
* Removed Compare session status storage, hidden rig review-status and submit DOM residue, client draft status writes, and 25 orphaned decision catalog entries while keeping historical session and draft readers (#1225).
* Remove the unused internal `bindJobAsk` (#1225).
* **Breaking in 5.0.0.** In-process job status drops `enabledActKinds` from `JobStatus` and `JobStatusV3` with no replacement field. The public historical tuple `JOB_ENABLED_ACT_KINDS` and its member type `JobEnabledActKind` remain available (#1319).
* **Breaking in 5.0.0.** `JobReviewStage` and the review-verdict values in `JobActValues`, `JobUIActValues` and `JobCommentsActValues` drop `image-review`. Stored image-review asks and `JobLegacyAct` image verdicts at act@2 remain readable and replayable (#1104).
* **BREAKING in 5.0.0.** `@rig-c/review/job-host` removes the retired decision submission exports `prepareJobRecordAct`, `JobUIActValues`, `JobRigCapture`, `JobUISubmission`, `JobRecordUIActValues`, `JobRecordUISubmission`, `RecordUIActValues` and `RecordUISubmission`. `JobUISubmissionV3` and `UISubmissionV3` now describe comment-only submissions. Stored decision acts remain readable and replayable (#1225).
* **Breaking in 5.0.0.** `GET /api/interview` drops `questions[].set.context` for standalone (including joined) reviews and package job publications. Explicit record `option-set` publications still return it. Package publication skips pending context validation and sealing. Pending questions carry empty `images` and `hasParts: false` and contribute no context diagnostics. New package publications can have a different `sourceHash` when pending-only context files leave the sealed file set.

### Internal

* The `@rig-c/parts` dev pin moves to 2.63.1 (#1170).

## 4.24.0

The turn pad now leaves the animation alone until you use it. While you have not touched the pad, the clip drives the dials. When the pointer leaves the viewport, an unheld pad eases back to the clip. Hold still keeps the angle you steered to. A `current` direction publication now takes Create's `rig-create/direction@4`. Compare in the owner workspace uses the same shell as the other owner screens.

**Read before upgrading:**

* **The turn pad no longer overrides an untouched clip.** Earlier versions set every pad axis to 0 on load and wrote it over the clip's keyed values on every frame. Now an untouched pad writes nothing and the clip's keyed turn plays. Moving the pointer over the viewport engages the pad. Leaving the viewport releases an unheld pad back to the clip: smoothing eases the release, and with smoothing off it is immediate. A held pad does not release, and Hold pressed after leaving keeps the last steered angle. In Compare, each pane returns to its own clip.
* **An absent `turn` now means "the clip drives".** View links, local drafts, bookmarks and comments made while the pad is untouched carry no `turn`. Restoring a view without `turn` hands the dials to the clip. Earlier versions restored it as a held 0. Records that carry `turn` restore exactly as before. Readers that need a pad value must treat a missing `turn` as "no override", not as an error or 0.
* **A `current` direction publication accepts only `rig-create/direction@4`.** It reads `schema`, `take.duration` (above 0) and `take.loop`. It binds the manifest `model` without comparing it to `rig.model`. On `current` these refuse `JOB_SOURCE_MISMATCH`: any other direction schema (including @1 to @3), a missing or invalid `take`, a declared manifest `scene`, and a direction file over 256 KiB. Numbered selectors (`draft`, `rig`, `post`) are unchanged. `JOB_ERROR_CODES` and the exported types are unchanged.

### Changed

* The turn pad leaves untouched dials to the clip, releases on pointer leave, keeps the steered angle for Hold, and saves no `turn` while untouched (#1287, closes #1283).
* `current` direction publications read Create's `rig-create/direction@4`. On `current` the direction panel's authored row drops the rig version: "Authored direction · {file} · SHA-256 {hash}" (#1286, closes #1280).
* Compare in the owner workspace uses the shared owner shell, which carries its header and actions (#1281, refs #655). The owner review shell is one shared component (#1277, refs #655).

### Internal

* Tests write working output under cleaned temporary directories (#1278, closes #1270).
* A test checks the error-code list in docs/REVIEW_PACKAGE.md against `JOB_ERROR_CODES` (#1279, closes #1273).
* docs/SCREENS.md records Compare's path to the single entry (#1284, refs #655).

## 4.23.0

A producer can publish its current output for review without numbering it. The new `current` selector opens the Parts, rig or direction screen for that output. Comments sent on it still reach the producer while the producer keeps writing its project record. The owner workspace now loads the same `main.js` as every other screen.

**Read before upgrading:**

* **New selector `{kind: 'current', output: 'parts' | 'rig' | 'direction', record}`, additive.** `JobSelector` gains the arm, and `JOB_ERROR_CODES` gains `JOB_CURRENT_RECORD_MISSING`, `JOB_CURRENT_RECORD_MISMATCH` and `JOB_CURRENT_OUTPUT_MISMATCH`. Older Reviews refuse `current` with `JOB_REQUEST_INVALID`, so a producer that publishes it pins 4.23.0 or later. `draft`, `rig` and `post` are unchanged.
* **What a `current` publication must carry.**
  * `record` equals the sha256 of the frozen `project.json`. A missing record refuses `JOB_CURRENT_RECORD_MISSING`, and a different hash refuses `JOB_CURRENT_RECORD_MISMATCH`.
  * The files match the output:
    * `parts`: parts and part ids, with no model or direction;
    * `rig`: a model with no direction;
    * `direction`: a model and a direction file.
    Anything else refuses `JOB_CURRENT_OUTPUT_MISMATCH`.
  * `plan` is null.
  * `previousDraft`, `previousBuild`, `answeredDirectionFeedback`, `chestLandmarks` and `checkpointEvidence` refuse `JOB_SOURCE_MISMATCH`. `commit` is allowed.
* **No asks on `current`.** Every ask and `ask-batch` subject refuses `JOB_ASK_INVALID`. The page offers Send comments, which sends the comment-only `rig-review/act@10`.
* **The send check on `current` skips the project record.**
  * An act@10 on a `current` publication checks three things: the publication is still head, every other sealed file is unchanged, and the snapshot is intact. A failure of any of them refuses `JOB_ACT_SOURCE_STALE`.
  * Writes to `project.json` after publication no longer refuse the comment.
  * Numbered selectors keep the full check, including `JOB_RECORD_MOVED`.
* **Screens.** `current` opens the same screen as its numbered counterpart:
  * `parts` like `draft` with parts;
  * `rig` like `rig`;
  * `direction` like `post`, with the version label omitted.
  The browser draft key is `package.id:current:<output>:<record>`.

### Added

* The `current` selector on the server and contract surface, with its three publication refusals, `JOB_ASK_INVALID` on asks, and the send check above (#1269, refs #1267 and rig-c/create#1063).
* `current` outputs open on the Parts, rig and direction screens, with their own browser draft storage (#1275, closes #1267).

### Changed

* The four `index.html` routes (single rig, Parts, job, owner workspace) build their page from one entry helper. The page bytes are unchanged (#1268, refs #655).
* The owner workspace loads the shared `main.js` bundle instead of its own. Its page marks `#app` with `data-review-screen="workspace"`; nothing else in its DOM changes (#1272, refs #655).
* The development pin on `@rig-c/parts` is 2.61.0 (this release, refs #1170).

### Fixed

* The owner-workspace browser suite no longer fails when a comparison frame has not created its document yet (#1274, closes #1271).
* The 4.22.0 notes below now say the main toolbar keeps to one row where the width allows, matching the release page.

## 4.22.0

Reviewers now give feedback through comments. Fresh sign-off, checkpoint and interview-picks asks are refused. The sign-off, checkpoint Pass / Fail and interview answer forms are removed. Edit Mesh and chest landmarks travel on the comment-only act. Rig, direction and parts verdict asks keep their Approve / Request changes buttons.

**Read before upgrading:**

* **Three ask kinds are refused when they are new: `signoff` (including `plan-approved`), `checkpoint` and `interview-picks`.** A new ask, or `ask-batch` subject, of these kinds gets `JOB_ASK_INVALID`. A new page or record submission of these kinds gets `JOB_ACT_KIND_DISABLED`. The check runs after the replay lookup, so an act that was already accepted still replays byte for byte. Historical acts, records and `rig-review-session/1` files still read, publications that declare these subjects still parse, and the compatibility types stay. `review-verdict` (rig-review, direction-review) and `parts-verdict` asks are unchanged. No export is removed.
  * **Sign-off and checkpoint:** a producer has nothing to do if it does not ask for them through Review. Create publishes neither as a Review ask. The checkpoint Before / After / Difference pair still shows from the evidence packet, without an ask.
  * **Interview picks:** a producer that still publishes a picks ask at an interview step takes the answer through its own route instead. In Create, that route is the owner chat `rig-create interview-answer … --pick <ask>=<option-id>`. `open --project … --picks-dir` refuses with `INTERVIEW_PICKS_DISABLED`. Review no longer shows old interview answers or notes, and agents and the CLI read them unchanged.
* **Edit Mesh and chest landmarks ride `rig-review/act@10`.** Mesh-edit and chest-landmark drafts are sent as `value.carriers` on a comment-only act bound to the displayed `source.model`. Request changes first sends the drafts as a carriers-only act@10, then sends the verdict without them. The rig verdict decision no longer carries `meshEdits` or `chestLandmarks`. Historical act@8 and act@9 verdicts read and replay unchanged. A producer that applies mesh edits or chest landmarks only from a verdict must read the act@10 carriers. Create 1.24.0 applies the mesh-edits carrier, and it records the chest-landmarks carrier with `COMMENT_CARRIER_UNSUPPORTED` but does not apply it.
* **Frame range, target and category moved onto the pinned comment.** The rig workspace's separate Structured feedback block is removed. A pinned comment on the rig viewport carries:
  * Frame range (Start and End, inclusive);
  * Target type and name;
  * Category (Defect or Quality).

  The comment row reads `F0–12 (producer) · mesh · Quality`. General and parts comments are unchanged.
* **Every declared checkpoint pair can be chosen.** When a record declares more than one Before / After pair, the View switch gets a second group: `Pair 1 · <step>`, `Pair 2 · <step>`. A single-pair record is unchanged.
* **The main toolbar keeps to one row where the width allows.** The stage's minimum width is now the main toolbar's own one-row width, measured per language and screen, with 240px as the floor. When there is not enough room, Comments shrinks toward its 280px minimum first, and then Parts moves into the **Parts and settings** drawer. Saved panel sizes are untouched, and Compare is unchanged.

### Added

* Send comments is on the direction, parts and record screens, as on the rig screen (#1247, closes #1242).
* Every declared checkpoint pair is reachable from the View switch (#1255, closes #1253).
* Frame range, target and category are set on the pinned comment (#1257, closes #1249).

### Changed

* Fresh `signoff` asks (including `plan-approved`) now refuse with `JOB_ASK_INVALID`, and page `signoff` submissions refuse with `JOB_ACT_KIND_DISABLED`. Publications that declare `signoff` subjects and finalized historical `signoff` acts and records keep their readers and exports (#1244, closes #1227).
* The stage sign-off form, its "Approve…" opener and its headline are removed. A publication that still carries a sign-off subject shows no form and no error (#1246, closes #1228).
* Fresh `checkpoint` asks now refuse with `JOB_ASK_INVALID`, and page `checkpoint` submissions refuse with `JOB_ACT_KIND_DISABLED`. Records show declared pairs without an ask, and packages show the rig screen without the Pass/Fail form. Publications declaring `checkpoint` subjects, finalized historical `checkpoint` acts and records, and standalone `rig-review-session/1` checkpoint outcomes keep their readers, and a committed submission still replays its stored act (#1252, closes #1229).
* Fresh `interview-picks` asks now refuse with `JOB_ASK_INVALID`, and page `interview-picks` submissions refuse with `JOB_ACT_KIND_DISABLED`. The answer form is removed. Publications that declare picks subjects, finalized historical picks acts and `rig-review/interview-picks@1` files keep their readers, and a committed submission still replays its stored act (#1251, closes #1230).
* Edit Mesh, chest landmarks and the Answered-by marker ride the comment-only act. `answeredDirectionFeedback` also resolves to an act@10 on an earlier direction post. The mesh editor hint now names Send comments (#1243, closes #1231 and #1245).
* The development pin on `@rig-c/parts` is 2.60.0 (#1265 and this release, refs #1170).

### Fixed

* With the comments panel open, the main toolbar stays on one row where the width allows, and takes fewer rows below that (#1256, closes #1248).
* The checkpoint View switch no longer moves when the label changes from After to Difference (#1263, closes #1258).
* A comment being typed is no longer closed when the list refreshes. Its text, focus and cursor stay (#1264, closes #1260).
* Browser tests wait for the displayed receipt before approving or commenting (#1261, #1262).

## 4.21.0

A reviewer can send comments on their own, without answering a question. The new Send comments button in the top bar sends the unsent pinned and general comments as one comment-only act, and a pending question stays pending. An option-set publication can now carry no picks subject, as a set of images to look at and comment on.

**Read before upgrading:**

* **New act `rig-review/act@10`, additive.** `kind: "comments"`, with no `askId`, verdict or decision. No existing act or ask schema changes, and no ask kind is added. `JobAct` gains the `JobCommentOnlyAct` arm, so a consumer that reads `act.askId` narrows by `schema` first. Older decoders refuse @10 with `JOB_ACT_INVALID`. See the [act@10 wire contract](docs/REVIEW_PACKAGE.md#comment-only-act-act10).
* **New optional `source.commit`, additive.** A publication may declare `commit` (40 lowercase hex). Review echoes it unchanged as `source.commit`. When it is absent it is omitted, never `null`, so existing publications keep their bytes.
* **The already-sent record is kept by the browser.** A comment sent on its own is not carried again by a later act. That rule is kept by the page (memory and `localStorage`), not the daemon. If that store is cleared, a later verdict act can carry those rows again. The verdict path that could carry them is removed in [#1232](https://github.com/rig-c/review/issues/1232).
* **Option sets without a picks subject.** An option-set publication with no `interview-picks` subject is accepted. The one-subject-per-set form is unchanged. A subject list that is neither empty nor one per set still refuses with `JOB_SOURCE_MISMATCH`.

### Added

* Comment-only act `rig-review/act@10` and the Send comments button. With no question pending, the top line reads "We're looking at the work together. Leave your thoughts as comments." and general comments can be added. Sent comments stay listed as Submitted and are not sent again (#1239, closes #1226).
* The optional publication `commit`, echoed as `source.commit` (#1239).

### Changed

* Option-set publications may declare no picks subject (#1237, part of #1230).
* The core job tests use the comment-only act as their sample act instead of checkpoint, sign-off or picks (#1240, closes #1235).

## 4.20.0

Review can open a rig beside its sealed previous build, either from a producer's job or from the command line, and play both side by side. A checkpoint's before and after evidence no longer needs a declared checkpoint subject.

**Read before upgrading:**

* **New optional declaration, no act change.** `JobPublishedContext` and the `rig-review/1` manifest gain an optional `previousBuild` (`rig-review-previous-build/1`). The producer chooses the predecessor and supplies both display labels. Without the field, publication bytes, behaviour and replay are unchanged. The act wire format and the job runtime export inventory are unchanged.
* **New error code `JOB_PREVIOUS_BUILD_INVALID`.** A malformed declaration or a broken seal refuses the publication before the page shows it. The HTTP routes return 409.
* **Checkpoint evidence is admitted more widely.** A packet binds to its plan step and no longer needs a declared `checkpoint` subject. A declared subject that names a different plan step still refuses, and record packets still need equal checkpoint and plan step ids. Every packet admitted before is still admitted.

### Added

* Previous version view: a sealed previous build plays beside the current one, with its own label, playback and missing-capability notes (#1218, refs #1214).
* `rig-review open CURRENT --previous PREVIOUS` opens that view without a job. It accepts `--view-only`, `--current-label`, `--previous-label`, `--current-atlas`, `--previous-atlas`, `--map-clip CURRENT PREVIOUS` and `--no-clip-map`. Invalid combinations refuse with `OPEN_OPTION_INVALID`. A paired open finds the package's own producer even when launched from another directory (#1236, closes #1216).

### Changed

* A checkpoint evidence packet is checked against its plan step only (#1234, part of #1229).

## 4.19.0

A producer can now say which earlier direction comment a new post answers, and Review shows that comment in Comments as answered. A live sign-off or checkpoint answer now shows that it is being sent and then that it was submitted, where the row used to go blank.

**Read before upgrading:**

* **New optional field, no act change.** `JobPublishedContext` gains an optional `answeredDirectionFeedback: [{jobId, actId}]`, for direction packages with a `post` selector. Each entry must name the publishing job and resolve to a finalized `direction-review` verdict that Review retains for that job, bound to an earlier post. Without the field, publication bytes, behaviour and replay are unchanged. The act wire format is unchanged.
* **New error code `JOB_ANSWERED_DIRECTION_FEEDBACK_INVALID`.** It refuses the whole publication when any entry is malformed, names another job, names an unknown or ineligible act, or appears on anything other than a direction post publication. Review never drops an entry silently.

### Added

* The right Comments section shows each answered earlier comment read-only, with its kind, its original post version, the reviewer's text verbatim, and "Answered by v{0}" / 「v{0}에서 답변됨」. The reader has nothing to show until a producer sends the field: Create's writer is rig-c/create#955 (#1210, refs #1201).

### Fixed

* While a record sign-off or checkpoint answer is in flight, the act row stays, reads "Sending", and its Approve button is disabled. Once a finalized act matching the ask arrives, from the response or the stream, the row stays with "Nothing is waiting for your answer." and "Submitted" until the next ask replaces it. A failed send keeps the existing retry path and never shows Submitted. A retired pending `reopen` marker, which has no owner form, no longer counts as a waiting request (#1209, closes #1205).

## 4.18.9

Durations on the direction page read like the timeline, and the pending sign-off line in English no longer says the post is already signed. Review pins Parts 2.56.0 for development. There is no export, act or contract change.

### Changed

* Pins the `@rig-c/parts` development dependency to 2.56.0, the current release. The pin follows each Parts release (#1170).

### Fixed

* The direction header and the take label print the take duration the way the timeline does: a 10/3 s take reads 3.3333 s, not 3.3333333333333335 s. The same formatting now applies to other labels:
  * the comparison's shared range;
  * the report seek's out-of-range message;
  * the key-move status;
  * the uniform clock's frame0 label.

  Inputs, slider bounds and the values Review records keep full precision. `formatSeconds` moved unchanged to its own small module, and the timeline editor re-exports it (#1202, closes #1200).
* A pending direction sign-off reads "Post to sign: v3" in English instead of "Signed post v3". The Korean line already said this (#1202).

## 4.18.8

Review takes its turn-dial discovery from Play 1.26.0. A standalone save says plainly that it stays local, the renderer status names why WebGL fell back, and the view toolbar wraps on narrow screens. There is no export, act or contract change.

### Changed

* Pins `@rig-c/play` 1.26.0. Review imports `discoverTurnDials`, `normalizedDial`, `TurnAxis` and `TurnDial` from Play and deletes its own copies. `TurnDial.provenance` is now required, as Play declares it. On malformed model rows, discovery now skips the binding where Review used to throw. Well-formed models give the same dials, and the Turn Pad's pixels are unchanged (#1198, closes #1194).

### Fixed

* A standalone session's verdict save says it stays local. Before saving: "Saves locally. The producer receives no feedback." After saving: "Saved locally". The footer reads "Saved locally. The producer received no feedback." Both lines are also translated for the Korean screen. A live job is unchanged (#1196, closes #1188).
* When the mesh renderer falls back to Canvas2D, the status names the reason Play reports: WebGL unavailable, WebGL context lost or WebGL buffer unavailable. An explicit Canvas2D choice still reads "Canvas2D", and an unknown reason keeps "Canvas2D fallback" (#1197, closes #1151).
* The view controls wrap instead of overflowing on narrow viewports, and the view menu stays on screen (#1191, closes #1172).

### Tests

* Browser walks that wait on the producer allow 60 s on macOS. The comparison-mode walk hit-tests its handles and reads both saved records (#1195, closes #1152).

## 4.18.7

The idle key-edit lock gives the true reason on a model without a turn dial, still-capture refusals read in Korean, and the CLI help lists every command. The reference guides catch up with the code. There is no export, act or contract change.

### Fixed

* On a model without a turn dial, the idle clip's key-edit lock now says why: the producer generates the idle clip, so its keys can't be edited here (`ANIMATION_IDLE_NOT_KEY_EDITABLE`). The tooltip and the `/api/rebuild` error name `motion.animations_from`. A model with a dial keeps `ANIMATION_IDLE_GOVERNED_BY_TURN_PAD` (#1179, closes #1156).
* The `JOB_STILL_*` still-capture refusals are translated on the Korean screen, and `rig-review --help` lists the `strip` and `session` commands (#1178).
* Two catalog entries for codes nothing emits, `DIRECTION_NOT_AVAILABLE` and `INTERVIEW_MODAL_UNAVAILABLE`, are removed (#1187, closes #1183).

### Documentation

* README covers the interview, direction and sign-off screens (#1177).
* The guides agree with the code on the direction panel, the parts view, the draft-diff reader, the record-form communication panel and the idle-lock refusals. STABILITY states the current contract first and history last. The parts guide now says that a standalone compiled session saves comments and Request changes locally and delivers nothing to the producer. Feedback reaches the producer only through a live job (#1182, #1185, #1186, #1190).

## 4.18.6

Review now reads stock Parts draft-diff reports and pins Parts 2.55.0 for development. A disabled Request changes says why, and a verdict save reads in Korean. There is no export or act change.

### Changed

* Pins the `@rig-c/parts` development dependency to 2.55.0, the current release. From now on the pin follows each Parts release when Review is cut (#1174, closes #1170).

### Fixed

* The previous-draft diff reader accepts the `spec` marker that `rig-parts diff-drafts` writes and still reads `schema`. A report with neither marker refuses as `PREVIOUS_DRAFT_DIFF_INVALID reason=marker-missing`, and two markers that disagree refuse as `reason=marker-conflict`. A test runs the pinned Parts CLI on every run, so the reader and the producer cannot drift apart unnoticed (#1169, closes #1163).
* When Request changes is disabled only because there is no comment yet, the act bar shows the reason between Approve and Request changes (Add a comment where changes are needed. / 고칠 곳에 코멘트를 달아 주세요). At narrow widths it sits under the buttons. The line goes away after the first comment or pin. Other disabled states, such as saving, a closed job, warnings or a visible refusal, keep their own explanation (#1171, closes #1159).
* A verdict save shows 저장 중… on the Korean screen instead of Saving…. When a save is retried, the previous failure text clears until the new result arrives (#1173, closes #1165).

### Documentation

* Reference docs drop retired codes and stale waits, document the `JOB_STILL_*` refusals, remove session signatures, and restate the Core UI rulings in English as rules (#1162, #1164, #1168).

## 4.18.5

Review pins Play 1.25.0. Two changes keep a reviewer able to act, and an interview answer shows it is being sent. There is no export, act or contract change.

### Changed

* Pins `@rig-c/play` 1.25.0. In the before-and-after renders, the render area matched pixel for pixel (#1150, closes #1149).

### Fixed

* While an interview answer is being submitted, the disabled submit button shows Sending / 보내는 중 at a fixed width, and the form status announces it. The shared multi-set button stays busy until the last set settles. On a refusal or a network failure, the label returns, the picks and note are kept, and the form status shows the localized refusal (#1155, closes #1153).
* With Direction expanded and Comments open, the rig stage keeps its 180 px minimum. Before this, it collapsed to 0 px at 1024×768 and no comment pin could be placed. Direction and the Turn Pad scroll instead, and the bottom dock goes compact where needed. A user's own bottom-panel resize still applies within the bound. An empty comment list now says how to pin: Comment · C → click the image to pin. The Comment button tooltip no longer mentions the mesh editor (#1160, closes #1154).

## 4.18.4

Direction review shows only what a reviewer can use, and a composed direction take is drawn inside its authored stage. There is no export, act or contract change.

### Fixed

* On every direction-review screen, the six frame-feedback shortcuts that pointed at the hidden frame-range fields are hidden: Inspect pose, Inspect interval, Audio links, Mesh density, Contour curvature and Chest position. Angle inspection stays; with no inspection axes supplied it is disabled and shows the existing reason. Hidden or disabled entries ignore clicks (#1146, closes #1143).
* A composed direction take (direction@3 with `canvas_clip`) is now drawn by Play's CanvasRenderer with its viewport set to the authored stage, plus an exact clip for Play's outward raster rounding. Actor art and turned parts past the stage edge no longer show. Non-composed rigs keep the DOM renderer and their pixels are unchanged; camera, zoom, 1:1, Turn and pinned comments still use the shared viewport (#1147, closes #1145).

## 4.18.3

A direction verdict's pinned comments keep where and when they were pinned. The act stays act@6 with no new keys. Create's reader receives the anchor it already accepts for picks.

### Fixed

* A finalized direction-review verdict now carries each pinned comment as `{text, anchor}` on the existing act@6 Feedback anchor. The anchor holds the exact seconds and the seconds time basis, the stage and world rectangles, the crop, the camera with its zoom, and the Turn Pad value when one was set. A pin made on a producer or reference frame keeps that frame. Frames stay null on a take with no frame clock. General comments stay `{text}`. The words-only submission is still accepted, and historical acts keep their bytes. Before this change, the verdict carried only a projected text label, and the seconds and pin position were lost (#1138, closes #1136).

## 4.18.2

The Turn Pad works on a composed model. There is no export, act or contract change.

### Fixed

* Turn dial discovery reads the character prefix that `rig-parts compose` adds (`<id>:body_yaw_dial`, `<id>:body_turn`, `<id>:yaw_dial`, `<id>:pitch_dial`), as stated in Parts' stability contract. A composed scene with one dial character now shows its Turn Pad instead of refusing with `TURN_UNAVAILABLE`. A scene with two dial characters still has no dial, so Review never guesses. Un-composed models are unchanged (#1135, closes #1134).

## 4.18.1

Three record-screen fixes that the owner passed on their working screens. There is no export, act or contract change.

### Fixed

* A record question shows its text without the inspection-only lines. A record page drops the no-parts line and the path and sha256 line, and the navigation labels the item as the question (#1120).
* A plan step's grounds list each waypoint prompt in its own row, in source order and verbatim. A waypoint with no usable prompt falls back to its legacy text, then to the localized absence label. Grounds resolve a known interview id before a plan step. The existing 4,096-row limit counts the expanded rows (#1129, closes #1123).
* A record or interview stage with no picture keeps the five view controls (Zoom in, Zoom out, Fit, 1:1, View switch) in place and disabled. A question image or checkpoint pair enables them while it is mounted, and the disabled state returns when it is released (#1130, closes #1128).

### Changed

* Hidden parts checkpoint controls are left untouched when the parts screen opens (#1121).

## 4.18.0

A direction-review sign-off now shows what the owner signs: the post version, the accepted direction verdict and the direction summary. It no longer lists the whole plan.

**Read before upgrading:**

* **New optional field, no act change.** `PlanContext` and `PlanSource` gain an optional display-only `directionReview` (`postVersion`, `verdictActId`, `take {duration, loop}`, `camera`). It is accepted only with a declared `direction-review` sign-off subject. It stays outside `sourceHash`, `files`, `inputs` and every act, and act bytes are identical with and without it.
* **New error code `JOB_SOURCE_INVALID`.** It refuses a malformed `directionReview`, or one on any other stage.

### Changed

* On the `direction-review` sign-off, the nine plan rows give way to three rows: signed post vN, the accepted direction verdict act id and the direction summary. The summary uses the existing direction strings. A publication without `directionReview` (Create before rig-c/create#881) shows the three rows as named absences. Other sign-off stages are unchanged (#1111, closes #1088).

### Removed

* The separate `parts` build mode and the dead parts and interview header compatibility paths. The parts server serves the same single `main.js` bundle as before, and every screen is pixel-identical. The packed file list is unchanged: 200 entries before and after (#1116, closes #1114).

## 4.17.1

A second `job open` no longer fails with a raw `EADDRINUSE` when the job's host is alive but answers slowly. Create used to report this as `JOB_PUBLISH_PENDING`. Unreachable image-review internals are removed.

**Read before upgrading:**

* **No act, parser, export or type change.** The new refusals use the existing `JOB_STORAGE_FAILED` code.

### Fixed

* A live host whose `/jobs/:id/host` reply is slower than 1.5 s is now reused. The probe retries within the existing 20 s host-claim deadline instead of re-binding the host's port. A dead process or a closed listener still gets a fresh host at once. A host that stays alive and silent past the deadline refuses with `JOB_STORAGE_FAILED` (`JOB_HOST_UNRESPONSIVE: pid=… port=…`). Binding a port that the recorded live host still holds refuses with `JOB_STORAGE_FAILED` (`JOB_HOST_PORT_IN_USE: pid=… port=…`) (#1107, closes #1105, from rig-c/create#877).

### Removed

* Internal code for the unreachable image-review path. Both refusals stay byte-identical, and stored @2 image-review acts still read and export unchanged. The exported types still list `image-review`; narrowing them waits for the next major (#1104) (#1106, closes #1096).

## 4.17.0

A checkpoint whose evidence declares a before/after pair now opens that pair in the main view, with Difference between the two. A rig-backed question page now shows every question a stage publishes together, where it used to refuse.

**Read before upgrading:**

* **No act, parser or export change.** `parseCheckpointEvidencePacket` moved to its own module and is still exported from `@rig-c/review/job-host` with the same result.
* **A record publication with a rig and several question sets now opens.** In 4.16.0 and earlier it refused `JOB_DISPLAY_MISMATCH`, so a publisher had to ask one question per page. Each answered question still produces its own interview-picks act.

### Added

* A checkpoint evidence packet with a declared `pair` shows in the main view through the View switch: Side by side, Before, After and Difference ("나란히 · 이전 · 이후 · 차이"). It opens on After. A pin binds to the sealed After tile, and saved pins replay after submission. Images of different sizes disable Difference and name the reason. A packet without `pair` is unchanged on both the plan route and the package route (#1099, #716).

### Fixed

* A rig-backed record page lists every published question with "Submit review (n/K)" and partial submit, as the page without a rig already does. Every question is checked against its own sealed set, and all must bind the same rig version (#1102, closes #1101).

## 4.16.0

Animate's Repeat now repeats whichever animation is selected, not only idle. A non-idle clip such as `wind` used to play once and stop. The rig footer's help text no longer runs into the status readouts at 1600 px, and the Parts footer keeps its status on one line.

**Read before upgrading:**

* **`control.loop` keeps its values `'idle' | 'off'`, but `'idle'` now means the selected clip repeats in Animate.** Comparison keeps its idle-loop behavior. The control is labelled "Repeat" / "반복 재생".

### Fixed

* Repeat plays the selected animation in a loop, not only idle (#1091, closes #1090).
* The Parts footer status stays on one line, ending in an ellipsis with the full text in its title. Refusals show in the act row only, and Parts comment errors take the same route (#1085, closes #1034).
* The rig footer reserves the readouts' width. The help text gets the remaining space and ends in an ellipsis, with the full text in its title (#1095, closes #1092).

## 4.15.0

Review now writes interview answers at the comments act version. Every comment the owner made (a point, an area, a general comment, or a pin on a rig backdrop) reaches Create with its anchor instead of as flattened text. A job host also reports each refused owner submission once, on stdout by default or through an optional hook.

**Read before upgrading:**

* **Fresh interview-picks acts are `rig-review/act@6`.** Both package picks (formerly @2) and record picks (formerly @4) change.
  * `questionId`, `selections` (with Other text) and the survey `note` keep their wire values. Comments travel as ordered `comments[]`, and @6 has no `words`.
  * Each comment keeps the anchor it already had: Feedback (points, browser areas and rig-backdrop pins), PartsIssue, or the image anchor. Checkpoint anchors and unknown members refuse.
  * `parseCommentsAct` widens additively for picks: every act 4.14.0 accepted parses to identical output.
  * `prepareJobRecordAct` returns `RecordUIAct`, and a picks submission yields the @6 act.
  * Image-review stays on act@2. Historical @2 and @4 picks acts remain readable byte for byte.
  * A consumer whose Review is 4.14.0 refuses @6 picks carrying a Feedback or PartsIssue anchor. Pin 4.15.0 before reading answers written by this version.
* **`JobHostOptions` adds an optional `onRefusal(event)`.**
  * The event is `{code, route, bytes, limit?}`, called once per refused owner submit to `/jobs/:jobId/ui/acts`. It never carries the body or a capability.
  * Without a hook, the host writes that event as one JSON line on stdout. A hook replaces the line, and an error thrown by the hook leaves the HTTP response unchanged.
  * `JobError` gains an optional `byteLimit`.

### Added

* Interview picks are written as act@6 with structured, anchored comments, and the picks reader accepts the verdict anchor union (#1093, part of #646).
* `JobHostOptions.onRefusal`, with a default stdout line for refused owner submissions (#1089, closes #817).

## 4.14.0

Review's shared act parser now reads interview-picks answers at the comments act version, with structured comments pinned to reference images, so Create can accept them without parsing text. The chest editor's disabled button names the real reason while a published spec waits for setup. A rule from the owner is now recorded: chest landmarks are a mesh-density hint, and a circle may sit outside the mesh.

**Read before upgrading:**

* **`parseCommentsAct` accepts `interview-picks` at `rig-review/act@6`.**
  * The value carries the existing survey fields (`questionId`, `selections`, `note`) plus ordered `comments[]`. Each comment's optional anchor is `JobCommentImageAnchor`. The source is the package or record option-set binding.
  * `words` at @6 refuses, and so do unknown members, non-image anchors and picks at @7 or later.
  * `JobCommentsAct` and `JobCommentsActValues` gain an `interview-picks` arm, and `JobContextCommentsAct` excludes it. Runtime readers don't break, but a consumer with an exhaustive `kind` switch sees the new arm on its next pin.
  * Review's writers are unchanged: package picks still emit @2, and record picks @4. The writer switches only after Create's reader ships.

### Added

* `parseCommentsAct` reads interview-picks at act@6 with structured comments (#1083, part of #646).

### Fixed

* The disabled chest-edit button said the spec was unpublished while a published spec was still waiting for setup or a part. It now gives the existing "find the slot" reason (#1080, closes #1078).

### Documentation

* DESIGN.md records the owner's rule: chest landmarks raise mesh density and need not sit inside the mesh. Nothing in Review or the producer refuses a circle outside it (#1084).

### Tests

* Path and timing controls are portable on macOS (#1082, closes #1081).

## 4.13.0

Review exports the checkpoint evidence packet grammar as a pure validator, so Create can check a packet with the same rules Review uses, and a packet can now name its before and after tiles for the Difference view. An animation picked while playing keeps playing, so physics-keyed clips like wind show their response. Compare's Fit frames panes with the same box the rig viewport uses, and a pin on a sealed question image works over a retained backdrop.

**Read before upgrading:**

* **`@rig-c/review/job-host` adds `parseCheckpointEvidencePacket` and `CheckpointEvidencePacketResult`.**
  * The function is pure and never throws. It returns `{ok: true, packet}` with canonical key order, or `{ok: false, member, side?, index?, reason}` where `member` is `keys`, `tiles`, `table`, `text` or `pair`.
  * Legacy packets keep their exact bytes, and the accept and refuse rules are the same as Create's `parseCheckpointEvidence`.
* **A checkpoint evidence packet can carry an optional `pair`.**
  * The shape is `{"before": {"id", "sha256"}, "after": {"id", "sha256"}}`, placed last. Both ids name tiles in the same packet, each `sha256` equals that tile's, and before and after differ.
  * A reader on Review < 4.13.0 refuses a packet carrying `pair` as an unknown key. Consumers upgrade before a producer writes one.

### Added

* `parseCheckpointEvidencePacket` export and the optional evidence `pair`. Finalized acts whose `source.checkpointEvidence` carries `pair` decode (#1077, part of #716).

### Fixed

* Picking an animation while playback runs no longer pauses at 0 s, so a physics-keyed clip such as wind shows its response (#1075, closes #1074).
* Compare's Fit uses the shared rig viewport framing box (#1072, part of #1051).
* A comment pin on a sealed question image shown over a retained backdrop (#1071, closes #1068).

## 4.12.0

Record and interview screens put the conversation with the AI (questions, comments and confirmation forms) in a new right panel, and the bottom panel keeps only the view's controllers. A comment can be pinned on a record plan picture or on a sealed interview question image, and the pin reaches the AI as the picture's identity plus a rectangle in its pixels. General comments on an interview host now submit. Review pins `@rig-c/parts` 2.51.0, so the cloth editor reads the producer's typed target list.

**Read before upgrading:**

* **Interview-picks acts can carry `value.words`.**
  * A consumer reading acts must be on Review ≥ 4.12.0 before a 4.12.0 host writes a commented picks act. An older `parseRecordAct` refuses the act as `REVIEW_ACT_INVALID`; it never drops the field.
  * The field is optional and additive, and the act stays `rig-review/act@4`. It holds the same comment projection that checkpoint and signoff `words` use, validated by the same checker. Acts without comments keep their exact bytes.
* **A pin on a record picture projects a new comment label.**
  * In checkpoint, signoff and picks `words`, a pin on a record plan picture or a sealed question image reads `["rig-review-comment/1", mode, "reference", referenceId, referenceHash, x, y, w, h]`.
  * `referenceId` is the path of an entry in the publication's `files`, and `referenceHash` is that entry's sealed sha256. `x`, `y`, `w` and `h` are integers in the picture's natural pixels, Y down, and a point has `w = h = 0`.
  * A label that does not parse back is refused as `COMMENT_PICTURE_LABEL_INVALID`. Rig and package labels are unchanged.
  * A republished picture changes the record source, so an unsent pin is reported by the existing carry-over notice rather than moved.
* **The record and interview layout changes.**
  * Questions, comments and the checkpoint, signoff and plan-approval forms move into a right panel. The bottom panel holds only view controllers.
  * An empty bottom panel collapses, and the stage takes the height.

### Added

* Point and region comments on a record plan picture, through the existing pin layer and reference viewport. A picture pin's row reads `<picture> · Point|Region · <text>`, with no time or frame chip (#1062, part of #1048).
* Point and region comments on a sealed interview question image. `api/interview` adds `path` and `sha256` to an image only when it matches the publication's sealed `files` (#1063, closes #1048).
* The right communication panel, with the act row on every screen (#1049, #1041 and #1040).

### Changed

* Record forms move from the bottom panel into the right panel (#1055, closes #1041).
* Review pins `@rig-c/parts` 2.51.0, with `@rig-c/core` 3.8.1. The cloth editor now reads the producer's `./cloth-targets.json` export instead of falling back to the config's tags (#1064, #954).

### Fixed

* General comments on an interview record host were saved locally but never submitted. They now travel in `value.words` (#1063).
* `retainedRecordPainting` reads the declared `project.painting` instead of the first input (#1061, closes #1060).

## 4.11.0

A record plan publication can carry an optional plan picture, and a plan step's `rests_on` entry that names an interview question shows the question's text. A paused seek now lands on the same physics frame whatever happened before it. The cloth editor reads the producer's target list from its typed `./cloth-targets.json` export. A job page fetches the model and `/api/review` once per load and lets the browser cache sealed files. The Korean interface uses 레퍼런스 for the reference noun, comment rows are reworded, and a stop-time race in the owner workspace no longer fails the read of its state file.

**Read before upgrading:**

* **Optional `planPicture: {path, sha256}` on plan-kind record publication contexts.**
  * It sits next to `checkpointEvidence` and must equal an entry in `files`. It must be a png, jpg or webp, and it is refused on option-set publications. Violations are refused as `JOB_SOURCE_MISMATCH` / `PLAN_PICTURE_INVALID`.
  * The field enters the record-source digest only when present, so existing records keep their bytes and hash. `api/plan-picture` serves the sealed bytes, and the record screen draws the picture first.
  * `PlanContext` and `PlanSource` gain the optional field. There is no new runtime export and no new error code.
  * Create must pin this release before it publishes the field (#1043, closes #983).
* **A paused seek to T sets the wind clock to a fresh clock advanced to T.**
  * A paused frame is now a function of T and the world, not of earlier seeks or playback.
  * In a world with a varying wind, the frame you get by opening and then seeking changes: it now stands under the wind at schedule(T) instead of no wind (3.735 units on the breeze fixture).
  * Default and constant-wind worlds are unchanged, and playback and the #183 restart rule are unchanged.
  * A paused seek replays physics from 0 to T under the wind at schedule(T), held constant over the replay. The faithful replay is tracked in rig-c/play#265 (#1052, closes #935).
* **The cloth editor reads the producer's targets from `@rig-c/parts` `exports["./cloth-targets.json"]` (`rig-parts/cloth-targets@1`, Parts 2.51.0).**
  * The path must start with `./` and stay inside the package (through `safeFile`). Anything other than the exact schema and a non-empty list of distinct strings is refused as `CLOTH_TARGETS_INVALID`.
  * An older Parts without the export falls back by name: the editor uses the tags the config already declares and reports `CLOTH_TARGETS_UNAVAILABLE: the installed rig-parts <version> has no cloth-targets export (needs 2.51.0)`. Existing tags stay editable, and adding a new tag is refused.
  * The regex over the producer's `src/cloth.ts` is gone (#1054, closes #954).

### Added

* A plan step whose `rests_on` names an interview question id shows that question's text, with the id in the hover title. Step ids resolve as before, and unknown ids stay raw. The projected `planText` envelope (`rig-review/job-plan-text@1`) gains an optional `questions` id-to-text map (#1045, closes #974).
* When a record plan publication carries `planPicture`, the record screen draws it first in the shared reference viewport (#1043, closes #983).

### Changed

* The Korean interface uses 레퍼런스 for the reference noun everywhere. 참조 stays only on verb and "see" entries. The interview pane reads `<name> · 레퍼런스`, and every zoom readout reads `NN% · 레퍼런스` (#1042, closes #1037).
* Comment-row prefixes go through the catalog in sentence case (`Setup · Rig` / `셋업 · 리그`). In a frame-unavailable pinned row, the reviewer's text comes first, followed by a short `Frame unavailable` / `프레임을 사용할 수 없음`, with the full reason on hover. 22 Korean strings drop their bracketed English. One formatter writes the zoom readout for the rig and parts views, and the View switch on an interview job names images `Reference` or `Reference 1…n`, never file names. Feedback payloads and exported Markdown are unchanged (#1042, closes #1037).
* A job page fetches the model once per load instead of three times, and `/api/review` once instead of twice. A warm reload transfers 0.33 MB instead of 19.98 MB on the measured job.
  * The page shell (`index.html`, `main.js`, `styles.css`) is served `no-cache` with a content `ETag`.
  * Sealed instance files are served `private, max-age=31536000, immutable`, with the seal SHA-256 as `ETag`.
  * The publication, `api/review`, `api/interview`, events and every refusal stay `no-store`, so every load still reruns the package recheck (#1056, closes #1050).
* The job page's `#cap=` handoff uses the shared `hashCapabilityAccess` core. There is no visible change (#1046, closes #1003).

### Fixed

* The light-theme mesh veil stays dark, so the stage is dark in both themes. The interview question card takes its content's height, and a long list scrolls inside its row (#1039, closes #1038).
* The header mode tabs carry their unavailable reason in `aria-description` as well as `title` (#1047, closes #982).
* Reading the owner workspace's `host.json` while the host is shutting down on Linux no longer refuses with `WORKSPACE_STATE_INVALID` when the open reaches the just-unlinked file. That case is read as absent, and every other private-file check is unchanged (#1057, closes #894).
* `scripts/paused-physics-browser.ts` (#346) runs again: it installs its hooks inside the mounted rig screen (#1058, closes #1053).

## 4.10.0

A rig Request changes can now carry chest landmark edits (`rig-review/act@9`), a declared rig verdict can be answered on a draft, and an agent can report its progress to the open review page. A package may declare a producer frames record, which gives pinned rig comments a producer frame index. Every interview is answered in the Question tab beside the shared main view, the record `reopen` ask is removed, an option-set publication can carry several question sets, and a replay of a superseded publish or ask is refused. Comment seconds, part bounds, chest overlay tags, comment rows, pin hover contrast and apex label placement are corrected. The Parts devDependency moves to 2.49.1.

**Read before upgrading:**

* **New runtime exports `parseChestLandmarksAct` and `JOB_CHEST_LANDMARKS_ACT_SCHEMA` (`rig-review/act@9`) through `@rig-c/review/job-host`, from 32 to 34.** New types: `JobChestLandmarkValue`, `JobPublishedChestLandmark`, `JobChestLandmarkEdit` and `JobChestLandmarksAct`; `JobAct` gains `JobChestLandmarksAct`, and `JobPublication` gains the optional `chestLandmarks`. A consumer that asserts the exact export list must add both names (#997, closes #990).
* **A rig Request changes that carries chest landmark edits writes `rig-review/act@9`** with `value.chestLandmarks`, alone or together with `meshEdits` and act@7 comment context. Each row is bound to the published slot, the retained model and attachment hashes, the stage frame and the config-backed seed. Older decoders refuse act@9 with `JOB_ACT_INVALID`. Mesh-only submissions still write act@8, and acts with no chest edits keep their bytes. Review writes act@9 only for a rig publication that declares the draft's `contour.bust` spec with `source.configHash`; without that declaration the chest editor on a job page is read only and says why. Create must pin a Review release that exports `parseChestLandmarksAct`, and support act@9, before it publishes the declaration (#997, closes #990).
* **New `progress` verb on `rig-review/job-api@3`.** `{verb: 'progress', seq, phase, text?, step?}` returns `{status: 'accepted' | 'ignored', seq, at}`. Only the latest progress is kept: it is not an event, does not move the generation, is not replayed, and a committed publish, ask or close clears it. `JobCapabilitiesV3` gains `progress: true` and `JOB_CAPABILITIES_V3` reports it; detect support through `capabilities.progress` in `next`, since an older Review refuses the verb with `JOB_REQUEST_INVALID`. `JobHostPorts` gains the optional `subscribeJobPage`. New types: `JobProgressRequestV3`, `JobProgressValueV3`, `JobProgressV3` and `JobProgressLineV3`. `subscribeJob`, the durable event union, cursors and the CLI are unchanged. Reload an owner page left open across a host upgrade so it loads the matching bundle (#996, closes #987).
* **A declared `review-verdict` ask at stage `rig-review` can bind a `draft` selector.** The subject is unchanged and has no `draftId`. The draft branch requires the declaration, `source.model`, `source.projectHash` and a null `source.direction`, and the finalized act keeps the retained publication's `sourceHash`. The `review-verdict` source selector type now admits `draft` beside `rig` and `post`, and `JobDisplayPublication` gains the display-only hint `rigDraftVerdict?: true` (#1017, closes #1011).
* **Review no longer asks, renders or builds the record `reopen` act.** A new `reopen` ask is refused with `JOB_ASK_INVALID`, and a `reopen` subject in the page falls through to `JOB_ACT_KIND_DISABLED`. Old records and acts that carry `reopen` subjects still parse and decode, and `JobRecordReopenSubject` and `JobRecordReopenValue` stay exported for them. Create stops publishing reopen subjects from 1.14.0 (rig-c/create#696); Create pins Review exactly (#995, closes #989).
* **A replay of an agent mutation is refused when its stored result is no longer true.** A `publish` replay whose publication is no longer the head refuses `JOB_ACT_SOURCE_STALE`. An `ask` replay whose ask is no longer pending and has no finalized act refuses `JOB_ASK_SUPERSEDED` (`JOB_CLOSED` once the job is closed), and an `ask-batch` replay refuses the same way with the message prefixed `subjects[<i>]: `. Before, each returned the stored result. No error code is added (#1023, closes #1022).
* **An `option-set` publication can carry 2 to 64 question sets, one ask per set.** The asks of one publication stay pending together, and publishing supersedes none of them. `JobPublishResultV3` gains an optional `sets` (`{questionId, setId}` in order), and the retained record source gains an optional `optionSets`; both are absent for one set, whose source bytes and `sourceHash` are unchanged. Each answer finalizes one `interview-picks` act (`rig-review/act@4`): at two or more sets its `selection`, `optionSet` and `optionSetFile` name its own set, while `subjects`, `optionSets` and `sourceHash` stay the publication's, and per-act fields that disagree refuse `JOB_ACT_INVALID`. `JOB_ERROR_CODES` gains `JOB_OPTION_SET_DUPLICATE`, refused on publish for two subjects for one set or a set named twice. No runtime or type export is added (#1029, closes #1004).
* **`rig-review/1` manifests accept an optional `frames` field**, a literal package-relative path to a producer `rigc-frames/1` record. Review reads, validates and hashes it with the package, and exposes it on the loaded package as `frames: {path, sha256, sets} | null`. A package that declares it is refused by name when the record is missing, unreadable or malformed (`FRAMES_MISSING`, `FRAMES_JSON`, `FRAMES_SPEC`, `FRAMES_FIELD`, `FRAMES_DUPLICATE_ANIMATION`), or when a set does not match the compiled model animation it names (`FRAMES_ANIMATION_UNKNOWN`, `FRAMES_COUNT_MISMATCH`, `FRAMES_DURATION_MISMATCH`). Manifests without `frames` load with the same `sourceHash`, and a 4.9.x reader ignores the field (#1024, #1025, closes #1018).
* **Release order is Parts, then Review, then Create, for a config with a region take and a declared `setup_painting.rgb_tolerance`.** Parts 2.49.0 binds that tolerance in the assembly stamp at `requirements.setup_painting.rgb_tolerance`, and a reader on Parts 2.48.0 or earlier refuses such a stamp with a false `ASSEMBLY_CONFIG_STALE`. Run Review against an installed `@rig-c/parts` 2.49.0 or later before reading parts that 2.49.0 assembled for such a config. The new Parts 2.49.0 `--requirements` refusals (`ASSEMBLE_REQUIREMENTS_UNDECLARED`, `BUILD_REQUIREMENTS_CONFLICT`) cannot be reached from Review: it passes `--requirements` only to `rig-parts check`, its rebuild `build` passes none, and it never calls `assemble` (#1028).

### Added

* Chest regions on a job page open in Landmarks mode, seeded from the publication. Apply stays disabled and a hint points to Request changes; an unseeded part reports that editing is unavailable. The empty Request changes title on the job verdict path reads "Add a comment or an edit where changes are needed." (#997).
* When no ask is pending, the approval headline shows the agent's phase, step, text and a ticking age, and a quiet line after 60 seconds without an update. A pending ask always takes the headline (#996).
* On a package that declares `frames`, a pinned rig comment carries `frame: {index, basis: "producer"}` and the comment row shows the producer frame. `FeedbackCatalog` gains `frameClocks`, read by both the page and the server's comment validation. The report's clock keeps the animation it names; an animation with no set stays time-only. The comment act's shape is unchanged. Compare mode still reads only report clocks (#1025).
* A retained draft that declares the `rig-review` verdict opens on the shared rig screen, with rig modes and pointed comments, also when parts are retained (#1017).
* The Submit button at the top of the question list carries the answered count, "Submit review (2/4)", is enabled once one question is answered, and sends only the answered sets. Unanswered questions stay on the page, pending (#1029).

### Changed

* Every interview, the live record asks and the joined interview alike, is answered in the Question tab of the resizable bottom panel, with the painting in the shared main view and its Zoom in, Zoom out, Fit, 1:1 and View switch controls. The painting stays while a question form is mounted. The ask button only selects the Question tab; a pending text-only checkpoint or signoff form has its own trigger. In a narrow window the bottom drawer holding the Question form opens non-modal (#993, closes #986).
* A rig Request changes that carries mesh edits asks once for confirmation before sending; Cancel sends nothing and keeps the draft and comments. Approve and a comments-only Request changes still submit on one press (#984, closes #966).
* The previous-draft operand option on the parts Difference view shows only the draft's version name, "Previous accepted draft · <id>". The revision moves to the option's tooltip, and the control stays on the operand row (#979, closes #961).
* `@rig-c/parts` devDependency 2.47.0 to 2.49.1. Parts 2.49.1 adds a `SETUP_PAINTING_MOSTLY_UNCOVERED` warning to `rig-parts check` console output; verdicts and `check.json` bytes are unchanged, and none of Review's three check-output readers reads the line (#1028, #1031).

### Fixed

* Unsent job comments and form drafts survive a republish of the same job and draft, and two tabs share them. When the source changed, the draft-state line says how many unsent comments could not be carried over. Drafts stored under the earlier per-publication key are read once and moved (#1007, closes #992).
* A parts-verdict box-pin comment in the assembled view saves instead of failing with `PARTS_COMMENT_OUT_OF_BOUNDS` over background just outside a part. A box over a transparent hole falls back to the selected or intersecting parts, focus returns to the field after a chip toggle or resize, and Request changes with an open composer commits that draft first (#1007, closes #999).
* A record question page with no picture keeps the Question tab instead of opening a modal, and its unavailable controls keep their own label as their accessible name; the missing-picture reason moves to `aria-description` (#981, closes #955).
* The Korean comment row shows the frame basis as "F4 (프로듀서)" and "F120 (레퍼런스)" instead of English. English rows, the act, the feedback payload and exported Markdown are unchanged (#1027, closes #1026).
* A time-only comment row shows seconds as `0.850 s` / `0.850초` instead of the raw double, the Part tab prints selection bounds to two decimals in both languages, and the chest overlay's landmark tags are drawn and measured in the selected language. The feedback payload, the act and the exported Markdown's context JSON keep the raw values; only the Markdown label line's text changes (#1032, part of #1030).
* A wrapping comment row has its own 20 px line height, a hovered comment pin keeps its fill (it fell to 1.2:1 in dark and its number to 1.4:1 in light), and the two chest apex tags are placed outward on their own sides instead of crossing over the chest. `docs/DESIGN.md` and `docs/SCREENS.md` describe the top **Comment · C** entry and the live-job act row (#1033, part of #1030).

### Removed

* The record `reopen` form, its pending-subject line and its act builder, with the "Review the reopened stage." string in both languages. Reading old reopen records and acts is kept (#995).
* The interview modal viewer, with its private camera and second resizable bottom panel; interviews use the shared main view (#993).

## 4.9.1

The Parts devDependency moves to 2.47.0, so Review's tests and development producer read the split-take manifests that Parts 2.47.0 writes. No Review source behaviour changes.

**Read before upgrading:**

* **Release order is Parts, then Review, then Create.** Parts 2.47.0 stamps an occluder-split take's donor `meta.json` as the indexed field `assemble.take[i].meta`. A Parts 2.46.0 producer refuses such a manifest in its manifest reader with `PARTS_FIELD_TYPE` (`rig --parts`, `propose --parts` and `edited-part --parts` exit 1), and its `@rig-c/parts/assembly-reading` reports the unknown field as a changed assembly field, which sends a cloth Apply to a full `build`. Run Review against an installed `@rig-c/parts` 2.47.0 or later before reading a manifest that 2.47.0 wrote. Whole-layer takes and manifests with no split take read as before (#1019, closes #1016).
* **Assemble existing stamped occluder-split takes again once with the same config**, as the Parts 2.47.0 notes say. Its producer refuses an older stamp that lacks the donor binding as `ASSEMBLY_CONFIG_STALE`, and its assembly reading names `assemble.take[i].meta` as the changed field. A cloth Apply in Review reads the stamp through that reading, so it takes the stale-stamp route from 4.9.0 and runs `build` for such a take.

### Changed

* `@rig-c/parts` devDependency 2.46.0 to 2.47.0. A new test reads a real 2.47.0 split-take manifest through the installed producer's manifest reader and Review's cloth assembly reading (#1019).

## 4.9.0

An agent can now wait on a job host for a finalized act with `waitForJobAct`, and a strict attachment wakes when the live owner host commits. Cloth Apply reassembles parts when the assembly stamp is stale, Apply no longer refuses identical rigs over the run receipt's clock, and a page that has lost its access link says so.

**Read before upgrading:**

* **New runtime export `waitForJobAct` through `@rig-c/review/job-host`, from 31 to 32.** `waitForJobAct(host, {after, deadlineMs, signal})` waits on a started or strictly attached owner host until a finalized act, a closure or the deadline. It returns `{kind: 'act' | 'closed', next, cursor}` or `{kind: 'timeout', code: 'JOB_NEXT_TIMEOUT', next, cursor}`, and a refused `next` throws its `JobError` code. It sends through the host's own ports with its existing agent capability; there is no new verb, act field, capability or auth path. New types: `JobActWaitOptions` and `JobActWaitOutcome`. A consumer that asserts the exact export list must add the name. `job next --until act` uses the same loop, and its output and exit codes are unchanged (#1008, closes #1005).
* **A strict attachment's `next` now wakes on a finalized act committed by the live owner host**, before its `waitMs` ends. Before, it slept until the timeout, because it only heard its own session's notifications. A display receipt or a refused save does not wake it. `subscribe` is unchanged (#1008).
* **The last-millisecond tail of a `next --until act` wait no longer spins.** After an empty batch the loop waits out the sub-millisecond remainder instead of sending several zero-wait `next` requests (#1008).
* **A cloth Apply whose assembly stamp is stale now reassembles.** When the config propose wrote no longer matches the parts' stamp, as read by the installed producer's published `@rig-c/parts/assembly-reading`, the Apply runs `build` (assemble, rig, check) instead of `rig` over parts assembled for a different config. A fresh stamp stays on `rig`, as before. A producer that does not supply `@rig-c/parts/assembly-reading` (older than `@rig-c/parts` 2.46.0) fails that Apply with an error naming `@rig-c/parts/assembly-reading` when the parts manifest carries `assembly_config`. The parts devDependency is 2.46.0 (#1013, closes #998).

### Fixed

* An Apply over an identical rig is no longer refused `EDIT_BASELINE_MISMATCH: assembled/rig/rig/run.json`. The rig run receipt is compared field by field: only `started_at` and `finished_at` are ignored (each must still be a valid timestamp), `config.path` is compared as the file it resolves to, and every other field is compared exactly (#1001, closes #1000).
* A job page with no access capability (a fresh tab on the stripped URL, or a reload where sessionStorage is denied) says "This page lost its access link. Open the original link again to restore access." instead of claiming access expired. A capability the host refused keeps the expired notice (#1006, closes #1002).
* The Korean reviewed-source panel shows "제공되지 않음" instead of the English "Not supplied" for a missing rig or motion hash (#1010, closes #1009).
* The record question page no longer throws `TypeError` on first load in a narrow window, where the inspector body is docked into the drawer (#988, for #941).

## 4.8.0

A live job now emits the three fields 4.7.0 held back: per-comment `context` on a rig verdict (`rig-review/act@7`), mesh edits on a rig Request changes (`rig-review/act@8`), and `view.visibleLayers` on an assembled Parts issue. `EMIT_UNPINNED_CREATE_FIELDS` and `src/create-pin-gate.ts` are removed.

**Read before upgrading:**

* **Review 4.8.0 requires Create 1.13.0 or later.** Do not run Create 1.12.0 or earlier with Review 4.8.0. Create 1.12.0 refuses every `rig-review/act@8` act at decode with `REVIEW_ACT_V8_UNSUPPORTED`, and its review-act decoder reads act@6 comments but not act@7, so an act whose comments carry `context` is refused as an unsupported schema. Create's exact Review dependency pin normally prevents this pairing. Historical acts keep their readers, and standalone `described-correction` and `mesh-edit` stay reserved (#977).
* **A live rig verdict writes `rig-review/act@7` when a comment carries a stage mark.** The writer derives each comment's top-level `context` from the comment's existing stage mark: `subject` (the finalized ask, the source hash and the rig selector), `mode`, `tab`, `part` when one is selected, `region`, `camera`, and `frame` when one is set. A verdict whose comments carry no stage mark stays act@6 with unchanged bytes. The stored-act check and the CLI consumer decoder read act@7 (#978, closes #977).
* **A rig Request changes with a mesh draft writes `rig-review/act@8` with `meshEdits`.** In 4.7.0 such a submission was refused `JOB_ACT_KIND_DISABLED` and the draft stayed in the page. The mesh panel now says "In a job, press Request changes to send this edit; the producer rebuilds it." and Request changes is available with a mesh draft and no comment (#978, closes #977).
* **An assembled-mode Parts issue keeps `view.visibleLayers`**, the names of the parts shown when the comment was made. 4.7.0 stripped it. Single-part issues are unchanged (#978, closes #977).
* **`JobCapabilitiesV3` describes the host, not the current head.** `recordPublication`, `recordActSchema` and `askBatch` are reported for a whole `record-and-package` host, and `ask-batch` still accepts only a record-retained head: a package head on the same host refuses it. Check the publication's mode as well as `capabilities.askBatch`. The type and the value are unchanged; this release documents the scope (#973, closes #972).

### Changed

* docs/STABILITY.md records 31 runtime exports through `@rig-c/review/job-host`, matching 4.7.0's list, and a test holds the documented count to `Object.keys` of the entry so the prose cannot drift again. The export list is unchanged (#971, closes #968).
* docs/STABILITY.md and docs/REVIEW_PACKAGE.md no longer describe act@7 context, act@8 mesh edits or Parts `visibleLayers` as held behind a flag (#978).

## 4.7.0

A record-mode job host can now ask several record subjects in one `ask-batch` request, and advertises it as `capabilities.askBatch: true`. The parts Difference can compare with the previous accepted draft a publication carries, a post-interview question page shows its sealed scene plates and signed rig, and live rig and parts verdicts take general comments. Mesh edits on Request changes (act@8) are present but not sent in this release.

**Read before upgrading:**

* **`ask-batch` is a new `rig-review/job-api@3` verb.** It takes 1 to 64 subjects of the head record publication, each parsed like the single `ask` subject, and answers `{asks}` with `asks[i]` for `subjects[i]`. Review checks the source's freshness once for the whole batch, then creates every ask in one transaction; each ask writes its own `pending` event and moves the generation by 1. The batch is all or none: a subject's refusal keeps its code and its message starts with `subjects[<i>]: `. A repeated subject, zero or more than 64 subjects, or a package head refuse `JOB_REQUEST_INVALID`; a non-head publication refuses `JOB_ACT_SOURCE_STALE`. One idempotency key replays the whole batch. Single `ask` and finalize are unchanged (#965, closes #963).
* **Detect `ask-batch` from `capabilities.askBatch: true` in the `next` reply, never by sending the verb.** Only a record-mode host (`publicationMode: 'record-and-package'`) advertises it; a package-only host's capabilities are unchanged. An older Review answers the unknown verb with `JOB_REQUEST_INVALID`. The request and reply are typed `JobAskBatchRequestV3` and `JobAskBatchValueV3`, and `JobCapabilitiesV3` gains `askBatch: true`; all three are types through `@rig-c/review/job-host`. `ask-batch` adds no runtime export (#965).
* **Mesh edits on Request changes (`rig-review/act@8`) are in this release, but emission is off.** `EMIT_UNPINNED_CREATE_FIELDS` in `src/create-pin-gate.ts` is `false`. With the gate off, a live job writes the same act as 4.6.0 (act@6 for a rig verdict): Approve and a Request changes with a comment go through as before, a mesh draft held in the page is not sent and stays in the page, and the mesh panel says "This version cannot submit mesh edits in jobs." A mesh-only Request changes stays disabled. A submission that carries `meshEdits` is refused `JOB_ACT_KIND_DISABLED`. A consumer receives no act@8 from this release; a later release turns emission on after Create pins a Review that reads act@8 (#962, closes #952).
* **Three new runtime exports through `@rig-c/review/job-host`, from 28 to 31.** `parseMeshEditsAct` and `JOB_MESH_EDITS_ACT_SCHEMA` (`rig-review/act@8`) decode act@8 (#962), and `JOB_PREVIOUS_DRAFT_SCHEMA` (`rig-review-previous-draft/1`) tells a publisher it may send `previousDraft` (#957). New types: `JobMeshEditValue`, `JobMeshEdit`, `JobMeshEditsAct` and `JobPreviousDraft`. A consumer that asserts the exact export list must add the three names. Decoders older than 4.7.0 refuse act@8 with `JOB_ACT_INVALID`.
* **A draft publication may carry an optional `previousDraft` context.** A publisher sends it only when the installed Review exports `JOB_PREVIOUS_DRAFT_SCHEMA`. Its two composites (and optional diff file) must be sealed in the publication's `files`; a bad declaration refuses with a `PREVIOUS_DRAFT_*` detail under `JOB_SOURCE_MISMATCH`, or under `JOB_SOURCE_UNRETAINABLE` for a limit. The finalized parts act may carry `source.previousDraft`, and a pointed comment made in that comparison carries `view.comparison.operand: 'previous-draft'`. Both keys appear only when the publication carried `previousDraft`; publications and acts without it are unchanged (#957, closes #914).
* **Rig-review and parts verdict submissions take an optional `general: readonly string[]`.** The writer appends each text as an anchorless comment after the existing ones. The finalized act stays act@6, and without `general` its bytes are unchanged (#956, closes #831).
* **`JOB_SOURCE_UNRETAINABLE` size and file-count refusals now carry a message** naming the measured bytes or file count and the limit, such as `retained source bytes N exceed the L-byte limit`. The code and the limits are unchanged (#946, closes #793).

### Added

* `ask-batch` asks several record subjects with one freshness check: five subjects cost 2 publisher reads, where five single `ask` calls cost 10 (#965, closes #963).
* In the assembled parts Difference, a "Compare with" choice switches between the original painting (the default) and the previous accepted draft, named by its id and revision. It is shown only when the publication carries `previousDraft`. The previous-draft comparison covers the whole canvas and includes alpha, so a removed silhouette or an alpha-only change shows. Single-part Difference still compares with the painting (#957, closes #914).
* On a live job's rig and parts verdicts, the Add general comment entry is available. Drafts survive a reload and clear after a successful submission. A parts Request changes still needs at least one comment pinned to a part; with only general comments, the page says so next to the decision buttons. A general-only parts Approve is allowed (#956, closes #831).
* Edit mesh on a live job's rig verdict can send its edits with Request changes once emission is on. In this release the edits stay in the page (see above) (#962, closes #952).

### Fixed

* A post-interview question page shows its sealed scene plates as question images. When a question binds a rig version or a scene that the publication does not carry, the empty-picture line says so (#953, #929).
* A post-interview question page whose option set binds a rig version draws that signed rig from the record's sealed build rows. On that picture the viewport controls and Save work; verdict controls, Chest regions, Edit mesh and Apply · Rebuild are unavailable, and opening or answering approves no rig (#959, #929).
* The open comment composer no longer covers the comment area's eight resize handles. When the stage pane has no free position, the composer moves elsewhere in the main area (#948, closes #895).
* A parts verdict with no part mesh reads "Check the parts." instead of "Check the parts and meshes.", and the parts tab's hint line says that there is no compiled rig yet, so some tools and tabs are unavailable (#944, closes #923).
* A job page in a view that never delivers animation frames, such as a background tab, no longer waits forever on the waiting notice: the layout settle falls back to a 250 ms timer (#943, #941).
* When the job page falls back to a refusal code such as `JOB_WINDOW_FAILED`, it logs the underlying error with its stack to the console. The notice is unchanged (#942, #941).

### Changed

* `JOB_SOURCE_UNRETAINABLE` size and file-count refusals name what was measured and the limit (#946, closes #793).

## 4.6.0

A review package can now carry a `rig-create/direction@3` post: a take that is the composed model's own `idle`, with no camera, timing or scene.

**Read before upgrading:**

* **`rig-create/direction@3` is a new accepted schema.** `readDirectionInspection` reads its top-level `model` (`path`, `sha256`) and `take.duration` and `take.loop`, and nothing else in the document. `@1` and `@2` are read as before.
* **The `DIRECTION_SCHEMA` message changed.** The code is the same; the text now lists `@1`, `@2` and `@3`. An `@3` document without a top-level `model` is also refused as `DIRECTION_SCHEMA`.
* **An `@3` package must not declare `scene`.** One that does is refused as `SCENE_SOURCE_MISMATCH` before any scene bytes are parsed. An `@3` model that is not the inspected model is refused as `DIRECTION_MODEL_MISMATCH`.
* **`DirectionInspection` gains an optional `composed?: true`.** For `@3`, `camera.keys` and `timing` are empty arrays. Nothing changes in the value for `@1` or `@2`.
* **Known, not in this version:** an `@3` post's `take.loop: false` is shown in the title, but playback follows the Repeat idle checkbox. A paused seek to the same time is not repeatable (#935, open).

### Added

* A `rig-create/direction@3` post opens and plays the model's `idle` through the ordinary idle loop, with no seek at the wrap, so physics carries across the loop point. Its direction panel shows the title "Direction vN · N s · loop" and leaves out the legacy-take row and the two camera rows. `@1` and `@2` screens are unchanged (#936, closes #933).

## 4.5.0

An editable interview question set now takes an optional note. A job page opened before the first publication shows the shared frame and fills in place, and continuous direction playback no longer jumps at the loop point of a looping take.

**Read before upgrading:**

* **The Korean copy changed register throughout.** Every Korean catalog string now uses 해요체, so every KO string a screen shows may differ from 4.4.0. English is unchanged (#911).
* **A job's source identity is computed differently.** Job publication now resolves Parts from the designated job root, then from Review's own install, and never from the publisher's working directory. Some older records that were published from a neutral working directory without a project-local Parts get a different identity. Reloading such a record now refuses with `JOB_SOURCE_UNRETAINABLE`, which names the found and the required identity and the handoff, instead of silently rebinding (#915).
* **Continuous direction playback changed; scrub and seek did not.** Playback now advances the take through its source deltas instead of seeking every frame, so physics carries across a whole-clip loop point. A partial-clip wrap, explicit scrubbing and the first frame still seek and replay physics from rest (#930).
* **A job host now notices publications and closes committed by another attached session.** Its event subscription checks the job's stored revision about every 250 ms (#905, closes #900). After a close committed elsewhere, the host lets any request in flight finish, then about 250 ms later stops its server and disposes its session, so it is gone within roughly half a second of the close. A consumer that keeps polling the job's status from that host after the close gets a failed request, not a `closed` status: treat a failed status read after a close as closed, not as an error.

### Added

* An editable interview question set has an optional note field, saved as the act's `note`. A non-empty note shows read-only once the question is answered or closed (#903, closes #901).

### Fixed

* Physics strands on a looping take no longer jump at the loop point during continuous playback. Hold keys freeze the track and let physics settle (#931, closes #930).
* Job source identity no longer depends on the publisher's working directory (#917, closes #915).
* A job page opened before the first publication mounts when an attached session publishes, without a reload (#905, closes #900).
* Before the first publication, the job page shows the shared workspace frame and the waiting prompt on the top line (#912, closes #904), with the loading status lines empty until publication (#918, closes #913).
* A stage act refused with `JOB_RECORD_MOVED` now says that the review was updated and how to recover, in English and Korean (#910, closes #908).
* Opening a workspace no longer fails with `WORKSPACE_STATE_INVALID` when it reads `host.json` while the host is shutting down (#926, closes #894).
* A stale `JOB_STREAM_FAILED` notice clears once the event stream reconnects; notices written while it was down stay (#927, closes #906).

### Changed

* The Korean catalog uses 해요체 throughout (#916, #919, #920, #921, #922, #924, #925; #911).

## 4.4.0

In a parts job, the Difference view works again, and a failed Difference keeps the view you were on. Comment mode now stays on until you turn it off, and you can pan while it is on.

### Fixed

* In a parts job, Difference no longer fails with `JOB_REQUEST_INVALID`. An edited part saved as 8-bit RGB is decoded and compared too (#898, closes #896).
* A failed Difference paint keeps the last picture, selection and hidden layers, so you can go back to Side by side without a reload (#898, closes #896).

### Changed

* Comment mode turns on and off only with its button or C. Escape now cancels the open draft or edit and leaves the mode on (#899, closes #897).
* Holding Space and dragging, or dragging with the right mouse button, pans the view, also in comment mode. The browser menu no longer opens on the view, but text fields keep it (#899, closes #897).

## 4.3.0

In parts mode, a comment area can now be started on a pin, and a saved area can be resized and moved. Opening a comment keeps the view you are on.

### Added

* Dragging from a parts pin draws a new area; a short press still opens the comment (#892, closes #891).
* An open parts comment you can edit shows eight handles and a move surface. Enter saves the new area with the text, Escape discards it, and Shift+drag draws a new area. The part tags follow the new area until you change a tag yourself (#892, closes #891).

### Changed

* Opening a comment that matches the current screen keeps the current camera instead of jumping to the saved one (#892, closes #891).
* CI and release use the tree-verdict action at core 149bca5, so a tag release on a main commit can reuse the main verdict for the same tree (#890).

## 4.2.0

A job can now open a draft whose parts include owner-edited part files. A handoff it refuses now says why. The accepted look is held by named style tokens, and six screen bugs are fixed.

### Added

* A handoff whose parts config lists edited part receipt files (`assemble.edited_parts.receipts[i].file`) is accepted. Each receipt file is bound by sha256, then kept and sealed the same way as an occluder image (#888, closes #887).
* The accepted review look (spacing, bar heights, accents, the flat stage and type) is now a set of named style tokens, and a guard test holds it (#885, closes #883).

### Fixed

* When `job open` refuses a source because its handoff failed, the `JOB_SOURCE_MISMATCH` message now carries the handoff's own code, the config path and the detail. Before, the message was empty. Other errors are unchanged (#888, closes #887).
* The top-bar language choice shows as En or Kr on the same line as the mode buttons (#874, closes #873).
* A package checkpoint comment is saved before its comment box closes, so a reconnect no longer loses it (#878, closes #848).
* Selecting a part switches the chest editor to that part (#879, closes #847). The browser gate now runs all of its browser suites (closes #842).
* Unsubmitted comments in ordinary parts mode survive a reload (#880, closes #821).
* Changing an answer in a long interview keeps the panel's scroll position and focus (#881, closes #875).
* The compare page's zoom controls use the same order and names as the other main views (#886, closes #884).

### Changed

* After publishing, the release workflow runs the installed main-path smoke on the version it just published (#877).
* Two flaky tests are fixed: the checkpoint wire reconnect setup is idempotent, and the close-grace test no longer times two processes (#876, closes #870; #882, closes #836).

## 4.1.0

Pending asks move into a shared row beneath the top bar with direct verdict actions, a top-bar Comment entry, full-body bottom-panel tabs with a Question tab for pictured questions, and preserved part selection and camera framing across in-place rebuilds.

### Added

* The pending question becomes the full act-bar headline and submits verdicts directly through Approve or Request changes, while signoff, interview and checkpoint reuse the existing answer forms, close on save and show Saved (#833, closes #809, closes #825). Verdicts precede signoff on mixed pages, parts Approve requires zero issue rows while Request changes requires at least one (a general comment does not count), and a failed draft restoration leads the act bar and blocks every submitting control until the draft is downloaded or discarded. The checkpoint evidence grid is removed from the answer dialog while source/declaration equality, pinned table and image authentication, packet parsing, API delivery, replay, Pass/Fail answers, historical draft control values and act payloads remain unchanged.
* The top Comment button and C shortcut reveal the bottom comment list and start pinning when the subject supports it, removing the duplicate bottom Comments tab while keeping existing mode selections and draft state intact (#835, closes #828). The list appears before legacy detail fields, uses Comments / 코멘트 consistently, standalone interviews hide their unbound toolbar button, general comments remain on the existing record and direction paths, and act, draft, session and submit contracts are unchanged.
* Bottom-panel tabs switch the whole panel body instead of a two-column dock, starting in Animate with Timeline followed by Inspection (검사, renamed from Transport), Sound, Environment, Physics, Idle tracks, Readings, Requirements, Retarget and Report while Setup keeps its tabs with the same behaviour (#844, closes #838). Overflowing tabs collapse into a single-line "⋯" menu at the end of the strip while keeping the selected tab visible, the panel collapse button uses a chevron (⌄ / ⌃) with its existing accessible names, and the play/pause control (▶ / Ⅱ) moves into the main toolbar before the view controls in Animate on the rig and comparison screens.
* Live-job act controls and dialog openers move into a shared row directly beneath the top bar that hides when no ask is pending and shares state with the top bar without a footer duplicate (#845, closes #840). An early refusal shows the row without legacy controls while recovery actions stay beside blocked answers, with no act payload, field or downstream contract changes.
* A pictured interview question stays in the bottom panel as a Question (질문) tab beside the existing tabs, selecting the tab and showing the question's picture in the reference pane while the ask is pending (#851, closes #839). Leaving the tab restores the previous view, reference and camera, and after the answer is saved the act row hides while the answered question remains readable in the Question tab.

### Fixed

* A fresh job link without the tab's capability now prepends its bootstrap refusal notice at the top of the page (at y=13 instead of y=1013 in a 1600×1000 viewport), showing the reader's sentence first with the untranslated refusal code (`JOB_CAPABILITY_REQUIRED`) as the diagnostic title (#819, closes #815). Seven Korean refusal and guidance strings are normalized to 해요체, and the unused `JOB_PANEL_UNAVAILABLE` catalog entry is removed.
* Direction review hides the animation-edit refusal banner on its inspect-only screen and titles the right pane with the bound take duration (`Take · {duration} s` / `테이크 · {0}초`, such as `Take · 8 s` / `테이크 · 8초`), while editing workspaces keep their banner and rig title (#832, closes #829).
* Marking a new comment on the assembled parts view preselects the visible parts under the snapped mark region in draw order via 32×32 alpha sampling again, instead of starting with no part selected and refusing with "Select at least one part." (#846, closes #843). Item-mode marks, existing comments, manual chip toggling, the empty-selection refusal and the comment payload are unchanged.
* Inspection workspace layout and styling polish aligns bottom-panel tabs, overflow popups, chevron controls, proportional transport text, scrolling tab and parts-list containers, inset dividers, timeline ruler bounds, single-line ellipsis footer readouts, padded Comments columns and balanced main-toolbar padding (#860, closes #856, closes #837). Restore-failure act rows place the headline and buttons on the first line with the notice on the second, checkpoint and signoff dialogs size to their content in a single frame with spacing between Fail and Pass, and inert comment-panel blocks hide when no checkpoint, authoring source or declared video is supplied or when the workspace is read-only.
* An interview question without option images opens as a centred single-frame dialog (`min(94vw, 760px)` wide) with the art column hidden and the bound-source context and save button in the fields column, while pictured interview dialogs keep the three-column layout and form fields, saved bytes and the answer contract remain unchanged (#863, closes #861).
* Twelve Korean interview messages in the Question tab now use 해요체 instead of formal endings, while leading machine codes (`INTERVIEW_OPTIONS_STALE:`, `INTERVIEW_IMAGE_INVALID:`) and English strings remain unchanged (#864, closes #854).
* When a direction scene loops a non-idle clip, the footer readout labels it with the clip's manifest label or id as `<clip> · repeating` (`<클립 이름> · 반복 재생 중`), while looping idle scenes and non-scene cases keep `Actual idle · repeat enabled` (#865, closes #841).
* In-place rebuilds (Mesh Apply, region and generic patch, retarget, animation Apply, Undo, Reset, density Load and Back) preserve the selected part, Mesh panel context and—when the compiled stage bounds are unchanged—the rig and reference camera zoom, center and world framing box (#867, #869, closes #858). A part removed or refused by the new build falls back to Whole rig, and a rebuild with changed stage bounds refits the view as before.

### Changed

* The serial CI browser gate now discovers all 35 browser suites and runs the 32 enabled ones, tracking the 3 excluded suites by issue (#849, #857, #866, #867, refs #842).

## 4.0.2

Parts and rig modal forms reach their first screen faster, and image comments survive reload beyond the local draft size limit when IndexedDB is available.

### Fixed

* Parts and rig modal forms no longer preload pictures that the shared workspace loads anyway (#824, closes #813). Measured parts cold loads improved from 4.009 s median (range 3.746–4.373 s) to 1.769 s median (range 1.552–2.065 s). The 2-second target is met on the median, with one of three samples above it.
* Image comments drawn past the 512 KiB local draft size limit were dropped on reload while Submit still succeeded (#826, closes #816). Each crop is now stored in IndexedDB before the draft that references it, then restored and checked against its digest and dimensions. The PR's draw → reload → submit measurement lost no comments at 8, 16 or 32 image comments. A missing or corrupt crop drops only its own comment; the rest of the draft restores. Without IndexedDB, or if a crop write fails, the old inline format and 512 KiB limit still apply, so an oversized save can leave the older draft; the hidden storage warning and enabled Submit are tracked in #825.

## 4.0.1

Parts and rig job pages reach their first screen faster, and record option sets show their parts picture on a fresh host. The first-load performance work remains a partial fix.

### Fixed

* The first screen of a parts or rig job page no longer waits on interview images it does not show (#818, refs #813). First load is faster, but the 2-second target is not reached yet; #813 stays open. Retained questions, answers, snapshots and source identity are unchanged.
* A fresh host draws the parts picture for a record option set from its own sealed draft closure when no previous picture exists (#820, closes #814). The existing per-publication view cache validates and loads that draft; historical records with incomplete picture closures remain readable, and source and act schemas are unchanged.

### Changed

* Documentation starts the toolchain and delivery flow with Create and identifies the job window, hub and managed-front relay as removed or legacy (#812). Existing reference anchors are retained.

## 4.0.0

Direction publications now use the shared inspection workspace, with composited scene playback when a scene is declared. Review submission captures whole-rig evidence independently of the inspection view and carries multiple image comments without changing finalized act bytes.

### Breaking

* `@rig-c/review/job-host` removes `startJobHub` and the `JobHubOptions`, `JobHubJobOptions`, `JobHubJob` and `JobOwnerHub` types (#806, #808). The semantic-job hub is deleted. Use the standalone `startJobHost` or the owner workspace, which remain available along with retained-frame behavior and historical payload samples.

3.x is skipped because 3.7.0 on that line is a withdrawn version-alignment release.

### Removed

* The legacy job window and image-set public surface (#796, #798). Direction publications use the existing inspection workspace, direction panel, Comments and act bar; model-less references, checkpoints and the existing signoff modal are retained.
* The managed-front relay and unused job-window parts submission path (#801, #804). Per-package opening is now direct-only; production parts submission remains in the shared rig screen.

### Changed

* Record publications accept interview-stage approval through the existing signoff ask, modal and act when the displayed plan contains steps and declares the signoff subject (#800, #803). Package interview approvals retain nullable-plan and serialized-act behavior.
* Parts-backed record interview questions no longer crash before their form mounts (#805, #807). The existing inspector gate receives the subject's model capability, so parts and empty subjects do not read unavailable rig data.
* Direction@2 publications with a declared scene play their composited take in the existing viewport, using authored timing and camera boxes, shared view controls and pointed comments (#797, #799). Scene plates are contained and byte-bound. Direction@1 and scene-less publications keep the plain view with a reason; live post summaries use the publication selector's version.
* Setup restoration renews a cleared player before animation seeking, preserving source, camera and part selection (#796, #798). Numeric reference time in Setup no longer seeks a nonexistent animation.
* Direction-review accepts sign-off on a frozen record revision through the existing modal, bound to project and source hashes (#794, #795). No post-version selector or new act or ask field is added.
* Submit captures a fitted whole-rig evidence still off-screen from the held pose, independently of zoom, part selection, mode and view (#788, #789). The inspection state stays unchanged; large stills scale within the existing 8 MiB limit.
* Submit refusals explain in English and Korean that the review was not submitted, what went wrong and what to do (#785, #787). Diagnostic titles retain refusal codes and identify the request or client boundary for size and unrecognized errors.
* Multiple pinned image comments use stored crop references in job events and the browser stream, while consumer fetches and exports retain the full finalized act and original crop pixels (#790, #791). Full-act delivery is bounded at 16 MiB; ordinary mutation and event-metadata bounds remain unchanged.
* Closing a job after a pinned-comment act keeps its recorded crops readable by its UI capability (#790, #792). Failed crop reads mark the crop unavailable and let the stream reach closed; stored acts and crop pixels remain unchanged.
* Hub language propagation and duplicate-selector fixes preceded the hub's removal (#770, #777); standalone inspection retains one language selector (#806, #808).
* The existing install smoke accepts `--spec @rig-c/review@<version-or-tag>` to check a published package in an empty consumer project (#771, #775). The default local-pack path and installed-bin checks remain unchanged; registry mode labels checkout-parity checks as skipped.

## 2.13.0

Every Create ask now opens on the one review screen. The header owns the inspection mode, and parts packages, record publications, the interview, the plan step, sign-off and reopen all open there as modes or modals. The job window keeps only publications that have no host on that screen yet.

### Removed

* `rig-review interview <create-root> --picks-dir <dir> [--port <n>]` command (#726, #731). Replacement: `rig-review open <create-root> --project <create-root> --picks-dir <dir>` opens the interview as a modal over the review screen; `rig-review/interview-picks@1` records are unchanged.
* Stage-frame URLs `/stage-parts.html` and `/stage-interview.html`, with their `/parts.js`, `/parts.css`, `/interview.js` and `/interview.css` instance routes (#726, #731). Replacement: the one review screen, where the header mode switch (Setup · Animate · Compare) chooses the inspection mode and the act-bar ask opens the interview modal. `/api/stage-parts/*` data routes are unchanged.
* Parts screen assets `/parts.js` and `/parts.css` on `rig-review parts` (#737, #745). Replacement: the parts package opens on the one review screen at `/`; `/parts.html` remains and redirects there with its query.
* Atlas-only inputs to `rig-review parts` (a review package or `check/` folder without `parts.json`) as a way to open a workspace (#748, #761). No replacement in `parts`: they refuse with `PARTS_ATLAS_NOT_CARRIED`; open the rig review for atlas inspection. `--format json|issue` still reads saved parts and atlas verdicts.
* Hub assets `/hub/job-hub.js` and `/hub/job-hub.css` (#712, #734). Replacement: `/hub/` serves the single entry with `/hub/main.js` and `/hub/styles.css`; the `/hub/` URL and its `#cap=` link are unchanged.
* Owner workspace assets `/workspace.js` and `/workspace.css` (#712, #734). Replacement: `/` serves the single entry with `/main.js` and `/styles.css`; the owner workspace URL is unchanged.
* Job window owner surface for steps that now open on the review screen (#756, #768). Replacement: the review screen's plan step, sign-off and reopen modals; job URLs and the job API are unchanged.

No package `bin` entry, `exports` entry or other CLI flag was removed since 2.12.0.

These removals ship as a minor release, following the 2.x release policy; Create was the only consumer of the removed paths.

### Changed

* The interview opens as a modal over the review screen, using one shared form with list, image and survey questions (#708, #722). A joined Create project opens there at its current stage (#725, #764). Existing per-question notes are kept and shown read-only; there is no note input.
* The plan step, sign-off and reopen open in modals over the review screen (#710, #715). Record publications are hosted on the one screen (#750, #754). The remaining job-window owner surface and the `legacyCompiledJobStep5` layout are deleted (#756, #768).
* A live publication updates in place: selection, camera, reference and time carry over, and the act bar shows review status beside Submit (#743, #759). A carried time outside a shortened clip resets to 0, with the incompatibility notice.
* Parts packages open on the one review screen, and the old parts screen is deleted (#737, #745). Reference follows the selected part (#742, #749). Atlas-only parts packages are refused by name with `PARTS_ATLAS_NOT_CARRIED` (#748, #761).
* The header owns the inspection mode; Write review becomes Comments (n) (#735, #741). The rig subject gets a Setup Difference view (#739, #752). The hub lists subjects that are waiting and opens the review screen (#712, #734).
* Create's review comments: Review job acts write act@6 comments (#713, #720), with act@7's optional comment context still behind `EMIT_UNPINNED_CREATE_FIELDS` (#714, #717). The rig verdict act keeps its structured comment list (`feedback`) beside `words` (#746, #751). **Create now projects each comment under its own label**, instead of one `[general]` comment whose text was the whole projection. Each comment keeps its id, frames, target, category and anchor context. Without `feedback`, act bytes are unchanged, and historical words-only acts still parse. The act stays act@6 with no schema change. Evidence: the installed Create reader and projector accepted 9 of 9 fixtures; this is not Create ingest/replay acceptance.
* An SVG original painting stays the sealed reference in job metadata (#636, #730). The full visible-layer set is restored on parts comment pins (#652, #718). The managed lifecycle front binds an ephemeral port (#729).
* Shared components replace per-screen copies: the act bar and its save-state model, the view switch, view controls, bottom panel, shell regions and status bar, inspector tabs, compare camera and rig provider, and the retained frame stage (#668, #670, #673, #675, #679, #680, #681, #689, #698, #700, #701, #702, #703, #740). The screen guidance and shell-layout rulings are documented (#649, #656, #665, #757).
* Tests: one shared Chrome launcher for the browser entries, with a start limit that tolerates a cold hosted runner (#765, #767). Feedback CLI session storage is isolated (#762, #763). Overlay midpoint bounds are derived from native rounding (#744, #760). The screen copy ratchet fails on any stale ceiling (#686, #690, #704, #705). Public URL forms are locked before the single-entry move (#693, #697). Obsolete browser scripts and stage navigation are retired (#758). CI installs the CJK font from a pinned download (#728).

## 2.12.0

* Document the owner's R0–R4 Review rules: owner layout and working-screen rulings, separate main and secondary toolbars, general or pointed comments as the only feedback-input feature, main-view Difference coverage and shared viewport controls (#647). [Core UI rules](docs/DESIGN.md#core-ui-rules-owner-2026-11-11), [Code Review Rules](AGENTS.md#code-review-rules)
* Add read-only decoders and ordered comment projections through the public `@rig-c/review/job-host` facade (#653): `rig-review/act@6` covers `checkpoint`, `parts-verdict`, `review-verdict`, `signoff` and `reopen`; standalone decoders cover `rig-review-session/2`, `rig-review-compare-session/2` and `rig-review-parts-verdict/5`. Projections preserve entry order and literal text. [Comments decoder contract](docs/REVIEW_PACKAGE.md#comments-decoder-contract), [Public exports](docs/STABILITY.md#named-export-inventory)

Historical act/session readers, stored act bytes, source binding and replay remain on their existing paths. Survey selections, inline Other text and per-question notes keep their existing behavior. Retained-asset freshness and owner authority use their existing checks.

Fresh comments UI writers remain disabled pending Create #422 on main, its actual source/install/facade-import and normal @6 ingest/replay receipt with command exits, and HQ activation. This parser release is a dependency for Create #422 default CI; actual Review 2.12.0 consumer acceptance remains pending. The #650 UI work is excluded.

## 2.11.0

Display sealed plan-step `does`, `produces`, `bar` and ordered `rests_on` verbatim in checkpoint and plan-bound signoff forms (#638). D1 retains its checkpoint visual evidence, and D2 shows the plan beside pending forms. Partial fields carry named absence or invalidity labels. [Sealed plan step text](docs/REVIEW_PACKAGE.md#sealed-plan-step-text)

The server authenticates retained record bytes, seals and `projectHash`. The browser checks the closed delivery grammar and source association, including record SHA and ordered step ids/hashes, and trusts daemon-provided field values. Canonical source/act definitions and runtime schema markers remain stable. [Projection contract](docs/REVIEW_PACKAGE.md#sealed-plan-step-text)

Recorded #638 evidence comprises a fresh-server metadata replay of 9 rows and 36 fields from frozen official Create output. The frozen consumer receipt retains its Review 2.10.0 identity. Browser fixtures are labelled synthetic. Review 2.11.0 actual-consumer acceptance remains pending.

## 2.10.0

* Install Korean fonts in CI for camera captures (#631).
* Settle the camera layout before comment drags (#632).
* Expose existing compiled wire inspection controls at checkpoints (#633).
* Bind sealed checkpoint evidence to source identity (#634).
* Display source-bound evidence tiles, tables, routes and recommendations in the job UI (#635).

Retain exact pins to `@rig-c/play@1.24.0` and development-only `@rig-c/parts@2.37.0`. Browser acceptance uses synthetic fixtures. Installed Create consumer acceptance and `REAL_USER_SCENE_PENDING` remain external gates.

## 2.9.0

Return `@rig-c/review` to its `2.x` release line, with exact pins to `@rig-c/play@1.24.0` and development-only `@rig-c/parts@2.37.0`. Restore the Parts enumerator package range to `>=2.25.0 <3.0.0`.

## 3.7.0

**Explicit `@rig-c/play` source resolution in workspace builds and launches** (#610). Workspace bundling and launch paths resolve `@rig-c/play` through its explicit `@rig-c/source` export condition when building and starting the review server and web entrypoints.

Job source retention accepts the supported Parts 3.x enumerator and still refuses versions below 2.25.0 or at/above 4.0.0.

**Manual version-tag release workflow** (#608). `.github/workflows/release.yml` now triggers on deliberate `vX.Y.Z` tag pushes and explicit tag dispatches (`gh workflow run release.yml --ref vX.Y.Z -f tag=vX.Y.Z`) instead of `release-please`, requiring a strict `vX.Y.Z` tag ref (`RELEASE_TAG_FORM`, `RELEASE_REF_NOT_TAG`), resolving the tag to a 40-character commit SHA (`RELEASE_TAG_UNRESOLVED`), verifying `GITHUB_SHA` and fetched tag commit equality (`PROVENANCE_SHA_MISMATCH`), `origin/main` reachability (`RELEASE_TAG_NOT_ON_MAIN`), `@rig-c/review@X.Y.Z` in the tagged `package.json` (`RELEASE_TAG_VERSION_MISMATCH`), and npm non-existence (`RELEASE_ALREADY_PUBLISHED`) without relying on a pre-existing GitHub Release, then publishing `@rig-c/review` and the `rig-review` alias tarball and confirming `rig-review@<version>` from an empty-project install.

**Contributor and agent guidance** (#603). Repository agent instructions explicitly forbid re-implementing an existing module.

### Bug Fixes

* **workspace:** bundle and launch explicitly resolved play source (#610) (dfbb88f)

## [2.8.0](https://github.com/rig-c/review/compare/v2.7.1...v2.8.0) (2026-11-09)


### Features

* **review:** activate model-free record publications ([#599](https://github.com/rig-c/review/issues/599)) ([1029b6d](https://github.com/rig-c/review/commit/1029b6d9e99d6931b7edaff603449540eee36d9a))
* **review:** carry source-bound scene interview diagnostics ([#597](https://github.com/rig-c/review/issues/597)) ([5fe7702](https://github.com/rig-c/review/commit/5fe77027876eb86adab3609a5ef6e704733ea8c5))
* **review:** finalize declared record reopen acts ([#600](https://github.com/rig-c/review/issues/600)) ([02d0bf7](https://github.com/rig-c/review/commit/02d0bf75b96c4d87948361c1986702a65ec2ec48))
* **review:** preserve standing window state across reconnects ([#595](https://github.com/rig-c/review/issues/595)) ([815b965](https://github.com/rig-c/review/commit/815b965d0fb74ae05aed0f37d85c82e5be9c9d5c))


### Consumer compatibility

* `JobHostPorts.commitUIAct`, `JobHostPorts.readPublication` and `JobHostPorts.subscribeJob` now return `ActV3`, `DisplayPublicationV3` and `EventV3` unions (`JobActV3`, `JobDisplayPublicationV3` and `JobEventV3`), so typed consumers narrow the source and act variants they support. Existing package `JOB_API_SCHEMA` (`rig-review/job-api@2`) and `JOB_ACT_SCHEMA` (`rig-review/act@2`) wire declarations and runtime constants remain unchanged.
* `AskRequestV3.subject` and `PendingAskV3.subject` (`JobAskRequestV3` and `JobPendingAskV3`) include `RecordSubject` (`JobRecordSubject`), and `RecordPlanSubject` (`JobRecordPlanSubject`) adds the stage-only `RecordReopenSubject` (`JobRecordReopenSubject`). `DisplayPublicationV3` (`JobDisplayPublicationV3`) remains exported with the same `{publication, routes}` shape (`PublicationV3` and `{entry, apiBase, assetsBase}`). The `reopen` act value (`RecordReopenValue` / `JobRecordReopenValue`) carries exact `{stage, words}` keys and preserves empty or whitespace-only `words` verbatim, while Create owns stage eligibility and apply semantics.

Record-mode and EN/KO inspection proofs in this release use an archive-backed synthetic `readRecordPublished` reader double. Installed Create #278, Create #317 and Create #356 consumer acceptance and `REAL_USER_SCENE_PENDING` remain external gates.

## [2.7.1](https://github.com/rig-c/review/compare/v2.7.0...v2.7.1) (2026-11-09)


### Bug Fixes

* hash declared occluder inputs in review handoffs ([#593](https://github.com/rig-c/review/issues/593)) ([310f1d2](https://github.com/rig-c/review/commit/310f1d2d7be4f289e52b782e2ae7a4799e307f57))
* preserve source-bound draft precision corrections ([#590](https://github.com/rig-c/review/issues/590)) ([663b184](https://github.com/rig-c/review/commit/663b1845e688e6c42be6a966f378f11c9880e8b3))

## [2.7.0](https://github.com/rig-c/review/compare/v2.6.0...v2.7.0) (2026-11-08)


### Features

* **job:** attest strict reuse-only owner host attachments ([741ba09](https://github.com/rig-c/review/commit/741ba090e615e25a4c595951747d854917d2da49))
* **job:** prepare sealed model-free record publication contracts ([#577](https://github.com/rig-c/review/issues/577)) ([1f79da7](https://github.com/rig-c/review/commit/1f79da7f4af794ee9826453d395bfe59793c6ebb))

## [2.6.0](https://github.com/rig-c/review/compare/v2.5.0...v2.6.0) (2026-11-08)


### Features

* keep owner playback continuous through still capture ([49e09c3](https://github.com/rig-c/review/commit/49e09c3742a6d2d852ba835ff00235d798263ec7))
* report durable parts saves and wait for finalized acts ([1d988d0](https://github.com/rig-c/review/commit/1d988d00c3ad312e6dc047d3283280c3214b2da5))


### Bug Fixes

* durably install consumer still output before stdout ([a385efc](https://github.com/rig-c/review/commit/a385efc92b3de73a6d7977008315a36fdf373252))
* **job:** recheck monotonic wait deadlines ([#576](https://github.com/rig-c/review/issues/576)) ([7227f3b](https://github.com/rig-c/review/commit/7227f3bb57701e77d86d1cd84a9b23c49f4b957c))

## [2.5.0](https://github.com/rig-c/review/compare/v2.4.6...v2.5.0) (2026-11-08)


### Features

* **session:** bind rig verdicts to displayed stills ([#565](https://github.com/rig-c/review/issues/565)) ([a78173d](https://github.com/rig-c/review/commit/a78173df68ce824b4a3cd470664108e2d2df6190)), closes [#557](https://github.com/rig-c/review/issues/557)


### Bug Fixes

* **parts:** omit an unrequested draft refusal ([#564](https://github.com/rig-c/review/issues/564)) ([ae281fa](https://github.com/rig-c/review/commit/ae281facc0dd4c874d0853d96220ee625a543b4b))

## [2.4.6](https://github.com/rig-c/review/compare/v2.4.5...v2.4.6) (2026-11-08)


### Bug Fixes

* read scene-anchored interview contexts and history ([23fa109](https://github.com/rig-c/review/commit/23fa1094fd59b98014daf45e7c083f4c22bfc4d6))

## [2.4.5](https://github.com/rig-c/review/compare/v2.4.4...v2.4.5) (2026-11-08)


### Bug Fixes

* admit legacy post choices without split-order adoption ([e09a88c](https://github.com/rig-c/review/commit/e09a88cc4a4b05bb01f0f1df13268f4fb1711bf9))

## [2.4.4](https://github.com/rig-c/review/compare/v2.4.3...v2.4.4) (2026-11-08)


### Bug Fixes

* **parts:** bind interpreted JSON to captured hash bytes ([#548](https://github.com/rig-c/review/issues/548)) ([691d73d](https://github.com/rig-c/review/commit/691d73d92388938f379d0761a99fd48982f756b9)), closes [#546](https://github.com/rig-c/review/issues/546)

## [2.4.3](https://github.com/rig-c/review/compare/v2.4.2...v2.4.3) (2026-11-08)


### Bug Fixes

* **direction:** accept Create direction v2 inspection ([3fba7ef](https://github.com/rig-c/review/commit/3fba7ef6c432d96cbd59c23f9714b3dad35f6b7b)), closes [#541](https://github.com/rig-c/review/issues/541)
* **direction:** accept Create direction v2 inspection ([#542](https://github.com/rig-c/review/issues/542)) ([3fba7ef](https://github.com/rig-c/review/commit/3fba7ef6c432d96cbd59c23f9714b3dad35f6b7b))
* **job:** resolve durable racing replay before revision CAS ([b3473fa](https://github.com/rig-c/review/commit/b3473fa6be3e5be88d4917f317985145a460d788)), closes [#540](https://github.com/rig-c/review/issues/540)
* **job:** resolve durable racing replay before revision CAS ([#543](https://github.com/rig-c/review/issues/543)) ([b3473fa](https://github.com/rig-c/review/commit/b3473fa6be3e5be88d4917f317985145a460d788))

## [2.4.2](https://github.com/rig-c/review/compare/v2.4.1...v2.4.2) (2026-11-08)


### Bug Fixes

* preserve job snapshot lifetimes through close ([#537](https://github.com/rig-c/review/issues/537)) ([6505a05](https://github.com/rig-c/review/commit/6505a0569ffd8b052bcf6a2b0b1b54ad045a13a9))

## [2.4.1](https://github.com/rig-c/review/compare/v2.4.0...v2.4.1) (2026-11-07)


### Bug Fixes

* cap CLI response bytes while streaming ([#533](https://github.com/rig-c/review/issues/533)) ([73fd5be](https://github.com/rig-c/review/commit/73fd5be8e50fa6c350e2c36974bea0dd94d6e9bf))

## [2.4.0](https://github.com/rig-c/review/compare/v2.3.1...v2.4.0) (2026-11-07)


### Features

* review image sets without a model through the semantic hub ([#526](https://github.com/rig-c/review/issues/526)) ([9b9deeb](https://github.com/rig-c/review/commit/9b9deeb5ed930e21cdcf38a955525b5ec409d144))

## [2.3.1](https://github.com/rig-c/review/compare/v2.3.0...v2.3.1) (2026-11-07)


### Bug Fixes

* include drawn rig geometry in stable stage framing ([#523](https://github.com/rig-c/review/issues/523)) ([cef554d](https://github.com/rig-c/review/commit/cef554d3c27edf4c27bf6598e7a8de2fbaeaff5e))

## [2.3.0](https://github.com/rig-c/review/compare/v2.2.0...v2.3.0) (2026-11-07)


### Features

* inspect independent semantic jobs in one owner hub ([#518](https://github.com/rig-c/review/issues/518)) ([fbc0181](https://github.com/rig-c/review/commit/fbc0181d05ba713da10540efbb4320aebaca6eb5))

## [2.2.0](https://github.com/rig-c/review/compare/v2.1.0...v2.2.0) (2026-11-07)


### Features

* share the owner workspace through foreground multi-target CLI ([fd9a157](https://github.com/rig-c/review/commit/fd9a157e38b242cc1fb344edcdcf130bab0df08d))

## [2.1.0](https://github.com/rig-c/review/compare/v2.0.0...v2.1.0) (2026-11-07)


### Features

* share one owner workspace across legacy open targets ([8f1b3d8](https://github.com/rig-c/review/commit/8f1b3d8e9c55811d0d2d6800f59f5ae4742f72f4))

## [2.0.0](https://github.com/rig-c/review/compare/v1.18.0...v2.0.0) (2026-11-07)


### ⚠ BREAKING CHANGES

* live jobs use rig-review/job-api@2 and rig-review/act@2. Parts identity now carries enumeratorVersion and manifest-relative image paths with roles. Close incompatible active jobs using their matching older installation.

### Features

* bind C4 jobs to the versioned public Parts enumeration ([#509](https://github.com/rig-c/review/issues/509)) ([6656149](https://github.com/rig-c/review/commit/66561493c0a62888554d04326b081761ed0b348a))

## [1.18.0](https://github.com/rig-c/review/compare/v1.17.0...v1.18.0) (2026-11-07)


### Features

* expose the public managed job host ([#506](https://github.com/rig-c/review/issues/506)) ([cb74f06](https://github.com/rig-c/review/commit/cb74f06b1588f3fde5c6b908dc98d2a0ba974387))

## [1.17.0](https://github.com/rig-c/review/compare/v1.16.7...v1.17.0) (2026-11-07)


### Features

* add a persistent live job inspection window ([#505](https://github.com/rig-c/review/issues/505)) ([ca0c0cc](https://github.com/rig-c/review/commit/ca0c0cc6bf3df3309d15feae813b93aa16fa52f8))
* add semantic live review backend ([#493](https://github.com/rig-c/review/issues/493)) ([d1eda8c](https://github.com/rig-c/review/commit/d1eda8c5b8f8d64b31cddfde1b64d307489b1630))
* prepare internal scene plate rendering ([#485](https://github.com/rig-c/review/issues/485)) ([6894e44](https://github.com/rig-c/review/commit/6894e442c15ec30ad37c1ed88a217d60913fa967)), closes [#482](https://github.com/rig-c/review/issues/482)


### Bug Fixes

* gate rig modes on refused inspection stages ([#495](https://github.com/rig-c/review/issues/495)) ([0997ce8](https://github.com/rig-c/review/commit/0997ce889a7793f404bbf9c788320bf8c6382a9c))
* refuse parts camera changes after paint failure ([#500](https://github.com/rig-c/review/issues/500)) ([c0cd20d](https://github.com/rig-c/review/commit/c0cd20dc276b8ce7ab5b00ee16f0d64141966403))

## [1.16.7](https://github.com/rig-c/review/compare/v1.16.6...v1.16.7) (2026-11-07)


### Bug Fixes

* resolve directory aliases consistently across output paths ([83c29f4](https://github.com/rig-c/review/commit/83c29f42019ce3244b065548162a03f88b44aaeb))

## [1.16.6](https://github.com/rig-c/review/compare/v1.16.5...v1.16.6) (2026-11-07)


### Bug Fixes

* canonicalize Parts paths across directory aliases ([aa37f34](https://github.com/rig-c/review/commit/aa37f34a720eb138fc89ad8eae81db86f9a39c77))

## [1.16.5](https://github.com/rig-c/review/compare/v1.16.4...v1.16.5) (2026-11-07)


### Bug Fixes

* resolve Parts zoom against the selected frame before paint ([8402a68](https://github.com/rig-c/review/commit/8402a688bbec7074e9781506acdf7661aea17275))

## [1.16.4](https://github.com/rig-c/review/compare/v1.16.3...v1.16.4) (2026-11-06)


### Bug Fixes

* preserve direct handoff for embedded stages ([#456](https://github.com/rig-c/review/issues/456)) ([2020979](https://github.com/rig-c/review/commit/2020979c6ea72bd99dc1a538a28e253ceeaba18b))

## [1.16.3](https://github.com/rig-c/review/compare/v1.16.2...v1.16.3) (2026-11-06)


### Bug Fixes

* expand authored direction keys into the stage ([#454](https://github.com/rig-c/review/issues/454)) ([c747e5e](https://github.com/rig-c/review/commit/c747e5e484d0ce5ae474e3fbf60126efd6b2fc7a))

## [1.16.2](https://github.com/rig-c/review/compare/v1.16.1...v1.16.2) (2026-11-06)


### Bug Fixes

* show producer check verdicts after Apply ([#452](https://github.com/rig-c/review/issues/452)) ([204cf9a](https://github.com/rig-c/review/commit/204cf9a3e5a4ffba4674b64f058d5dcf5760c37c))

## [1.16.1](https://github.com/rig-c/review/compare/v1.16.0...v1.16.1) (2026-11-06)


### Bug Fixes

* preserve bounded correction submit refusals ([#445](https://github.com/rig-c/review/issues/445)) ([cc33832](https://github.com/rig-c/review/commit/cc33832670fc36a037b188499f92054fc3f9cdc0))

## [1.16.0](https://github.com/rig-c/review/compare/v1.15.0...v1.16.0) (2026-11-06)


### Features

* open pre-rig drafts and save joined parts verdicts ([#440](https://github.com/rig-c/review/issues/440)) ([f64fd14](https://github.com/rig-c/review/commit/f64fd14369f56da30dfe5df00fd7dccd97052ccb))

## [1.15.0](https://github.com/rig-c/review/compare/v1.14.1...v1.15.0) (2026-11-06)


### Features

* transport selected Create direction through joined review ([#438](https://github.com/rig-c/review/issues/438)) ([b10e367](https://github.com/rig-c/review/commit/b10e36764d81da4744c0258fa5f41280c8d102a9))

## [1.14.1](https://github.com/rig-c/review/compare/v1.14.0...v1.14.1) (2026-11-06)


### Bug Fixes

* localize generated inspection labels and round turn range ([#434](https://github.com/rig-c/review/issues/434)) ([e398497](https://github.com/rig-c/review/commit/e398497f66631de74ad0d528d13fc1c13b26fd57))

## [1.14.0](https://github.com/rig-c/review/compare/v1.13.0...v1.14.0) (2026-11-06)


### Features

* open the joined project interview in the standard host ([#432](https://github.com/rig-c/review/issues/432)) ([2470116](https://github.com/rig-c/review/commit/24701161695d2159e92fefbc6eb952f3b05b7b91))

## [1.13.0](https://github.com/rig-c/review/compare/v1.12.0...v1.13.0) (2026-11-06)


### Features

* bind described direction corrections to inspected sources ([#429](https://github.com/rig-c/review/issues/429)) ([8bb37b2](https://github.com/rig-c/review/commit/8bb37b24cba58fe2a72e61e7723ae64339c982fb))

## [1.12.0](https://github.com/rig-c/review/compare/v1.11.0...v1.12.0) (2026-11-06)


### Features

* inspect declared direction capabilities and camera metadata ([#426](https://github.com/rig-c/review/issues/426)) ([3b02cb1](https://github.com/rig-c/review/commit/3b02cb1d99d4d72a5e4b372e2d1be7fedc80fc44))

## [1.11.0](https://github.com/rig-c/review/compare/v1.10.2...v1.11.0) (2026-11-06)


### Features

* export explicit source-bound correction handoffs ([#422](https://github.com/rig-c/review/issues/422)) ([1ad9141](https://github.com/rig-c/review/commit/1ad914134f49ed33f78129c7fac0c6da1e9a6b7b))
* inspect create choices with bound parts and explicit picks ([#420](https://github.com/rig-c/review/issues/420)) ([328836d](https://github.com/rig-c/review/commit/328836d25d6cdf18d64d35b02aec2c7282a532ae))

## [1.10.2](https://github.com/rig-c/review/compare/v1.10.1...v1.10.2) (2026-11-06)


### Bug Fixes

* **ci:** condition verdict uploads on producer receipts ([#418](https://github.com/rig-c/review/issues/418)) ([69ae749](https://github.com/rig-c/review/commit/69ae7491388333f9540e1ec271e2d86ad1302e51))

## [1.10.1](https://github.com/rig-c/review/compare/v1.10.0...v1.10.1) (2026-11-05)


### Performance Improvements

* **ci:** reuse verified verdicts for identical trees ([#415](https://github.com/rig-c/review/issues/415)) ([001ea9f](https://github.com/rig-c/review/commit/001ea9f936ca0fabb0eb4f01805170977b9362ad))

## [1.10.0](https://github.com/rig-c/review/compare/v1.9.0...v1.10.0) (2026-11-05)


### Features

* **parts:** compare the declared rig-space painting ([#412](https://github.com/rig-c/review/issues/412)) ([01def15](https://github.com/rig-c/review/commit/01def158d6536d80910e49f011d3f33b64f607d4))
* **stage1:** connect source-bound draft mesh corrections ([#403](https://github.com/rig-c/review/issues/403)) ([60865d1](https://github.com/rig-c/review/commit/60865d128c457d707926747df9e484b7869a8677))


### Bug Fixes

* persist bounded inspection time after idle loops ([#404](https://github.com/rig-c/review/issues/404)) ([63756b3](https://github.com/rig-c/review/commit/63756b3fd463f4cd72aa556d7c383c6caca7e2a2))
* retain inspection phase in animation panels and rebuilds ([#409](https://github.com/rig-c/review/issues/409)) ([677064e](https://github.com/rig-c/review/commit/677064ec5655da92460d0f1b4f88e3eadc87b8d2))
* retain unclassified carried producer reports ([#401](https://github.com/rig-c/review/issues/401)) ([fc96810](https://github.com/rig-c/review/commit/fc96810b78484f9eab928d98434173b09c45f2f7))

## [1.9.0](https://github.com/rig-c/review/compare/v1.8.0...v1.9.0) (2026-11-05)


### Features

* **parts:** approve pending outcomes together and compact the list ([#397](https://github.com/rig-c/review/issues/397)) ([b711ff9](https://github.com/rig-c/review/commit/b711ff99e348ed0ad0dfe76cc48dfa7df927560a))
* **parts:** count explicit part findings separately from check evidence ([#394](https://github.com/rig-c/review/issues/394)) ([1210d7b](https://github.com/rig-c/review/commit/1210d7b2de7e5da4510de741dee3f14c4d4300b0))

## [1.8.0](https://github.com/rig-c/review/compare/v1.7.0...v1.8.0) (2026-11-05)


### Features

* **parts:** inspect assembled package placements and draw order ([#392](https://github.com/rig-c/review/issues/392)) ([48f2a5d](https://github.com/rig-c/review/commit/48f2a5dd23a1f38f8cbc57d356a9d02ff69f0270))

## [1.7.0](https://github.com/rig-c/review/compare/v1.6.0...v1.7.0) (2026-11-05)


### Features

* **parts:** add source-bound pointed comments and shared viewports ([#389](https://github.com/rig-c/review/issues/389)) ([07c07d2](https://github.com/rig-c/review/commit/07c07d254725c97cfc63aa7b028cb8ef8ccf9045))
* **parts:** compare original painting with visual overlays ([#391](https://github.com/rig-c/review/issues/391)) ([80e2a49](https://github.com/rig-c/review/commit/80e2a4986bc60060f68920fc9789c8d9938af7f1))
* **workspace:** add four-stage inspection navigation ([#379](https://github.com/rig-c/review/issues/379)) ([b5f03d8](https://github.com/rig-c/review/commit/b5f03d82e7cf45fe05677910e5d1874f1f8518ed))


### Bug Fixes

* **parts:** distinguish producer rows and group source counts ([#386](https://github.com/rig-c/review/issues/386)) ([c9e5d87](https://github.com/rig-c/review/commit/c9e5d8745f8380574c338779038754f48e8ad944))

## [1.6.0](https://github.com/rig-c/review/compare/v1.5.4...v1.6.0) (2026-11-05)


### Features

* **parts:** inspect and sign off per-part mesh geometry ([#377](https://github.com/rig-c/review/issues/377)) ([136746a](https://github.com/rig-c/review/commit/136746a3d1a581a8ae79c335c9bc6c0b77fcc875))


### Bug Fixes

* **parts:** protect inputs and bound verdict request bytes ([#374](https://github.com/rig-c/review/issues/374)) ([4cccdb3](https://github.com/rig-c/review/commit/4cccdb3e444f31d1fb9e742df6b670d6b952bc8a))

## [1.5.4](https://github.com/rig-c/review/compare/v1.5.3...v1.5.4) (2026-11-04)


### Bug Fixes

* **animate:** keep physics stepping while the clip is paused ([#346](https://github.com/rig-c/review/issues/346)) ([#363](https://github.com/rig-c/review/issues/363)) ([8309837](https://github.com/rig-c/review/commit/8309837aaad4d5f27af2e8ed754b3b725c756490))

## [1.5.3](https://github.com/rig-c/review/compare/v1.5.2...v1.5.3) (2026-11-04)


### Performance Improvements

* **animate:** cut review's per-frame cost on a heavy rig ([#356](https://github.com/rig-c/review/issues/356)) ([#361](https://github.com/rig-c/review/issues/361)) ([2574a7e](https://github.com/rig-c/review/commit/2574a7efa3bc50ffe0287bc3a719be995b823f2e))

## [1.5.2](https://github.com/rig-c/review/compare/v1.5.1...v1.5.2) (2026-11-04)


### Bug Fixes

* **front:** keep the front up on unreadable records; lifecycle tests wait on server events ([#354](https://github.com/rig-c/review/issues/354)) ([#358](https://github.com/rig-c/review/issues/358)) ([77eed85](https://github.com/rig-c/review/commit/77eed8577f52ccdb7f097f8d14480a15fde62ed1))

## [1.5.1](https://github.com/rig-c/review/compare/v1.5.0...v1.5.1) (2026-11-04)


### Performance Improvements

* **animate:** stop re-translating unchanged text on every played frame ([#355](https://github.com/rig-c/review/issues/355)) ([c3303c4](https://github.com/rig-c/review/commit/c3303c434a4aa0d4e3f26b19b4fcbd337a447ac7))

## [1.5.0](https://github.com/rig-c/review/compare/v1.4.4...v1.5.0) (2026-11-04)


### Features

* **chest:** compact detail block layout; draw chest markers only while toggled ([#351](https://github.com/rig-c/review/issues/351)) ([3093e59](https://github.com/rig-c/review/commit/3093e5912fbf33e9aa10dab2ff66f59af653426c))
* **parts:** parts and atlas view with per-part sign-off before rigging ([#348](https://github.com/rig-c/review/issues/348)) ([#353](https://github.com/rig-c/review/issues/353)) ([eabe05d](https://github.com/rig-c/review/commit/eabe05dcd30f3eb5794a6129b0886b48e4710f49))

## [1.4.4](https://github.com/rig-c/review/compare/v1.4.3...v1.4.4) (2026-11-04)


### Bug Fixes

* **animate:** carry physics across the loop wrap and step at a fixed rate ([#349](https://github.com/rig-c/review/issues/349)) ([8ecae37](https://github.com/rig-c/review/commit/8ecae3738f3686cfc5236b445fb3ab3bc3e557d4))

## [1.4.3](https://github.com/rig-c/review/compare/v1.4.2...v1.4.3) (2026-11-03)


### Bug Fixes

* **chest:** disable the chest tools on a rig with no contour mesh, and say why in words ([#342](https://github.com/rig-c/review/issues/342)) ([#343](https://github.com/rig-c/review/issues/343)) ([b55b022](https://github.com/rig-c/review/commit/b55b022dcc8ea64cf5a1931e9851ab6cb3f492f2))

## [1.4.2](https://github.com/rig-c/review/compare/v1.4.1...v1.4.2) (2026-11-03)


### Bug Fixes

* **deps:** pin @rig-c/play 1.22.3, meshes stay on WebGL past the drawing-buffer grant ([#340](https://github.com/rig-c/review/issues/340)) ([50bf7e1](https://github.com/rig-c/review/commit/50bf7e1b2d3c36f269c42f6a90d1bf6980d72182))

## [1.4.1](https://github.com/rig-c/review/compare/v1.4.0...v1.4.1) (2026-11-03)


### Bug Fixes

* **deps:** move the play pin to 1.22.2, which draws a zoomed stage without corruption ([#332](https://github.com/rig-c/review/issues/332)) ([#338](https://github.com/rig-c/review/issues/338)) ([a7e951b](https://github.com/rig-c/review/commit/a7e951b996dd088c0c26a1e84cdcec5603779bcc))

## [1.4.0](https://github.com/rig-c/review/compare/v1.3.0...v1.4.0) (2026-11-03)


### Features

* **stage:** a drag on the rig view pans and moves the physics, as the Family viewer does ([#331](https://github.com/rig-c/review/issues/331)) ([#337](https://github.com/rig-c/review/issues/337)) ([5e137de](https://github.com/rig-c/review/commit/5e137decd7bb07e9b242ce834ff4919011f12311))
* **stage:** preview on hover which part a click would select ([#330](https://github.com/rig-c/review/issues/330)) ([#335](https://github.com/rig-c/review/issues/335)) ([1360932](https://github.com/rig-c/review/commit/1360932e0979bec34bbbb16507d940687343effb))

## [1.3.0](https://github.com/rig-c/review/compare/v1.2.1...v1.3.0) (2026-11-03)


### Features

* **reference:** show the source painting first when the producer handoff knows it ([#329](https://github.com/rig-c/review/issues/329)) ([#333](https://github.com/rig-c/review/issues/333)) ([f150583](https://github.com/rig-c/review/commit/f150583a0652f96f4167ff62f1ac894999282748))

## [1.2.1](https://github.com/rig-c/review/compare/v1.2.0...v1.2.1) (2026-11-03)


### Bug Fixes

* **open:** open a handoff whose config states no contour mesh ([#327](https://github.com/rig-c/review/issues/327)) ([e62b226](https://github.com/rig-c/review/commit/e62b22665d649cb28d80183e646f65f2d2ce29a7))

## [1.2.0](https://github.com/rig-c/review/compare/v1.1.1...v1.2.0) (2026-11-03)


### Features

* **chest:** chest editor at parity with the Family editor ([#307](https://github.com/rig-c/review/issues/307), [#306](https://github.com/rig-c/review/issues/306)) ([#310](https://github.com/rig-c/review/issues/310)) ([5b508c4](https://github.com/rig-c/review/commit/5b508c4d102747903bc76799657faa00191429b4))
* **inspector:** make the block rows real tabs, one panel on screen at a time ([#308](https://github.com/rig-c/review/issues/308)) ([#321](https://github.com/rig-c/review/issues/321)) ([1fb6a2b](https://github.com/rig-c/review/commit/1fb6a2b1732376e7eb79863940640f2231ff3932))


### Bug Fixes

* **chest:** apply seeded bust circles beside other contour parts ([#314](https://github.com/rig-c/review/issues/314)) ([#326](https://github.com/rig-c/review/issues/326)) ([0d4ea31](https://github.com/rig-c/review/commit/0d4ea3129c9a8f00e7083e00fb8f4f55b0031b44))
* **chest:** draw the non-edit overlay when only the generator field is empty ([#323](https://github.com/rig-c/review/issues/323)) ([#325](https://github.com/rig-c/review/issues/325)) ([4e2e035](https://github.com/rig-c/review/commit/4e2e035f2c946b599b1555ca6ae2aa612c1c5933))
* **chest:** keep contour regions the editor did not seed, refuse by name what cannot go back ([#317](https://github.com/rig-c/review/issues/317)) ([#320](https://github.com/rig-c/review/issues/320)) ([a94aea1](https://github.com/rig-c/review/commit/a94aea18a9e6ba43fb7113f5d8931c39f39b29f8))
* **chest:** read an absent contour maxEdge, stray or bridges as the producer does ([#318](https://github.com/rig-c/review/issues/318)) ([#322](https://github.com/rig-c/review/issues/322)) ([e45108f](https://github.com/rig-c/review/commit/e45108fbc70f98e4d13c1f7c8664e8bf943d3289))
* **chest:** seed ellipse-polygon bust regions, refuse other polygons by name ([#315](https://github.com/rig-c/review/issues/315)) ([#316](https://github.com/rig-c/review/issues/316)) ([c9a48a2](https://github.com/rig-c/review/commit/c9a48a287e4e0e2c2119d52dec3877db2eecf759))
* **open:** refuse to start without a loadable model or a ready producer handoff; --view-only asks for the viewer ([#305](https://github.com/rig-c/review/issues/305)) ([#309](https://github.com/rig-c/review/issues/309)) ([579b34b](https://github.com/rig-c/review/commit/579b34b8805464101bd29d6c5d77554a26c4e9fb))
* **strip:** draw in named font families, refuse STRIP_FONT when none is installed ([#319](https://github.com/rig-c/review/issues/319)) ([#324](https://github.com/rig-c/review/issues/324)) ([d18629c](https://github.com/rig-c/review/commit/d18629cc0cc4c302ec4e8d241900876346e07530))

## [1.1.1](https://github.com/rig-c/review/compare/v1.1.0...v1.1.1) (2026-11-02)


### Bug Fixes

* **web:** a stale local draft no longer blocks a review ([#303](https://github.com/rig-c/review/issues/303)) ([b3cbd87](https://github.com/rig-c/review/commit/b3cbd87d3fb28b6a2f914f69ec147f974f1261e1)), closes [#301](https://github.com/rig-c/review/issues/301)

## [1.1.0](https://github.com/rig-c/review/compare/v1.0.1...v1.1.0) (2026-11-02)


### Features

* **i18n:** let a review link choose its language ([#300](https://github.com/rig-c/review/issues/300)) ([db2d6cc](https://github.com/rig-c/review/commit/db2d6cce5e2e3151bfaaaacbbae933fee2b10ac8)), closes [#299](https://github.com/rig-c/review/issues/299)

## [1.0.1](https://github.com/rig-c/review/compare/v1.0.0...v1.0.1) (2026-11-01)


### Bug Fixes

* **cli:** answer --version instead of reading it as a path ([#297](https://github.com/rig-c/review/issues/297)) ([02ca2c9](https://github.com/rig-c/review/commit/02ca2c99e4cedec76c38a75dcd42b83b9d68fa25))

## [1.0.0](https://github.com/rig-c/review/compare/v0.25.2...v1.0.0) (2026-11-01)


### Bug Fixes

* **deps:** move the play pin to 1.22.1 before 1.0 ([#292](https://github.com/rig-c/review/issues/292)) ([3e97f87](https://github.com/rig-c/review/commit/3e97f873ae04da3f38c51c33309791dadbb7242c)), closes [#288](https://github.com/rig-c/review/issues/288)
* **front:** exit when the control directory is gone ([#290](https://github.com/rig-c/review/issues/290)) ([3f74232](https://github.com/rig-c/review/commit/3f742320b7f2d35ef329d18f65b06f19c76f4cbc)), closes [#287](https://github.com/rig-c/review/issues/287)
* **i18n:** translate dynamic strings whole in Korean mode ([#295](https://github.com/rig-c/review/issues/295)) ([df449c5](https://github.com/rig-c/review/commit/df449c55d8f2446892c9c788114ba62159c1e63b))
* **turn-pad:** keep the pad's height while its values change ([7e42575](https://github.com/rig-c/review/commit/7e425758bcc60fd6c8beaf42caed6782ce9586ea)), closes [#289](https://github.com/rig-c/review/issues/289)

## [0.25.2](https://github.com/rig-c/review/compare/v0.25.1...v0.25.2) (2026-11-01)


### Bug Fixes

* **comments:** place the open list below a wrapped view bar ([#285](https://github.com/rig-c/review/issues/285)) ([062d7f9](https://github.com/rig-c/review/commit/062d7f9172ca1a87d0822c62618285a73ee4cbb2)), closes [#284](https://github.com/rig-c/review/issues/284)

## [0.25.1](https://github.com/rig-c/review/compare/v0.25.0...v0.25.1) (2026-11-01)


### Bug Fixes

* **view-bar:** wrap so every control stays reachable when narrow ([#282](https://github.com/rig-c/review/issues/282)) ([7f1a538](https://github.com/rig-c/review/commit/7f1a538b342e0d3d911b0799fa8794f66732a995)), closes [#279](https://github.com/rig-c/review/issues/279)

## [0.25.0](https://github.com/rig-c/review/compare/v0.24.1...v0.25.0) (2026-11-01)


### Features

* **comments:** one comment control for writing, listing and editing ([#277](https://github.com/rig-c/review/issues/277)) ([598d37d](https://github.com/rig-c/review/commit/598d37d651848ad328858280d09f03e516096333)), closes [#276](https://github.com/rig-c/review/issues/276)
* **i18n:** the review app in English and Korean ([#280](https://github.com/rig-c/review/issues/280)) ([de09469](https://github.com/rig-c/review/commit/de09469c2e24ec02794794180d5e200d5d5e4952))

## [0.24.1](https://github.com/rig-c/review/compare/v0.24.0...v0.24.1) (2026-11-01)


### Bug Fixes

* **readme:** title the README @rig-c/review ([#273](https://github.com/rig-c/review/issues/273)) ([d962804](https://github.com/rig-c/review/commit/d962804bf164a67fbd78952d7e96196076664429))

## [0.24.0](https://github.com/rig-c/review/compare/v0.23.0...v0.24.0) (2026-11-01)


### Features

* ship the rig-review agent skill ([#270](https://github.com/rig-c/review/issues/270)) ([e08d217](https://github.com/rig-c/review/commit/e08d217d3fade2687fe0428d388e51a3bf26d8c1)), closes [#269](https://github.com/rig-c/review/issues/269)

## [0.23.0](https://github.com/rig-c/review/compare/v0.22.0...v0.23.0) (2026-11-01)


### Features

* **apply:** state what a rebuild drops before the click ([#268](https://github.com/rig-c/review/issues/268)) ([d5447ad](https://github.com/rig-c/review/commit/d5447ad183e0d16078017b40ea1b9f45b96afd14)), closes [#250](https://github.com/rig-c/review/issues/250)


### Bug Fixes

* **readme:** show the npm badges ([#266](https://github.com/rig-c/review/issues/266)) ([cc13a13](https://github.com/rig-c/review/commit/cc13a130980a585fdf1d55714caab930363af87c)), closes [#265](https://github.com/rig-c/review/issues/265)

## [0.22.0](https://github.com/rig-c/review/compare/v0.21.0...v0.22.0) (2026-11-01)


### Features

* **animate:** edit each build separately in Compare ([#262](https://github.com/rig-c/review/issues/262)) ([05cba0c](https://github.com/rig-c/review/commit/05cba0ceab9cbf4daedd42e6c42697ed8e50186b))
* **animate:** select keys in groups and pose bones on the stage ([#260](https://github.com/rig-c/review/issues/260)) ([b13f0c0](https://github.com/rig-c/review/commit/b13f0c0ab342164d497f924ac4282b0f7016f116))


### Bug Fixes

* show the shared banner ([#264](https://github.com/rig-c/review/issues/264)) ([6bd7acd](https://github.com/rig-c/review/commit/6bd7acd7eced71d6a409a4429891d28a14462e3a)), closes [#263](https://github.com/rig-c/review/issues/263)

## [0.21.0](https://github.com/rig-c/review/compare/v0.20.0...v0.21.0) (2026-11-01)


### Features

* **animate:** a ruler, playhead and internal scroll for the timeline ([#257](https://github.com/rig-c/review/issues/257)) ([90ea3a9](https://github.com/rig-c/review/commit/90ea3a9c1816fa3158377c218a8f8ffcf023feca))
* **animate:** edit curves in the Curves view, and close five dock defects ([#259](https://github.com/rig-c/review/issues/259)) ([36091e7](https://github.com/rig-c/review/commit/36091e79dec552df6057c802f6ea5aff59439bb4))
* **animate:** edit keys in the dopesheet with a pending preview ([#255](https://github.com/rig-c/review/issues/255)) ([2572b92](https://github.com/rig-c/review/commit/2572b924546d9916d1fbf04f3792cdf70ddf95db))
* **animate:** give the timeline its own panel ([#258](https://github.com/rig-c/review/issues/258)) ([fe38d31](https://github.com/rig-c/review/commit/fe38d3180aa624a47d32240e4bfef8bdf4a2c9a4))

## [0.20.0](https://github.com/rig-c/review/compare/v0.19.0...v0.20.0) (2026-10-31)


### Features

* **animate:** Apply a keyed animation edit as a scratch rebuild ([#253](https://github.com/rig-c/review/issues/253)) ([81b4964](https://github.com/rig-c/review/commit/81b49642480c37b40e4057c975bcc162dd5371a4))

## [0.19.0](https://github.com/rig-c/review/compare/v0.18.1...v0.19.0) (2026-10-31)


### Features

* **animate:** pure source ops for editing keyed animations ([#251](https://github.com/rig-c/review/issues/251)) ([138d7de](https://github.com/rig-c/review/commit/138d7de80228f0288e9e03d520c3891930ad356c))

## [0.18.1](https://github.com/rig-c/review/compare/v0.18.0...v0.18.1) (2026-10-31)


### Bug Fixes

* **compare:** hold the picked environment out of Compare ([#248](https://github.com/rig-c/review/issues/248)) ([63a8fea](https://github.com/rig-c/review/commit/63a8fea484204f763b25c48e6480c57976d699e1)), closes [#247](https://github.com/rig-c/review/issues/247)

## [0.18.0](https://github.com/rig-c/review/compare/v0.17.0...v0.18.0) (2026-10-31)


### Features

* **compare:** make Compare a mode in the top switch ([#245](https://github.com/rig-c/review/issues/245)) ([747dcae](https://github.com/rig-c/review/commit/747dcae57ee277d6f31e8f71ab5ad57f5b1d7730))

## [0.17.0](https://github.com/rig-c/review/compare/v0.16.0...v0.17.0) (2026-10-31)


### Features

* **server:** exit when the last review window closes ([#243](https://github.com/rig-c/review/issues/243)) ([b94ba18](https://github.com/rig-c/review/commit/b94ba18275113bf7e2cf855e2f91b53a76d16ce1))

## [0.16.0](https://github.com/rig-c/review/compare/v0.15.1...v0.16.0) (2026-10-31)


### Features

* **parts:** fixed tools, thumbnails in compare, one-line rows ([#241](https://github.com/rig-c/review/issues/241)) ([8d7615b](https://github.com/rig-c/review/commit/8d7615b83d3ecfca918fb47683ee33414ab2490d)), closes [#233](https://github.com/rig-c/review/issues/233)

## [0.15.1](https://github.com/rig-c/review/compare/v0.15.0...v0.15.1) (2026-10-31)


### Bug Fixes

* **compare:** hold the pane footers still during playback ([#239](https://github.com/rig-c/review/issues/239)) ([3779641](https://github.com/rig-c/review/commit/377964103393b91c31685d4e706df763ce15f1a8)), closes [#232](https://github.com/rig-c/review/issues/232)

## [0.15.0](https://github.com/rig-c/review/compare/v0.14.0...v0.15.0) (2026-10-31)


### Features

* **review:** comment on the stage by marking a region on the current view ([#237](https://github.com/rig-c/review/issues/237)) ([6256501](https://github.com/rig-c/review/commit/6256501b2e4ac3c3ec59989db3330fbc0151951e))

## [0.14.0](https://github.com/rig-c/review/compare/v0.13.1...v0.14.0) (2026-10-31)


### Features

* **review:** add a turn pad over a rig's model dials ([#230](https://github.com/rig-c/review/issues/230)) ([94b25c4](https://github.com/rig-c/review/commit/94b25c4e21e4bf13b35e8f8c38e1df1130cb9483)), closes [#229](https://github.com/rig-c/review/issues/229)


### Bug Fixes

* **docs:** replace the README's twenty "see the reference" stubs with one task table ([#228](https://github.com/rig-c/review/issues/228)) ([a725779](https://github.com/rig-c/review/commit/a725779fd0079106f867664550e842aa3b41dc50)), closes [#227](https://github.com/rig-c/review/issues/227)
* **docs:** split the 95 KB README into orientation and shipped reference docs ([#225](https://github.com/rig-c/review/issues/225)) ([3eabbcd](https://github.com/rig-c/review/commit/3eabbcd86418b8d0f030508619a1a11e5b95639f)), closes [#224](https://github.com/rig-c/review/issues/224)

## [0.13.1](https://github.com/rig-c/review/compare/v0.13.0...v0.13.1) (2026-10-29)


### Bug Fixes

* **producer:** resolve the compiler under @rig-c/core as well as rig-c, and refresh package guidance ([#222](https://github.com/rig-c/review/issues/222)) ([42c437b](https://github.com/rig-c/review/commit/42c437b1de57f4e470706efed30af0d162830c93)), closes [#221](https://github.com/rig-c/review/issues/221)

## [0.13.0](https://github.com/rig-c/review/compare/v0.12.0...v0.13.0) (2026-10-28)


### Features

* **release:** publish the convenience alias rig-review from the same release, like rig-parts, rig-play and rig-pose ([#219](https://github.com/rig-c/review/issues/219)) ([6a0e732](https://github.com/rig-c/review/commit/6a0e732c89d7de025993b184b5bdb2b5c3f4d0bd))

## [0.12.0](https://github.com/rig-c/review/compare/v0.11.2...v0.12.0) (2026-10-25)


### Features

* inspect animation keys, curves and bone hierarchy ([#216](https://github.com/rig-c/review/issues/216)) ([86a790c](https://github.com/rig-c/review/commit/86a790c91fb8b46d450f9bde2e7b1fcc01a86ae6))

## [0.11.2](https://github.com/rig-c/review/compare/v0.11.1...v0.11.2) (2026-10-21)


### Bug Fixes

* **ci:** resolve annotated release tags through full refs ([#213](https://github.com/rig-c/review/issues/213)) ([e1e8969](https://github.com/rig-c/review/commit/e1e896942ee8625d5cff1168c96742676bf3b5e6))

## [0.11.1](https://github.com/rig-c/review/compare/v0.11.0...v0.11.1) (2026-10-21)


### Bug Fixes

* **ci:** refuse push releases with mismatched provenance SHA ([#210](https://github.com/rig-c/review/issues/210)) ([0dfab63](https://github.com/rig-c/review/commit/0dfab63522178ae92951b9554a99dd0969ac5a1a))

## [0.11.0](https://github.com/rig-c/review/compare/v0.10.5...v0.11.0) (2026-10-21)


### Features

* **preview:** consume Play context and live physics parameters ([#207](https://github.com/rig-c/review/issues/207)) ([e1ba857](https://github.com/rig-c/review/commit/e1ba85722bb06c063c05c91565dab946de397915))

## [0.10.5](https://github.com/rig-c/review/compare/v0.10.4...v0.10.5) (2026-10-21)


### Bug Fixes

* **mesh:** read setup geometry through the published Play API ([#204](https://github.com/rig-c/review/issues/204)) ([1f0a879](https://github.com/rig-c/review/commit/1f0a8798a1a0cec0f809436f3ddc72bc5665d844))

## [0.10.4](https://github.com/rig-c/review/compare/v0.10.3...v0.10.4) (2026-10-21)


### Performance Improvements

* **mesh:** share the input check across density candidates ([#201](https://github.com/rig-c/review/issues/201)) ([1f47006](https://github.com/rig-c/review/commit/1f47006c092602aaf7985ee0ade27198b73d6c88))

## [0.10.3](https://github.com/rig-c/review/compare/v0.10.2...v0.10.3) (2026-10-21)


### Bug Fixes

* **ci:** a dispatched publish refuses when the run's commit is not the tag's (provenance) ([#199](https://github.com/rig-c/review/issues/199)) ([4c9b363](https://github.com/rig-c/review/commit/4c9b3634243c37b917961f79a1382906dd52c065)), closes [#198](https://github.com/rig-c/review/issues/198)

## [0.10.2](https://github.com/rig-c/review/compare/v0.10.1...v0.10.2) (2026-10-21)


### Bug Fixes

* **ci:** a dispatched publish requires a release-please release and a tag on main ([#193](https://github.com/rig-c/review/issues/193)) ([7977d88](https://github.com/rig-c/review/commit/7977d8864ad64f14dd6fd2687d14cec87f0b18c9))
* range worst frame, nested cloth fields, part image in baseline reach, named build dirs hashed ([#196](https://github.com/rig-c/review/issues/196)) ([b6353f1](https://github.com/rig-c/review/commit/b6353f18f68a5f13bd530a1cc3a161133e7e943a)), closes [#185](https://github.com/rig-c/review/issues/185)
* **state:** one canonical containment check for the review state directory ([#192](https://github.com/rig-c/review/issues/192)) ([c0eae97](https://github.com/rig-c/review/commit/c0eae97b5892532b699dd25560fefb5bf6fe85ff))
* strip ownership race, stale strip pending, last environment frame, wind clock restart (Codex P1s) ([#191](https://github.com/rig-c/review/issues/191)) ([b8792e3](https://github.com/rig-c/review/commit/b8792e396e2ae109004086c227ab5afeeb1359d1))
* **view:** editor UI state — retarget clean flag and seek, undo restores retarget clip, stale label and readouts, off-canvas labels (Codex P2s) ([#197](https://github.com/rig-c/review/issues/197)) ([de04fd2](https://github.com/rig-c/review/commit/de04fd27226eadae7d5910f99b7d3f9d256ac3d8))

## [0.10.1](https://github.com/rig-c/review/compare/v0.10.0...v0.10.1) (2026-10-21)


### Bug Fixes

* **cuts:** adding a cut or patch keeps the config's existing regions ([#190](https://github.com/rig-c/review/issues/190)) ([b2adf48](https://github.com/rig-c/review/commit/b2adf488dfaa98b5f145c0cf47b7777c113e5a3e)), closes [#184](https://github.com/rig-c/review/issues/184)
* **rebuild:** publish "refused" or "failed" only after the job's scratch is removed ([#181](https://github.com/rig-c/review/issues/181)) ([dd71585](https://github.com/rig-c/review/commit/dd715853e1343ddcc3ca1de5e8b63bff38fdc173)), closes [#180](https://github.com/rig-c/review/issues/180)

## [0.10.0](https://github.com/rig-c/review/compare/v0.9.0...v0.10.0) (2026-10-21)


### Features

* **mesh:** a density strip — N candidates of the part's density field side by side, refine between ([#178](https://github.com/rig-c/review/issues/178)) ([c067082](https://github.com/rig-c/review/commit/c067082e001374039beee3aaeac6c45db92ec542)), closes [#173](https://github.com/rig-c/review/issues/173)


### Bug Fixes

* **view:** the Cuts and Cloth blocks mark as applied only the ops of the record on the stage ([#175](https://github.com/rig-c/review/issues/175)) ([312ba57](https://github.com/rig-c/review/commit/312ba570a6070c299c6202aebebc176287d465fc))


### Performance Improvements

* **rebuild:** a patch-remesh Apply reads remesh's own revision check instead of running check a third time ([#176](https://github.com/rig-c/review/issues/176)) ([67e2548](https://github.com/rig-c/review/commit/67e25481432134d1baf61f509f1ea5b6926ed955)), closes [#174](https://github.com/rig-c/review/issues/174)

## [0.9.0](https://github.com/rig-c/review/compare/v0.8.1...v0.9.0) (2026-10-21)


### Features

* **open:** open a rig-parts build root and take the build's own config ([#168](https://github.com/rig-c/review/issues/168)) ([84168f4](https://github.com/rig-c/review/commit/84168f41b90db7a19b4f08a7f9809ad6af8c1f6f)), closes [#149](https://github.com/rig-c/review/issues/149)
* **rebuild:** undo across Applies, N deep, from the applied records ([#171](https://github.com/rig-c/review/issues/171)) ([1161706](https://github.com/rig-c/review/commit/11617062d46cec654cf4a9d86c848efbab465fb7)), closes [#166](https://github.com/rig-c/review/issues/166)


### Bug Fixes

* **rebuild:** say what Apply can still do on a hand-repaired build; correct the retune claim ([#170](https://github.com/rig-c/review/issues/170)) ([6880381](https://github.com/rig-c/review/commit/688038195a5ef4b154b22c7ec6b5a97f81885142)), closes [#148](https://github.com/rig-c/review/issues/148)

## [0.8.1](https://github.com/rig-c/review/compare/v0.8.0...v0.8.1) (2026-10-20)


### Bug Fixes

* **overlay:** marker labels avoid each other on the stage ([#158](https://github.com/rig-c/review/issues/158)) ([784f52e](https://github.com/rig-c/review/commit/784f52ed66c44a44fb0709d3c86281504e884d39)), closes [#147](https://github.com/rig-c/review/issues/147)
* **view:** the rig pane names the frame it shows; the counter reads a retarget build's own clock; no control probe without --control ([#165](https://github.com/rig-c/review/issues/165)) ([ad3bb7a](https://github.com/rig-c/review/commit/ad3bb7a560a8cbf390f4da3011044d7de4b4689e)), closes [#164](https://github.com/rig-c/review/issues/164)

## [0.8.0](https://github.com/rig-c/review/compare/v0.7.1...v0.8.0) (2026-10-20)


### Features

* **animate:** use the watched wind for readings and check — export it as rigc-environment/1, run `check --environment` ([#155](https://github.com/rig-c/review/issues/155)) ([b11ac5c](https://github.com/rig-c/review/commit/b11ac5c0a7fe533f192a5302939546319e339fd0)), closes [#112](https://github.com/rig-c/review/issues/112)
* **setup:** cloth recipe form — edit /cloth/&lt;tag&gt;, re-drafted by `propose --cloth --write-config` and built in scratch ([#156](https://github.com/rig-c/review/issues/156)) ([e3cfca6](https://github.com/rig-c/review/commit/e3cfca67acd7896209ec5110a78dd755a8042f2c)), closes [#111](https://github.com/rig-c/review/issues/111)


### Bug Fixes

* **ci:** publish an already-cut release tag by hand when its publish did not land ([#153](https://github.com/rig-c/review/issues/153)) ([c47a0dd](https://github.com/rig-c/review/commit/c47a0dd622e25c3672161eb001c4ce2f602f7840))


### Performance Improvements

* **rebuild:** a retune Apply reads retune's own revision check instead of running check again ([#157](https://github.com/rig-c/review/issues/157)) ([03dbf92](https://github.com/rig-c/review/commit/03dbf921945553de45a5ff21a0fa33f59ee5a3b9)), closes [#139](https://github.com/rig-c/review/issues/139)

## [0.7.1](https://github.com/rig-c/review/compare/v0.7.0...v0.7.1) (2026-10-20)


### Bug Fixes

* **requirements:** picking a part without a producer handoff no longer throws ([#151](https://github.com/rig-c/review/issues/151)) ([00e8276](https://github.com/rig-c/review/commit/00e82761002a109e4888ab51195b8e6c40a01fe5)), closes [#150](https://github.com/rig-c/review/issues/150)

## [0.7.0](https://github.com/rig-c/review/compare/v0.6.0...v0.7.0) (2026-10-20)


### Features

* **animate:** declare requirements and check them with `rig-parts check --requirements` ([#141](https://github.com/rig-c/review/issues/141)) ([2112cae](https://github.com/rig-c/review/commit/2112cae3b130d63c1ac7742b32ce9c80c6a657a2)), closes [#113](https://github.com/rig-c/review/issues/113)
* **animate:** idle tracks — amp, period, phase, base, chain handles, blink — with a labelled preview and Apply ([#126](https://github.com/rig-c/review/issues/126)) ([db3be7f](https://github.com/rig-c/review/commit/db3be7fcfa0b2f3dbdebab22ada666b492f46ff3))
* **animate:** physics tuning panel — edit declared constraints as config patches and Apply ([#122](https://github.com/rig-c/review/issues/122)) ([d7ebb46](https://github.com/rig-c/review/commit/d7ebb46ad4eeffb79fcba04a6fed698fdd1a670b)), closes [#103](https://github.com/rig-c/review/issues/103)
* **animate:** readings as watch instruments — rigc render readings as timeline ticks ([#123](https://github.com/rig-c/review/issues/123)) ([e0553db](https://github.com/rig-c/review/commit/e0553dbcf4e762e71b194230766cac083c3c8c8c)), closes [#108](https://github.com/rig-c/review/issues/108)
* **animate:** retarget tuning — map editor and flags, rebuilt by `rig-pose` in scratch ([#144](https://github.com/rig-c/review/issues/144)) ([2f6ec2d](https://github.com/rig-c/review/commit/2f6ec2de60371cd76a1d29f8039e9bb2f53981fb)), closes [#114](https://github.com/rig-c/review/issues/114)
* **open:** producer handoff — declare the authoring inputs and hold the baseline ([#119](https://github.com/rig-c/review/issues/119)) ([ea3a1ef](https://github.com/rig-c/review/commit/ea3a1ef4440bfcb063a24f96489e114d147060b3)), closes [#101](https://github.com/rig-c/review/issues/101)
* **rebuild:** config patch and the generic Apply runner ([#120](https://github.com/rig-c/review/issues/120)) ([a00e35c](https://github.com/rig-c/review/commit/a00e35cebf35201d18943c423b7a5af26d29fada)), closes [#102](https://github.com/rig-c/review/issues/102)
* **rebuild:** patches inside retune's scope go through `rig-parts retune` on repaired builds ([#138](https://github.com/rig-c/review/issues/138)) ([52332fb](https://github.com/rig-c/review/commit/52332fb2b291a084700a9e76dff0ae207d3af2e2)), closes [#136](https://github.com/rig-c/review/issues/136)
* **setup:** Apply · Rebuild runs the installed producer and reloads the result ([#116](https://github.com/rig-c/review/issues/116)) ([1e6c25a](https://github.com/rig-c/review/commit/1e6c25aaa80191ea74bbda162b4cc05faf542f4b)), closes [#99](https://github.com/rig-c/review/issues/99)
* **setup:** bone anchors — drag origins, chain points and tips as config patches, checked and applied ([#133](https://github.com/rig-c/review/issues/133)) ([d9eea45](https://github.com/rig-c/review/commit/d9eea451cee01e26c72161d9a7f1b44a4163ad1a)), closes [#109](https://github.com/rig-c/review/issues/109)
* **setup:** chest by landmarks — three points derive the producer's bust circles; export accepts 1–8 regions ([#127](https://github.com/rig-c/review/issues/127)) ([d7f5132](https://github.com/rig-c/review/commit/d7f513251316d67b618604ac4349626139341a74)), closes [#105](https://github.com/rig-c/review/issues/105) [#118](https://github.com/rig-c/review/issues/118)
* **setup:** cuts, patches and limbs — edited on stage, rebuilt by `rig-parts build` in scratch ([#146](https://github.com/rig-c/review/issues/146)) ([070f67d](https://github.com/rig-c/review/commit/070f67d2afb107594fcbed3f55e3e2d65f2ca578))
* **setup:** Edit Mesh Apply runs `rig-parts remesh --delta` and loads the revision ([#140](https://github.com/rig-c/review/issues/140)) ([eefc7ca](https://github.com/rig-c/review/commit/eefc7ca3d49fe69e323e8fd52e7c9e31e8dc5fe8)), closes [#135](https://github.com/rig-c/review/issues/135)
* **setup:** Edit Mesh works in setup space from the model document ([#137](https://github.com/rig-c/review/issues/137)) ([78ca0b7](https://github.com/rig-c/review/commit/78ca0b738dc920bc3a55ea77b3b3293fb3b148fc)), closes [#100](https://github.com/rig-c/review/issues/100)
* **setup:** mesh panel — contour and grid parameters, regions and segments as a remesh entry with Apply ([#128](https://github.com/rig-c/review/issues/128)) ([86caada](https://github.com/rig-c/review/commit/86caada5df44088c7d3257a710e285793f346d81)), closes [#106](https://github.com/rig-c/review/issues/106)
* **setup:** rig fields — rigid part bone, blink still row, stops, inherit, turn depth and pivot ([#134](https://github.com/rig-c/review/issues/134)) ([68868eb](https://github.com/rig-c/review/commit/68868eb7095604f0003705b779b69ff7a720edff)), closes [#110](https://github.com/rig-c/review/issues/110)
* **setup:** weights view — a bone's setup-pose weights over the selected mesh ([#132](https://github.com/rig-c/review/issues/132)) ([9267022](https://github.com/rig-c/review/commit/9267022e8bd14bb5fc9a059805de7d670abcff9c)), closes [#107](https://github.com/rig-c/review/issues/107)
* **workspace:** sticky block row in each inspector section ([#130](https://github.com/rig-c/review/issues/130)) ([8c08513](https://github.com/rig-c/review/commit/8c0851358c51ef65c7b44414af9244c35c5fa88b)), closes [#124](https://github.com/rig-c/review/issues/124)


### Bug Fixes

* **docs:** the producer writes motion in scratch; review never authors keys ([#143](https://github.com/rig-c/review/issues/143)) ([2da25ed](https://github.com/rig-c/review/commit/2da25ed607ef9e69816896c9b57d115be6baf4fa))
* **rebuild:** diff every document the producer writes, per file ([#129](https://github.com/rig-c/review/issues/129)) ([2903251](https://github.com/rig-c/review/commit/2903251ed9bcec3b04e08ffe63fe1c7e6d54d7d1)), closes [#125](https://github.com/rig-c/review/issues/125)
* **requirements:** refuse a self-targeted contact or aim before Add; default the target to another bone ([#145](https://github.com/rig-c/review/issues/145)) ([076dbcf](https://github.com/rig-c/review/commit/076dbcf5c5c9a692d8c025fc87e38b1dcc4caa34)), closes [#142](https://github.com/rig-c/review/issues/142)

## [0.6.0](https://github.com/rig-c/review/compare/v0.5.0...v0.6.0) (2026-10-19)


### Features

* **animate:** environment block — wind, gravity, jolt, drag-to-trail, physics reset, read-only constraints ([#97](https://github.com/rig-c/review/issues/97)) ([aa1eea4](https://github.com/rig-c/review/commit/aa1eea4606be455460a0c139331e6afa55486479)), closes [#94](https://github.com/rig-c/review/issues/94)
* **parts:** one-row header, collapsible settings, toggle selection, minimum thumbnails, on-screen view-region popover ([#93](https://github.com/rig-c/review/issues/93)) ([480d27c](https://github.com/rig-c/review/commit/480d27cf831c48ce1d1ef0e8bd85dc6a34ebdbd9)), closes [#91](https://github.com/rig-c/review/issues/91)
* **setup:** chest-region editor like the family example ([#96](https://github.com/rig-c/review/issues/96)) ([178cce2](https://github.com/rig-c/review/commit/178cce2c089d2307b903bbe9fc336231393f0dd2)), closes [#92](https://github.com/rig-c/review/issues/92)
* **setup:** edit-mesh designation the way Spine's Edit Mesh works ([#98](https://github.com/rig-c/review/issues/98)) ([d12efee](https://github.com/rig-c/review/commit/d12efee6ad28ee35818ee1c8ac1a67d9b52138f6)), closes [#80](https://github.com/rig-c/review/issues/80)

## [0.5.0](https://github.com/rig-c/review/compare/v0.4.0...v0.5.0) (2026-10-19)


### Features

* **setup:** chest-region designation and export ([#89](https://github.com/rig-c/review/issues/89)) ([da03f37](https://github.com/rig-c/review/commit/da03f373459ab1f29aa2d352e3e4849f5e6cb1af)), closes [#78](https://github.com/rig-c/review/issues/78)
* **workspace:** fixed left header, thinner distinct separators, Setup without animation controls, feedback as a modal ([#90](https://github.com/rig-c/review/issues/90)) ([9604e2f](https://github.com/rig-c/review/commit/9604e2f0671529f9768fae4bb2f5b85c14d382d2)), closes [#88](https://github.com/rig-c/review/issues/88)
* **workspace:** thin scrollbars, sticky panel headers, mode switch in the top bar, one-row view bar ([#85](https://github.com/rig-c/review/issues/85)) ([c322868](https://github.com/rig-c/review/commit/c3228685e60c2ac68bed9d923b4bfc4e4b4bcc56)), closes [#84](https://github.com/rig-c/review/issues/84)


### Bug Fixes

* **view:** stop the stage bottom from shaking during playback ([#87](https://github.com/rig-c/review/issues/87)) ([892e137](https://github.com/rig-c/review/commit/892e1373af46433603da50b871dce70224997cf5)), closes [#74](https://github.com/rig-c/review/issues/74)

## [0.4.0](https://github.com/rig-c/review/compare/v0.3.0...v0.4.0) (2026-10-19)


### Features

* **theme:** take the colour tokens from rig-c.org ([#83](https://github.com/rig-c/review/issues/83)) ([8b59b2b](https://github.com/rig-c/review/commit/8b59b2b1cd5239952caca900af71e9b6c1ec8b6c)), closes [#73](https://github.com/rig-c/review/issues/73)
* **workspace:** rework the layout around parts, Setup/Animate/Feedback and a status footer ([#81](https://github.com/rig-c/review/issues/81)) ([d1eb71d](https://github.com/rig-c/review/commit/d1eb71d82b96cd4d651fa386ebcb439c7420d4de)), closes [#75](https://github.com/rig-c/review/issues/75) [#76](https://github.com/rig-c/review/issues/76) [#77](https://github.com/rig-c/review/issues/77) [#79](https://github.com/rig-c/review/issues/79)

## [0.3.0](https://github.com/rig-c/review/compare/v0.2.1...v0.3.0) (2026-10-19)


### Features

* **open:** fix the launcher contract with named refusals ([#72](https://github.com/rig-c/review/issues/72)) ([e027f28](https://github.com/rig-c/review/commit/e027f28521c71d50c070119cac54ec8aa710da6f)), closes [#71](https://github.com/rig-c/review/issues/71)


### Bug Fixes

* redact the write capability from the install smoke's output ([#69](https://github.com/rig-c/review/issues/69)) ([6cbf30d](https://github.com/rig-c/review/commit/6cbf30d23e30f0a353f4d2a16e3d73b84a52c11c)), closes [#67](https://github.com/rig-c/review/issues/67)

## [0.2.1](https://github.com/rig-c/review/compare/v0.2.0...v0.2.1) (2026-10-18)


### Bug Fixes

* **smoke:** read npm 12's pack --json result instead of assuming an array ([#64](https://github.com/rig-c/review/issues/64)) ([e6cb77c](https://github.com/rig-c/review/commit/e6cb77c385c9d80e34b752131998785089290843)), closes [#63](https://github.com/rig-c/review/issues/63)

## [0.2.0](https://github.com/rig-c/review/compare/v0.1.0...v0.2.0) (2026-10-18)


### Features

* inspect actual parts with coherent held-slot identities ([#43](https://github.com/rig-c/review/issues/43)) ([a6f247e](https://github.com/rig-c/review/commit/a6f247e401a239a119a35323d668fe72f8c1cb37))
* offer comparison only when its actual inputs loaded ([#58](https://github.com/rig-c/review/issues/58)) ([7a22cfa](https://github.com/rig-c/review/commit/7a22cfa98b3059669b9630f49eafcc2ab46f8441)), closes [#53](https://github.com/rig-c/review/issues/53)
* resizable remembered panels, workspace Settings and per-tab scroll ([#56](https://github.com/rig-c/review/issues/56)) ([6986fd0](https://github.com/rig-c/review/commit/6986fd09e4d811d3af864ab6c5eff1e5bf80c85e)), closes [#42](https://github.com/rig-c/review/issues/42)
* stable loopback origin for managed inspections with per-instance capabilities ([#57](https://github.com/rig-c/review/issues/57)) ([d2a982b](https://github.com/rig-c/review/commit/d2a982b5472986b58828188a39f9d015dd51f654))


### Bug Fixes

* **parts:** keep the rig drawn when parts inspection is unavailable ([#59](https://github.com/rig-c/review/issues/59)) ([75f9442](https://github.com/rig-c/review/commit/75f944240c9d9efe0633533fe4528c282eaad7e9)), closes [#51](https://github.com/rig-c/review/issues/51)
* **strip:** decode reference frames with -fps_mode passthrough ([#55](https://github.com/rig-c/review/issues/55)) ([f979e71](https://github.com/rig-c/review/commit/f979e7132e4976c023f0ac321387c78ed7806c3e)), closes [#50](https://github.com/rig-c/review/issues/50)
