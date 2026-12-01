# AEPP Interpreter — Master Development Specification v1.0

## Mission
Build an independent, beautiful, modern Greek educational programming environment for Greek high-school Informatics (Γ΄ Λυκείου). Reference functionality: https://aeppglossa.gr/ and https://users.sch.gr/perge/glo/versions/1.0.8/. Evaluate open-source https://github.com/markoutso/glo and https://github.com/komninoschat/glo before choosing a runtime. Verify licenses, pin revisions, preserve notices, document provenance. Do not copy proprietary code or embed external interpreters. Original UI. No ads or compulsory accounts. Greek interface. Accuracy first.

## Architecture
TypeScript + Vite + CodeMirror 6 (or justified mobile-compatible alternative), modular engine/parser/runtime/editor/debugger/flowchart/trace-table/array-visualizer/transformations/studio-bridge/ui, automated tests, examples, docs. AST with source locations; separate parser, semantic analysis, runtime and rendering. Isolate execution in Web Worker, no eval or arbitrary JS execution. Bound memory, steps, history, output; stop infinite loops without freezing UI. Offline PWA where practical. Headless engine usable for tests and future server-side grading. No database changes in initial phases.

## Language and fragment execution — release blocker
Support full ΓΛΩΣΣΑ programs, full Ψευδογλώσσα algorithms, fragments of either, arrays 1D/2D, functions/procedures with school-correct semantics, scope, parameters. Modes Auto, strict ΓΛΩΣΣΑ, Ψευδογλώσσα, fragment; distinguish permissive practice from strict school syntax. Fragment inference for scalar types/arrays where safe, otherwise ask for dimensions/types/initial values. Never silently fix source, invent values, or display artificial wrappers. Preserve source, intentional mistakes, blanks, line mapping. Accept this exact fragment without header/declarations:
```text
S ← 0
ΓΙΑ i ΑΠΟ 1 ΜΕΧΡΙ 20 ΜΕ_ΒΗΜΑ 2
    S ← S + i
ΤΕΛΟΣ_ΕΠΑΝΑΛΗΨΗΣ
ΓΡΑΨΕ S
```
Expected output 100. Verify against official school books: assignment, ΔΙΑΒΑΣΕ, ΓΡΑΨΕ, ΕΜΦΑΝΙΣΕ as appropriate to dialect, ΑΝ/ΑΛΛΙΩΣ/ΑΛΛΙΩΣ_ΑΝ, ΕΠΙΛΕΞΕ, ΓΙΑ, ΟΣΟ, ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ/ΜΕΧΡΙΣ_ΟΤΟΥ, nesting, arithmetic/comparison/logical operators, DIV/MOD, real/integer/string/boolean types, built-in school functions, comments, array indices and bounds, subprogram semantics. Do not import JS/Python semantics arbitrarily. Document unsupported features honestly.

## UI / UX
Premium clean contemporary design, Greek labels, accessible contrast and keyboard navigation, consistent widths, readable monospace typography, restrained motion, light/dark/system themes. Default workspace ONLY editor + console. All other tools are optional panels, hidden initially: variables, flowchart, trace table, arrays, input data, transformations, keyword bar. Remember preferences locally. Presets Simple, Debug, Teaching, Arrays, Custom.
Desktop: full available width, editor/console side by side, adjustable splitters, optional side panels, maximize and fullscreen, shortcuts.
Mobile: responsive portrait/landscape, full-width editor, console below or tabs, sticky essential controls, touch targets >=44px, no page horizontal overflow, proper virtual keyboard behavior, native text selection and paste, no external iframe clipboard dependency. Test Android Chrome and iOS Safari; clearly distinguish emulation from actual devices. Toolbar for ← ≤ ≥ <> DIV MOD ΚΑΙ Ή ΟΧΙ ΑΝ ΓΙΑ ΟΣΟ ΔΙΑΒΑΣΕ ΓΡΑΨΕ, inserts at cursor. Tablet adapts fluidly.

## Editor
Greek syntax highlighting, line numbers, indentation, snippets and completion, undo/redo, find/replace, optional wrap, font size, formatting, line-level errors with navigation, execution highlighting, breakpoints, import/export code files, local autosave, restore original source on explicit request. Preserve Unicode, original text and intentional gaps. No automatic answer reveal.

## Runtime / debugger
Run, step by instruction, slow run adjustable speed, pause/resume, stop, restart, breakpoints, active source line, condition result, step count, Greek error messages. Preserve final state. Structured execution events, input/output and changes. Responsive while running; worker cancellation and limits. School-correct arithmetic, loops, conditions, arrays, subprograms. Test zero iterations, negative step, step zero, division by zero, uninitialized variables, bounds, nested loops, recursion limits.

