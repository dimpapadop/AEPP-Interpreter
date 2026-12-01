# Ενσωμάτωση (AEPP Studio ή άλλη εφαρμογή same-origin)

Ο διερμηνευτής είναι ανεξάρτητη εφαρμογή. Όταν φορτώνεται από την ίδια προέλευση (same-origin), π.χ. σε `<iframe src="/interpreter/">`, η εφαρμογή που τον φιλοξενεί μπορεί να τον ελέγχει απευθείας από JavaScript.
Δεν υπάρχει εξάρτηση από πρόχειρο (clipboard), εξωτερικό iframe ή δίκτυο.

## Σταθερότητα και συμβατότητα
- **`window.aepp`** (από την v0.1) — **δεν αλλάζει**: `editor` (`value`, `setValue(text)`, `view`, `insert`, `goToLine`, …), `run()`, `stop()`, `console.programOutput`, `lastDiagnostics`. Προστέθηκε μόνο το πεδίο `version`.
- **`window.AEPPInterpreter`** (από την v0.2, `apiVersion: 1`) — τεκμηριωμένο API. Αλλαγές θα είναι μόνο προσθετικές· ασύμβατες αλλαγές θα αυξάνουν το `apiVersion`.
- Κλειδιά `localStorage` της v0.1 (`aepp.source`, `aepp.original`, `aepp.filename`, `aepp.prefs.v1`) διατηρούνται· οι προτιμήσεις επεκτείνονται χωρίς να χαλούν παλιές τιμές.

## Φόρτωση και ανάκτηση κώδικα
```js
const api = iframe.contentWindow.AEPPInterpreter;      // μετά το load του iframe
api.setSource(text, { name: 'ασκηση1.glo', asOriginal: true });
const mine = api.getSource();     // ακριβώς όπως γράφτηκε (εσοχές, κενά, σκόπιμα λάθη)
api.restoreOriginal();            // επαναφορά του κώδικα που φορτώθηκε με asOriginal
```
Ο κώδικας δεν τροποποιείται ποτέ αυτόματα· το κείμενο διατηρείται byte-προς-byte.

## Αναφορά
| Μέθοδος | Περιγραφή |
|---|---|
| `getSource()` / `setSource(src, {name?, asOriginal?})` | Ανάκτηση / φόρτωση κώδικα (διακόπτει τρέχουσα εκτέλεση). |
| `getOriginalSource()` / `restoreOriginal()` | Αρχικός κώδικας και επαναφορά. |
| `setMode('auto'\|'glossa'\|'pseudo'\|'fragment')` | Λειτουργία γλώσσας. |
| `setInput(text, {separator?, decimalComma?})`, `useInteractiveInput()` | Προκαθορισμένα δεδομένα εισόδου (κείμενο/CSV) ή διαδραστική είσοδος. |
| `run()` → Promise, `stop()`, `pause()`, `resume()`, `step()` | Έλεγχος εκτέλεσης. |
| `getState()` | `'idle' \| 'running' \| 'paused' \| 'input'`. |
| `getOutput()` | Συσσωρευμένη έξοδος προγράμματος. |
| `getResult()` | `{status: 'done'\|'error'\|'stopped', steps, error?, output, finishedAt}` της τελευταίας εκτέλεσης. |
| `getBreakpoints()` / `setBreakpoints(lines)` | Σημεία διακοπής (αριθμοί γραμμών, 1-based). |
| `setPanels({variables, input, keywords, debugbar, …})` | Άνοιγμα/κλείσιμο προαιρετικών πάνελ (π.χ. για δάσκαλο που απενεργοποιεί εργαλεία: δεν ανοίγουν ποτέ αυτόματα). |
| `on('state'\|'done'\|'change', fn)` | Συμβάντα· επιστρέφει συνάρτηση διαγραφής. |

## Περιορισμοί και ευθύνες
- Ο διερμηνευτής **δεν** κρατά ταυτότητα, αναθέσεις ή διαπιστευτήρια, ούτε επικοινωνεί με Supabase ή άλλον server. Αυτά ανήκουν στο Studio.
- Για τοπικά προσχέδια το Studio πρέπει να καθαρίζει/ορίζει τον κώδικα με `setSource` όταν αλλάζει μαθητής/ανάθεση (ο διερμηνευτής αποθηκεύει τον τελευταίο κώδικα στο `localStorage` της προέλευσής του).
- Η ενσωμάτωση μέσω `postMessage` με χειραψία και έλεγχο προέλευσης δεν έχει υλοποιηθεί ακόμη (προγραμματισμένη στο v0.6).
