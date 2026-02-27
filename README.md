# Annotator Tool

A lightweight JavaScript snippet that adds a password-protected client-feedback annotation layer to any Netlify-hosted site. Comments are stored in Supabase and persist across sessions.

A project by [John-Erik Jordan](https://johnerikjordan.com/) — [GitHub](https://github.com/johnerikjordan)

---

## How it works

1. **Client site** adds two `<script>` tags to its `<head>` (config + this script).
2. Visitors see a **password screen** before the site is revealed.
3. After auth, a **floating feedback icon** sits in the bottom-right corner.
4. Clicking the icon activates **Annotation Mode**: the site scales down, a header and shelf panel appear.
5. Click any element on the site → an input card appears → comment is saved to Supabase → a **pin** appears on the element.
6. Click a pin → **comment modal** shows the full text.

---

## Integration snippet

Add this to your client site's `<head>` (before `</head>`):

```html
<script>
  window.AnnotatorConfig = {
    sitePassword:    "your-client-password",
    adminPassword:   "your-admin-password",
    projectId:       "my-project-id",
    supabaseUrl:     "https://xxxx.supabase.co",
    supabaseAnonKey: "your-anon-key"
  };
</script>
<script src="https://design-annotator.netlify.app/annotator.js" defer></script>
```

---

## Supabase setup

Run `supabase/schema.sql` once in the Supabase SQL editor for your project.
It creates the `comments` and `replies` tables with RLS policies.

> The `test-site` project already has the schema applied — no action needed.

---

## Deploying to Netlify

1. Push this repo to GitHub.
2. Connect the repo to Netlify (new site → import from Git).
3. No build command needed — publish directory is the repo root.
4. Netlify serves `annotator.js` at `https://your-site.netlify.app/annotator.js`.
5. Paste that URL into the integration snippet on your client site.

---

## File structure

```
annotator-tool/
├── annotator.js          ← Injectable script (single-file IIFE)
├── index.html            ← Documentation / demo page
├── README.md
└── supabase/
    └── schema.sql        ← SQL to set up Supabase tables + RLS
```

---

## Config reference

| Key | Description |
|---|---|
| `sitePassword` | Password shown to all site visitors |
| `adminPassword` | Secondary password for admin features (resolve/archive) |
| `projectId` | Namespaces comments — one Supabase project can serve multiple client sites |
| `supabaseUrl` | Your Supabase project URL |
| `supabaseAnonKey` | Your Supabase anon / publishable key |

---

## localStorage keys (all browser-local, per-device)

| Key | Stored value |
|---|---|
| `annotator_auth_{projectId}` | `"true"` after site password entered |
| `annotator_admin_{projectId}` | `"true"` after admin password entered |
| `annotator_name` | Commenter's display name (global, shared across projects) |

---

## Features (v0.2)

- [x] Password screen (site + admin login)
- [x] Floating feedback icon
- [x] Annotation mode layout (header bar, shelf panel, scaled site)
- [x] Supabase connection & real-time subscriptions
- [x] Single-click comment creation → pin appears
- [x] Comment modal (click pin to view)
- [x] Shelf comment feed with status filters (live / resolved / archived)
- [x] Threaded replies
- [x] Admin resolve / archive controls
- [x] Pin clustering
- [x] Cross-page comment navigation from the shelf
