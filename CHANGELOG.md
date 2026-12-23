# Changelog

## 0.6.19

- Put **Save** and **核查** in their own `.xps-actions` row after X's action group, so X's native reply/repost/like/Grok/bookmark/share controls keep their widths, order and spacing, and the Grok tooltip stays inside the card.
- Normalize CSS line endings in the build so the generated userscript is LF on every platform and matches CI.

## 0.6.18

- Fix masonry suddenly returning to the native single column and staying
  there: a transient bridge failure no longer latches the timeline
  container until navigation or a masonry toggle — rejections now expire
  and retry, bridge reconnects keep retrying slowly instead of giving
  up, and the feed is rediscovered while inactive.

## 0.6.17

- Speed up masonry passes on busy timelines by cutting repeated DOM
  scans: composer detection, module classification, author/reply lookups
  and permalink resolution now reuse per-pass and per-post results
  instead of rescanning every card.

## 0.6.16

- Keep a reply with the post it replies to in the masonry layout —
  including whole reply threads when consecutive posts carry a
  conversation segment — instead of packing the reply into a distant
  column.

## 0.6.15

- Pack a quoting post and the post it quotes as one unit in a single
  masonry column when both are loaded, instead of splitting them across
  distant columns.

## 0.6.14

- Fix the last composer remnant in masonry view: X renders every media
  carousel as a tabless `role="tablist"`, and the composer's own toolbar
  holds an empty one, which stopped the section climb above the textbox
  wrapper — hiding the textbox but leaving the avatar/toolbar row on
  screen. Only a tablist that owns tabs (the For you / Following header)
  ends the climb now.

## 0.6.13

- Hide the inline composer in masonry view for real: it sits in its own
  section above the timeline list, outside the container whose cells are
  scanned, so that section is now hidden directly while the composer is
  empty. A draft, attachment or poll still keeps it on screen.

## 0.6.12

- Fix the post shortcuts staying dead after clicking parts of the page:
  a hidden modal root no longer blocks **w**/**v**/**c**, focus left on
  X's nav or header no longer blocks the masonry digit hints, and a
  shortcut pressed after clicking a post acts on that post while it is
  still in view.

## 0.6.11

- Fix the inline composer staying visible in masonry view: the **Add poll**
  toolbar button and an empty attachments shelf no longer read as a media
  draft, so the empty composer is hidden again. A composer holding an
  attachment or a poll still stays on screen.

## 0.6.10

- Hide the inline composer cell from the masonry timeline — an empty
  inline **What’s happening** box no longer leaves a full-width band in
  the columns. A composer holding a draft (text typed in the textarea
  fallback, emoji-only content, or an attachment/poll) or with focus
  stays on screen.
