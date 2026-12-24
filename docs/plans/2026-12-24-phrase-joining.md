# Phrase Joining Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Join adjacent generated phrases or move their shared word boundary without changing timing or individual appearance.

**Architecture:** Discover and snapshot neighboring phrases in the host. Measure regrouped layouts in the panel using existing layout state calculations, then validate the snapshot and apply through the shared phrase update path.

**Tech Stack:** Existing CEP HTML/CSS/JavaScript, ExtendScript and Node test runner; no dependencies.

### Task 1: Native pairing and shared writes

1. Add regression tests in `tests/cep-proof.test.js` for discovery, join/boundary writes, preserved styles/timing and stale/ambiguous input guards. Run `node --test tests/cep-proof.test.js` and confirm new tests fail.
2. Add host pair discovery and validated regroup operations in `prototype/cep/host.jsx`; reuse `updatePhrase` for the write/cache loop and bump its API/bootstrap version in `prototype/cep/main.js`.
3. Run focused host tests until passing.

### Task 2: Compact panel controls

1. Add panel tests in `tests/generator-panel.test.js` for previous/next loading, explicit candidates, full join/boundary previews, paused/busy guards and stale selection.
2. Add a native disclosure with neighbor, boundary, preview and Apply controls in `prototype/cep/index.html`. Wire state in `prototype/cep/main.js`; use `SubtitleLayout.state` to measure each group's cumulative reveal with each graphic's existing font/height. Reset snapshots when phrase/context changes.
3. Run focused panel tests until passing.

### Task 3: Verify and install

1. Run `npm test`, `git diff --check`, and an HTML ID/reference/nesting self-check.
2. Update `README.md` and `docs/ui-polish-review.md` with the workflow and actual verification limits.
3. Run `Install.cmd` to update the installed panel, preserving user settings. Report test results and unverified live checks.
