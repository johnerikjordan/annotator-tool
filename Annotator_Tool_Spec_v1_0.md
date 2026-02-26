# Annotation Tool — Build Spec v1.0
## For Claude Code

**Project:** Reusable client feedback annotation overlay  
**Stack:** Vanilla JS snippet + Supabase backend  
**Deployment:** Netlify (annotator tool as its own repo/site)  
**Spec Version:** 1.0  
**Date:** February 24, 2026

---

## What You Are Building

A lightweight JavaScript snippet that, when pasted into any Netlify-hosted client site, adds a client feedback and annotation system on top of that site. It is not part of the site — it is an overlay layer injected at runtime.

The tool has two main states:
1. **Password screen** — shown to all visitors before they can see the site
2. **Normal browsing mode** — site is visible, a small floating feedback icon sits in the bottom-right corner
3. **Annotation mode** — activated by clicking the floating icon; the site scales down, a top header bar appears, a right-side shelf panel appears, and pins/modals appear over the site

---

## Repository & Deployment Architecture

### Two Repos, One Supabase Project

**Repo 1: `annotator-tool`** (what you are building now)
- Deployed to its own Netlify URL (e.g. `https://wowee-annotator.netlify.app`)
- Contains: `annotator.js` (the injectable script), any supporting assets
- This is the tool itself — it gets loaded by client sites

**Repo 2: The client site** (separate, already exists or will be built)
- A normal HTML/CSS/JS site deployed to its own Netlify URL
- Has two script tags added to its `<head>` (see Integration section below)
- Does NOT contain any annotation logic itself

**Supabase:**
- One Supabase project stores all comment data
- Tables: `comments`, `replies`
- The annotator script connects to Supabase directly from the browser using the Supabase JS client and the project's public anon key

---

## Integration: How the Snippet Gets Added to a Client Site

The site owner adds exactly two tags to the client site's `<head>`:

```html
<script>
  window.AnnotatorConfig = {
    sitePassword: "clientpassword123",
    adminPassword: "adminpassword456",
    projectId: "test-site",
    supabaseUrl: "https://xxxx.supabase.co",
    supabaseAnonKey: "your-anon-key-here"
  };
</script>
<script src="https://wowee-annotator.netlify.app/annotator.js" defer></script>
```

The `annotator.js` script reads `window.AnnotatorConfig` on load and uses those values throughout.

`projectId` namespaces all comments in Supabase so one Supabase project can serve multiple client deployments.

---

## Password Screen

### Behavior
- Shown immediately on page load, before any site content is visible
- Covers the full viewport with a clean, minimal overlay
- Contains: a brief label ("This site is password protected"), a password input field, and a submit button
- On correct password entry: overlay fades out, site becomes visible, password status saved to `localStorage` with key `annotator_auth_{projectId}`
- On incorrect password: input shakes, shows "Incorrect password" message, clears input
- On subsequent visits (same browser): if `localStorage` has valid auth, skip password screen entirely

### Design
- Dark semi-transparent overlay (`rgba(0,0,0,0.85)`)
- Centered white card, minimal styling
- No branding required — keep it clean and neutral

---

## Floating Feedback Icon

### Behavior
- Visible at all times once password screen is passed
- Fixed position: bottom-right corner, `32px` from bottom and right edges
- A circular button containing a speech bubble or pin icon (your choice of SVG)
- On click: activates annotation mode
- In annotation mode: the same icon is still visible; clicking it again deactivates annotation mode and returns to normal browsing
- Tooltip on hover: "Give feedback" (normal mode) / "Exit feedback mode" (annotation mode)

---

## Annotation Mode — Layout

When annotation mode is activated:

### What changes
1. A **header bar** appears at the top of the viewport (height: ~48px), dark background, containing the text "Annotation Mode" and a close button (X) on the right
2. A **shelf panel** appears on the right side of the viewport (width: `280px` max, fixed)
3. The **site content area** scales down to fit the remaining space (viewport width minus shelf, viewport height minus header), using CSS `transform: scale()` centered at top-left. The site is NOT resized — it is scaled as a unit so responsive layouts are not affected
4. Comment **location pins** appear over the scaled site at their stored positions

