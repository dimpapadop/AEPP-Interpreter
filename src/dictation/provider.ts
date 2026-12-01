export interface Provider { id: 'google' | 'microsoft' | 'apple' | 'samsung' | 'unknown' | 'none'; name: string; browser: string }

/** Ο πάροχος αναγνώρισης ομιλίας που χρησιμοποιεί ο browser για το Web Speech API (για την ενημέρωση συγκατάθεσης). */
export function detectProvider(ua: string): Provider {
  if (/Firefox\//.test(ua) && !/Seamonkey/.test(ua)) return { id: 'none', name: '—', browser: 'Firefox' };
  if (/Edg(e|A|iOS)?\//.test(ua)) return { id: 'microsoft', name: 'Microsoft', browser: 'Microsoft Edge' };
  if (/SamsungBrowser\//.test(ua)) return { id: 'samsung', name: 'Samsung ή Google (ανάλογα με τη συσκευή)', browser: 'Samsung Internet' };
  if (/CriOS\//.test(ua)) return { id: 'apple', name: 'Apple', browser: 'Chrome για iOS (χρησιμοποιεί τη μηχανή του Safari)' };
  if (/OPR\//.test(ua)) return { id: 'google', name: 'Google', browser: 'Opera' };
  if (/Chrome\/|Chromium\//.test(ua)) return { id: 'google', name: 'Google', browser: /Android/.test(ua) ? 'Chrome για Android' : 'Google Chrome / Chromium' };
  if (/Safari\//.test(ua)) return { id: 'apple', name: 'Apple', browser: /iPhone|iPad|iPod/.test(ua) ? 'Safari για iOS' : 'Safari' };
  return { id: 'unknown', name: 'ο πάροχος του browser σας (δεν μπορεί να προσδιοριστεί)', browser: 'άγνωστος browser' };
}

export const CONSENT_VERSION = 1;

/** Κείμενο ενημέρωσης/συγκατάθεσης. */
export function consentText(p: Provider): string[] {
  return [
    `Ο browser σας (${p.browser}) θα χρησιμοποιήσει την υπηρεσία αναγνώρισης ομιλίας της ${p.name} για να μετατρέψει τη φωνή σας σε κείμενο.`,
    'Ανάλογα με τον browser και τις ρυθμίσεις της συσκευής, ο ήχος του μικροφώνου μπορεί να αποσταλεί στους servers του παρόχου (απαιτείται σύνδεση στο δίκτυο) και να υποστεί επεξεργασία σύμφωνα με τους όρους του.',
    'Η εφαρμογή δεν ηχογραφεί, δεν αποθηκεύει και δεν στέλνει ήχο σε δικούς της servers· λαμβάνει μόνο το κείμενο που επιστρέφει ο browser. Το μικρόφωνο είναι ανοιχτό μόνο όσο η υπαγόρευση είναι ενεργή.',
    'Δεν ελέγχουμε πώς ο πάροχος χειρίζεται τα δεδομένα. Αν δεν θέλετε αποστολή φωνής, μη δώσετε συγκατάθεση και χρησιμοποιήστε το φωνητικό πληκτρολόγιο της συσκευής σας (🎤 στο πληκτρολόγιο) μέσα στο πλαίσιο «Ό,τι ακούστηκε».',
  ];
}
