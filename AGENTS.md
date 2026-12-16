# travel-app: instructions for AI assistants (Antigravity, Claude, Codex)

This file is the single source of rules for this folder. Claude reads it through CLAUDE.md. Change rules here only.

## Rules shared by Claude and Antigravity (and any other assistant)
- The owner is a neurosurgeon, not a programmer. Explain in plain words; give copy-pasteable command blocks when they must run something; ask before anything hard to undo.
- Do not move or rename this folder. launchd agents, Python environments, scripts and git worktrees depend on the exact paths under ~/Services.
- Never put patient data, personal names, emails, keys or account SQL into a git repository. Public repos publish every file.
- Medical content must cite established sources; invent nothing.
- Project index: ~/Services/README.md. Hand-off notes between assistants go in ~/Services/_shared/handoffs/ (see the README there), not on the Desktop.

## This project
- What: Personal travel PWA (Trips), GitHub Pages, own Supabase.
- Group: Personal. Status: Live.
