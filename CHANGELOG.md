# Changelog

## 0.8.1 — 2026-12-05

Includes the accumulated work previously labeled 0.8.0 locally; 0.8.0 was not published.

- Match event-color links by resolved target across note origins, aliases and relative/full paths, including ordered nested lists and list membership. Keep non-link types strict.
- Deduplicate equivalent resolved source suggestions while preserving a usable resolution context. Reject unresolved or ambiguous targets conservatively and explain scalar-link equality.
- Outline all displayed events for the genuinely focused Markdown note, including roles, rolled projections and overflow. Clear on calendar, modal, non-note or window focus loss.
- Add enabled-by-default focused-note outline controls under Style Settings → NosyCalendar → Highlights; preserve fills, role edges, hover and keyboard focus.
- Share lightweight focus tracking across calendar views/windows without changing notes, queries, period or scroll.
- Open/create daily notes from calendar date links, using the vault's Daily Notes folder/format or a saved plugin path-pattern override. Creation makes empty notes and missing folders without overwriting existing files.
- Improve mobile Day/Week scrolling with a collapsible all-day summary and event list. Move routine result/read-only diagnostics into Calendar details.
- Add context-aware link doubles, cross-note editor/calendar regressions, focus/daily-note tests and physical mouse/touch browser checks.

The user reports successful iteration-10 testing. Native mobile and focus/popout checklist coverage has not been separately confirmed. Requires Obsidian 1.10.0+; plugin ID/folder and saved-rule formats remain unchanged.

## 0.7.1 — 2026-11-23

- Correct the manifest description reported by the community checker.
- Use Obsidian DOM helpers in editors and calendar render hooks while retaining document ownership, detached nodes and window-scoped ID generation.
- Guard unknown color-rule rows and nested literals before accessing fields; retain valid later rows, typed matching and saved IDs.
- Remove a redundant frontmatter assertion and replace important handle-hiding CSS with scoped specificity.
- Add pinned type-aware Obsidian linting, manifest/CSS CI checks, malformed-config and two-document regressions, and selected/focused/hovered continuation/mirror handle checks.

These are local validation results; the external community scanner and native Obsidian popout acceptance require a separate rescan/user test.

## 0.7.0 — 2026-11-22

First public release of NosyCalendar for Obsidian Bases (Obsidian 1.10.0+).

- Day, Week, Month and Year calendars with ISO week indicators.
- Multiple date roles per note, overdue rolling, conditional fills, drag rescheduling and endpoint resizing.
- Theme-aware appearance and optional Style Settings controls.
- Reproducible checks, release automation and complete installed project/dependency notices.

Recurrence and creating events from calendar slots are deferred. Author testing covers Windows desktop; mobile/touch behavior remains unvalidated.