### What does NOT change
- The site's actual DOM is untouched
- No reflow, no resize events fired on the site itself
- The floating feedback icon remains visible

---

## Shelf Panel

### Layout
- Fixed to the right edge of the viewport
- Header: "Comments" label + filter controls
- Body: scrollable feed of comment cards
- Cards are ordered by date descending (newest first) by default

### Filter Bar
A row of toggles at the top of the shelf:
- **Live** (default: ON)
- **Resolved** (default: ON)
- **Archived** (default: OFF)

Each toggle shows/hides that category of comments in both the shelf feed AND the pins on the site. Archived comments only ever appear in the shelf feed, never as pins.

### Comment Cards in the Shelf
Each card shows:
- Commenter name (with purple "Admin" badge if admin)
- Page path label (e.g. `/about`, `/contact`) — truncated if long
- Comment text — truncated at ~80 characters with ellipsis if longer
- State indicator: colored left border (Live = default/blue, Resolved = green, Archived = grey)
- Timestamp (relative: "2 hours ago", "4 days ago")
- Reply count if thread has replies

On click:
- Scrolls the site (within its scaled container) to bring the relevant element into view
- Opens the comment modal beside the element (see Modal section)

### Sort Options
A small sort dropdown or toggle: "Sort by date" / "Sort by unread" (unread = comments the current user has not seen yet; track via localStorage per-comment-id)

---

## Comment Location Pins

### Appearance
- SVG map-pin / teardrop shape
- Live comments: solid blue (`#3B82F6`)
- Resolved comments: semi-transparent green (`rgba(34, 197, 94, 0.6)`)
- Archived comments: not shown as pins