- Keep the post shortcuts working after a click: **v**/**c**/**w** now
  act on the first post in view when focus sits on a control that owns
  no post, using the same visibility test as **j**/**k**, and stay out
  of open modals and the open navigation drawer.

## 0.6.9

- Hide the inline **Who to follow** module from the masonry timeline — its
  heading, suggested accounts and footer — instead of letting it break the
  columns as a full-width band. The sidebar copy stays hidden with the
  sidebar.

## 0.6.8

- Speed up masonry repacking on busy timelines by skipping probe-only cell
  scans and redundant geometry reads when the layout diagnostic is off, so
  scrolling and new-card injection stay smoother.

## 0.6.7

- Keep masonry cards from jumping between columns or snapping back to an
  estimated height between layout passes, by keeping each cell's identity
  and measurement stable while X reuses wrappers and resolves permalinks.
- Pack promoted posts into a single masonry column like other cards,
  instead of treating a wrapper without its own article as a full-width
  row that levels every column and leaves a blank band above it.
- Stop zero-height placeholder rows from levelling the columns, which
  left blank space above the following cards.
- Add an opt-in masonry layout diagnostic (`?debug=layout` or
  **Alt+Shift+L**) that journals each layout pass — moves, gaps, promoted
  rows and height changes — and overlays the measured boxes, for
  diagnosing layout jumps on a real timeline.

## 0.6.6

- Keep the column selector’s chevron clear of **Cols: Auto** by reserving its
  gutter before the label, instead of letting the shared toolbar padding win.
- Keep X’s action row to its own controls in masonry, where the added **Save**
  and **核查** pills crowded the icons and counts. The pills appear on post
  pages, and the `v` / `c` shortcuts still work on a focused card.

## 0.6.5

- Always require a Simplified Chinese answer for **核查**, even with a custom
  prompt template: the script adds the rule before the template and repeats it
  after the post text, where the source language would otherwise pull Grok to
  English.
- Keep masonry shortcut labels on the card’s left edge near its visible top,
  below the avatar and away from media and player controls, instead of dropping
  them into the middle of a card or onto an avatar.
- Open the native navigation beside the masonry feed from 700 px wide and
  repack the columns when it opens or closes, instead of covering the posts.

## 0.6.4

- Choose Auto or a maximum of 1–6 masonry columns in the expanded panel. The
  setting applies immediately and is remembered separately from the Masonry toggle.

## 0.6.3

- Replace the Move panel button’s repeating dots with a compact six-dot grip
  without changing its hit area or movement controls.

## 0.6.2

- Keep virtual feeds in masonry on Firefox with Tampermonkey by exporting the
  scroller hooks and returning page-owned objects. No new userscript grants.

## 0.6.0

- Open a visible masonry post in a background tab by pressing its displayed
  digit or letter. Labels retain their keys through scrolling and media growth;
  covered, recycled and quote-only targets cannot open an unrelated post.
- Keep shortcut labels outside the feed. They do not measure for, write to or
  change the viewport-first masonry layout introduced in 0.5.19.

## 0.5.18

- Reuse native window geometry until list identities, estimates, card sizes or
  feed width change. Scroll-only work selects the visible window and checks
  pagination, without rediscovering or measuring every mounted card.
- Coalesce native render requests and avoid scheduling layout for unchanged
  candidate windows. Batch card measurements and reuse them for estimates.
- Stop owned Save-label mutations from repeatedly rescanning the same posts.
- Temporarily pause visible-post digit/letter badges, including their observers,
  scroll listeners and hit testing. Keep w/v/c, j/k, Space and native key guards.
- Preserve .17's permissive layout, delayed media updates, bounded native windows,
  load-more and route/disable restoration. Offline source/bundle scroll fixtures
  include before/after counters, frame logs, ordered screenshots and traces;
  live X and physical scrolling smoothness remain unverified.

## 0.5.17

- Keep the control simply Masonry: On/Off; bounded, deduplicated diagnostics stay
  in the console. Missing native slice metadata is reconstructed, not a blocker.
- Restore permissive masonry activation: missing own permalinks, unknown/conflicting
  native identities, placeholder reorder and pending commits no longer block layout.
- Preserve raw native renderer entries and coordinate schemas. Unverified windows
  use estimated geometry plus local DOM packing, with no guessed persistent identity.
- Keep stable known-post columns and persistent shortcut badges. Missing own links
  omit only their badges; unverified cards may lose sticky-column placement.
- Retain bounded native windows, pagination, detail/toggle restoration, drawer,
  keyboard guards and stored data. No new dependencies or Rust changes.

## 0.5.16

- Match explicit tweet identities across native item/list wrapper fields rather
  than letting a list/promoted key hide the post ID; refuse conflicting post IDs.
- Match loading rows independently of DOM child indexes, with unique or
  own-post-bracketed association. Ambiguous or duplicate DOM commits stay native.
- Bound every unmatched commit to six seconds, restore native methods on fallback,
  and retry when the DOM identity/count/order changes, without idle polling.
- Show candidate/DOM counts and sampled field types in fallback status, never
  identifiers or post content. A primitive cursor sample is not a post schema.
- Reproduce the exact .15 all-dash rejection offline and compare the same modeled
  fixture against .13 and fixed source/bundle. Live Tampermonkey remains unverified.

## 0.5.15

- Recover from an initially missing React bridge on the same feed container with
  bounded hydration retries and event-driven recovery, without permanent rejection.
- Discover native pagination callbacks in instance props even when React
  memoized props exist without the callback, matching the supplied upstream.
- Correct .14-only candidate restrictions: recognize wrapper-owned and primitive
  item keys, do not reject identity because position is structured, and preserve
  structured native coordinates/references instead of flattening them.
- Keep missing/repeated non-post loading-row labels from disabling the whole
  feed, without assigning anonymous slots to actual posts.
- Wait for delayed native React commits rather than permanently rejecting a
  known-post mismatch; suspend owned CSS until the commit can be matched.
- Give ambiguous loading-row/post commits a fixed six-second validation grace;
  resume matched commits automatically, otherwise restore native fallback.
- Show requested Masonry On separately from active, waiting or unsupported status
  in the existing panel control. Unknown candidates retain native layout with
  schema-only error context, never post content or identifiers.
- Add offline source/bundle page-world, hydration and native-restoration checks.
  Compare concrete regression shapes with exact .13/.14 release bundles.
  These shapes are modeled, not a live X candidate capture; live manager
  compatibility remains unverified.

## 0.5.14

- Keep placed posts in identity-stable columns as image/quote heights change;
  update downstream vertical positions without greedy cross-column repacking.
- Share synthetic native/rendered geometry, preserve columns through virtual DOM
  recycling and list edits, bound measurements and skip no-op native refreshes.
- Keep masonry badges and per-card keys stable across no-op events, counters and
  image reflow; reconcile geometry in bounded animation frames, not blanking debounce.
- Validate selected own-post mappings independently before background opening.
- Extend digit-first hints with d/e/q/y/z, retaining native navigation/audio
  prefix chains, media/typing guards and existing shortcuts.
- Avoid redundant engine layout writes and notify hints of actual placement changes.
- Add offline source/bundle frame-identity, expanded-pool and stale-key regressions.

## 0.5.13

- Replace the external masonry dependency with a default-on built-in feed engine.
- Adapt shortest-column placement and scoped virtual-scroller support from MIT
  X.com Masonry View 1.7.7, with bounded mounted items and native fallback.
- Keep the full-width landscape drawer, own-permalink digit badges, native quote
  relationships, stored posts/settings and draggable bookmark circle.
- Add a Masonry On/Off recovery control to the existing expanded panel.
- Add standalone source/bundle browser fixtures for absolute virtual lists,
  synthetic pagination, delayed media, replacement, routing and cleanup.
