# AEPP Studio — ενιαία ανάπτυξη

Teacher/Student 0.5.0 baseline + Interpreter 0.5.2 source (candidate integration).

- Read [master rules](../docs/studio/MASTER_RULES.md), [AGENTS.md](../AGENTS.md), and the upstream integration docs.
- Copy `config.example.js` to `config.js` and enter the actual school's URL and **publishable** key locally. Do not commit this file or use a service-role key. Demo mode is available without live credentials.
- From the repository root run `npm ci`, `npm test`, `npm run build`, then copy **all** contents of `dist/` into `studio/interpreter-v052/`. Both HTML files use this same-origin relative path. Serve the studio folder via HTTPS (local development via HTTP localhost). Verify actual version, editor, code loading, microphone permission, and grade/lab regression before deployment. This branch is not a certified release; existing production 0.5.1 remains unchanged.
- The four JSON files under docs/studio/protocols/ and dictionary.json are snapshots, not a local replacement for live Supabase. No real student/assignment data included. No database changes in this commit.