### Positioning
Pins are anchored to DOM elements, not pixel coordinates:
- When a comment is created, store: the CSS selector path to the target element (e.g. `main > section:nth-child(2) > div.hero`) AND the approximate offset within that element (top/left as percentages of the element's bounding rect)
- When rendering pins: resolve the selector, get the current bounding rect of the element, calculate pin position from the percentage offset
- This means pins reposition correctly when the browser is resized

### Interaction
- Click a pin: opens the comment modal for that comment
- Pins should not overlap; if multiple pins are within 24px of each other, cluster them (show a numbered cluster pin; clicking it opens a list of the clustered comments in the modal)

---

## Creating a New Comment (Single Click)

### Flow
1. User is in annotation mode
2. User clicks any element on the scaled site
3. The clicked element is highlighted (outline: 2px dashed blue)
4. A small floating input card appears near the click point (not overlapping the element)
5. Input card contains: name field (pre-filled from localStorage if available), text area, and a cancel button. No save/submit button — auto-save on first character typed in the text area
6. Auto-save: as soon as the user types at least one character, the comment is saved to Supabase with status `live` and the DOM element selector + offset stored
7. A pin appears immediately at the element
8. If user deletes all text, the comment is NOT deleted — it remains as an empty stub. (See deletion rules below.)

### Name Field
- First time: empty, user types their name
- Stored in `localStorage` as `annotator_name`
- Pre-filled on subsequent uses in the same browser
- Name is part of every comment record

---

## Creating a New Comment (Click and Drag Region)

### Flow
1. User click-and-holds on the site, then drags to define a rectangular region
2. A blue dashed rectangle appears as they drag
3. On mouseup: find all DOM elements that intersect or are fully contained within the drag rectangle
4. Store: the list of element selectors, plus the drag rectangle dimensions as percentages of the viewport
5. On re-render: recalculate the displayed rectangle from the stored element bounding boxes (union of all matched elements' bounding rects)
6. The comment input card appears above or below the rectangle
7. Pin appears at the top-left corner of the region

**Fallback:** If DOM element resolution fails (dynamic content changed), fall back to displaying the pin at the stored percentage coordinates with a visual indicator that the exact target may have shifted.

---

## Comment Modal

### Trigger
- Opened by clicking a pin or a shelf card
- Only one modal open at a time

### Position
- Appears beside the target element: tries right first, then left, then below, then above
- Never obscures the target element
- Max width: `320px`

### Contents
**Header:**
- Commenter name (with admin badge if applicable)
- Page path
- Timestamp
- State label (Live / Resolved / Archived)

**Body:**
- Full comment text
- Reply thread below, in chronological order
- Each reply shows: name, timestamp, text

**Reply input:**
- Text area at the bottom
- Auto-saves on first character typed (same pattern as main comment)
- Name pre-filled from localStorage

**Footer actions (vary by state and user type):**

| User type | Comment state | Actions shown |
|---|---|---|
| Any user | Live | Reply |
| Admin | Live | Reply, Resolve |
| Admin | Resolved | Reply, Archive, Re-open |
| Admin | Archived | Re-open |
| Non-admin | Resolved | Reply, Re-open |
| Non-admin | Archived | (view only) |

**Close:** X button in top-right corner of modal, or click anywhere outside the modal

---

## Comment States

### Live
- Default state on creation
- Blue pin
- Visible in shelf (if Live filter ON)
- Visible as pin on site (if Live filter ON)

### Resolved
- Set by admin only
- Semi-transparent green pin
- Visible in shelf (if Resolved filter ON)
- Visible as pin on site (if Resolved filter ON)
- Modal shows "Re-open" button for both admin and non-admin users

### Archived
- Set by admin only, from Resolved state (cannot archive a Live comment directly)
- No pin on site
- Visible only in shelf (if Archived filter ON)
- Cannot be further modified except Re-opened (which sends it back to Live)

### State Transition Rules
```
Live → Resolved (admin only)
Resolved → Archived (admin only)
Resolved → Live (anyone, via Re-open)
Archived → Live (anyone, via Re-open)
```

---

## Admin Mode

### Activation
- The password screen has a small, secondary text link below the main password input: "Admin login"
- Clicking it reveals a second input field for the admin password
- On correct admin password: admin session stored in `localStorage` as `annotator_admin_{projectId}`
- Admin session persists until localStorage is cleared
- In annotation mode, admin is identified with a purple "Admin" badge next to their name

### Admin-only capabilities
- Resolve a comment
- Archive a comment
- (No ability to delete comments — deletion is intentionally disabled for all users to preserve audit trail)

---

## Data Model (Supabase)

### `comments` table

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | Primary key, auto-generated |
| `project_id` | text | From `AnnotatorConfig.projectId` |
| `page_path` | text | e.g. `/about` |
| `commenter_name` | text | As entered by user |
| `is_admin` | boolean | True if created during admin session |
| `text` | text | Comment body |
| `status` | text | `live`, `resolved`, `archived` |
| `selector_path` | text | CSS selector to target element |
| `element_offset_x` | float | 0–1, percentage offset within element |
| `element_offset_y` | float | 0–1, percentage offset within element |
| `region_selectors` | text[] | Array of selectors for drag regions (nullable) |
| `created_at` | timestamptz | Auto |
| `updated_at` | timestamptz | Auto |

### `replies` table

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | Primary key |
| `comment_id` | uuid | Foreign key → `comments.id` |
| `project_id` | text | Denormalized for easy querying |
| `commenter_name` | text | |
| `is_admin` | boolean | |
| `text` | text | |
| `created_at` | timestamptz | Auto |

### Supabase RLS (Row Level Security)
- Enable RLS on both tables
- Allow INSERT and SELECT for anon (the public anon key is used by the browser)
- Allow UPDATE (for status changes) for anon — the tool enforces admin-only logic in JavaScript, not at DB level (acceptable for a low-security staging tool)
- No DELETE policy — deletion is disabled

---

## Supabase Real-Time

Enable real-time subscriptions on the `comments` and `replies` tables. When a new comment or reply is inserted by any user, all open instances of the tool on that site should update automatically (new pin appears, shelf updates) without requiring a page refresh.

---

## Technical Notes & Constraints

### The Scaled Site Container
The annotator script should:
1. Wrap the entire `<body>` contents in a `<div id="annotator-site-wrapper">` on activation
2. Apply `transform: scale(factor)` and `transform-origin: top left` to that wrapper
3. Calculate `factor` as: `(window.innerWidth - 280) / window.innerWidth` for horizontal, and `(window.innerHeight - 48) / window.innerHeight` for vertical — use the smaller of the two
4. On window resize: recalculate and reapply the scale factor
5. On annotation mode exit: remove the transform

### Selector Path Generation
To generate a stable CSS selector for a clicked element:
- Walk up the DOM from the target element to `<body>`
- At each level, use the element's `id` if it has one (most stable)
- Otherwise, use `tagname:nth-child(n)` 
- Stop at `<body>`
- Example output: `section#hero > div.content > p:nth-child(3)`

### Preventing Annotation Interactions from Triggering Site Interactions
When in annotation mode:
- The site wrapper should have `pointer-events: none` on the actual site links/buttons
- The annotation layer captures all click and mousedown events
- On annotation mode exit: restore `pointer-events: auto`

### Script Loading
`annotator.js` should be a single self-contained IIFE (Immediately Invoked Function Expression) with no build step required. Load the Supabase JS client from the Supabase CDN within the script itself if not already present on the page.

### localStorage Keys (all namespaced by projectId)
- `annotator_auth_{projectId}` — site password passed
- `annotator_admin_{projectId}` — admin session active
- `annotator_name` — commenter's name (global, not per-project)
- `annotator_seen_{projectId}` — JSON array of comment IDs seen by this user (for "unread" sorting)

---

## File Structure for the Annotator Repo

```
annotator-tool/
├── annotator.js          ← The injectable script (single file, IIFE)
├── index.html            ← Simple docs/demo page (optional)
├── README.md             ← Setup instructions
└── supabase/
    └── schema.sql        ← SQL to set up the Supabase tables
```

---

## What to Build First (Prototype Order)

Build in this order so there is always something testable at each step:

1. **Password screen** — works standalone, stores auth in localStorage
2. **Floating icon** — appears after auth, toggles annotation mode class on body
3. **Annotation mode layout** — header bar, shelf panel placeholder, site scale-down
4. **Supabase connection** — connect, insert a test comment, read it back
5. **Single-click comment creation** — click element, input card appears, comment saved, pin appears
6. **Comment modal** — click pin, modal opens beside element, shows comment text
7. **Shelf panel** — feeds from Supabase, cards with truncation, filter toggles
8. **Reply threads** — reply input in modal, replies table, thread display
9. **Admin mode** — admin login flow, resolve/archive actions, state transitions
10. **Drag-to-select region** — rectangular selection, multi-element anchoring
11. **Real-time updates** — Supabase subscriptions, live pin/shelf refresh
12. **Pin clustering** — handle overlapping pins

Stop after step 6 for the first testable prototype. Steps 7–12 are the complete version.

---

## Out of Scope for This Build

- User accounts or authentication beyond the simple shared passwords
- Email notifications
- Screenshot capture
- Rich text in comments (plain text only)
- Mobile touch support (desktop browsers only for now)
- Any analytics or usage tracking

---

## Definition of Done (Prototype)

The prototype is testable when:
- [ ] Visiting the client site shows a password screen
- [ ] Correct password reveals the site with the floating icon
- [ ] Clicking the icon activates annotation mode with header, shelf, and scaled site
- [ ] Clicking an element in annotation mode creates a comment and shows a pin
- [ ] Clicking a pin opens the modal with the comment text
- [ ] A second browser/tab visiting the same URL sees the same pins (data persists in Supabase)
- [ ] Clicking the icon again exits annotation mode cleanly