## Input and console
Three modes: interactive ΔΙΑΒΑΣΕ, predetermined text, TXT/CSV upload (essential for large arrays). Drag/drop and file picker, UTF-8, edit/preview, configurable separator, quoted CSV fields, documented decimal convention, strings/numbers, deterministic reading order, next value and consumed count, explicit exhaustion handling, restart resets cursor and preserves dataset. Seeded random data generation with count/range and export. Support hundreds/thousands of values. Teacher-assigned data through integration. Console copy/export, output history and readable errors.

## Optional variables
Show only on request. Live name/type/value, previous value optional, changed-value highlight, uninitialized marker, watch list, local scope and call stack, expandable arrays, active condition and outcome. Retain final values. No unnecessary UI updates when hidden.

## Optional flowchart
Generate only on request from AST/control-flow graph, never regex line guessing. School symbols for start/end, assignment, I/O, decisions, all loops, nested constructs and subprograms; correct directed edges and ΝΑΙ/ΟΧΙ labels, correct pre/post-test behavior. Zoom/pan/fit/fullscreen, SVG/PNG/PDF export and print. Active node synchronized to execution, click node to navigate source. Avoid incorrect diagrams; show unsupported warning. Later: editable diagram and reverse code generation. Do not auto-reveal diagram when teacher disables it.

## Optional trace table
Actual execution events, select variables, source line, step number, condition result, input/output, highlight changed values, every instruction or changes-only, bounded history, CSV/PDF export and print. No fabricated traces.

## Optional arrays
1D indexed cells, current index, recent reads/writes, comparisons/swaps. 2D grid, row/column and active cell highlighting, index watches, row/column traversal. Virtualize large arrays. Educational examples for sequential/binary search, bubble/exchange sort, min/max, frequency tables, counters/sums.

## Transformations (later)
AST-based ΓΙΑ↔ΟΣΟ↔ΜΕΧΡΙΣ_ΟΤΟΥ and selection conversions, ΓΛΩΣΣΑ↔Ψευδογλώσσα where valid. Preserve semantics, including zero iterations, negative step, changing bounds and loop variables. Refuse unsafe conversions with reason. Before/after preview, explicit apply, compare runs. Teacher can disable per assignment. No claim of universal equivalence from finite tests.

## Studio integration
Independent app plus embedded same-origin deployment; no external interpreter iframe. Versioned documented bridge via direct JS or postMessage with origin/source validation and handshake. Load source, mode, input, allowed tools; run/stop; get source/results; submit event; restore original. Preserve intentional errors/gaps and indentation. Development questions open blank editor or approved skeleton. Automatic source loading and direct submission without clipboard. Studio owns identity, assignment IDs, common lab account + individual name, persistence/authentication. Scope drafts by assignment/session, clear on student switch. No credentials in public repo; do not modify Supabase or LexaPics. Initial standalone build must work without network/account.

## Future automatic assessment
Headless structured API: source, dialect, input, limits → output, errors, traces, termination status. Multiple weighted test cases, edge cases, expected output comparison, AST-based required/forbidden techniques, teacher rubrics and human override. Hidden tests and authoritative scoring server-side, not trusted browser scores. AI feedback based on exact prompt, submission and reference solution where available; distinguish suggested from confirmed grade. Never execute submitted code as host commands. No student personal data in public repo or test fixtures. Keep assessment separate from interpreter.

## Delivery plan
v0.1: responsive editor + real runtime, full and fragment modes, console and all three input modes (TXT/CSV included). v0.2: step/debugger/optional variables. v0.3: optional correct flowcharts. v0.4: traces/array visualization. v0.5: transformations. v0.6: Studio bridge. v0.7: grading support. v1.0: verified educational release. Incremental commits, stable checkpoints, no regressions. Build and test each milestone. Prioritize functionality over mockups. Do not claim features implemented without real tests.
## Acceptance
At minimum test exact sample fragment =100; full ΓΛΩΣΣΑ and algorithm equivalents; interactive and file input with 1D/2D arrays; loops, conditionals, subprograms; syntax errors with correct source lines; cancellation; optional variables/flowchart hidden initially; responsive widths 360/390/768/1440, keyboard and paste; no external clipboard transfer. Add regression fixtures based on independently written school-style exercises and verified semantics. Document test commands, pass/fail results, limitations, dependencies/licenses, deployment, integration contract. Maintain CHANGELOG.md and STATUS.md. Do not publish private school data. Deliver working code and build artifacts, not just plans.
