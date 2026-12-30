# Project Rules

1. Any `feat` or `fix` change must be developed on a new branch. Keep the change on that branch until the user has tested it and confirmed it passes. Only then merge it into `dev`.
2. The frontend stack is fixed: React, Vite, TypeScript, Tailwind CSS, shadcn/ui, and TipTap. Pin dependency versions exactly and commit the pnpm lockfile. Ask the user before upgrading any dependency or adding a dependency.
3. Do not add a Markdown editor or Markdown preview. Rich text is edited and rendered as HTML.
4. The backend must sanitize all rich-text HTML with `bluemonday`, using an explicit allowlist policy before storing or returning it.
5. Every page must be responsive, support dark mode, and provide loading, empty, and error states where applicable.
6. Do not implement multi-user features, collaboration, comments, likes, or notifications.
7. Build and get approval for the mock UI before integrating it with APIs.
8. Every change must pass the relevant build and tests before it is ready for user testing or merge. If a required check cannot run, report that clearly and do not treat the change as passing.
