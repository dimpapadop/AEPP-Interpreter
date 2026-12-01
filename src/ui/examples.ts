const files = import.meta.glob('../../examples/*.glo', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export interface Example { id: string; title: string; description: string; source: string; data?: string }

const META: Record<string, { title: string; description: string; data?: string }> = {
  '01-athroisma-tmima': { title: 'Άθροισμα περιττών (τμήμα κώδικα)', description: 'Αυτοτελές τμήμα χωρίς δηλώσεις — αναμενόμενη έξοδος 100.' },
  '02-mesos-oros': { title: 'Μέσος όρος βαθμών (ΓΛΩΣΣΑ)', description: 'Πλήρες πρόγραμμα με ΔΙΑΒΑΣΕ, ΓΙΑ και ΑΝ.', data: '4\n15\n18.5\n12\n19' },
  '03-mesos-oros-pseudo': { title: 'Μέσος όρος βαθμών (Ψευδογλώσσα)', description: 'Ο ίδιος αλγόριθμος σε Ψευδογλώσσα.', data: '4\n15\n18.5\n12\n19' },
  '04-max-min-pinaka': { title: 'Μέγιστο και ελάχιστο πίνακα', description: 'Μονοδιάστατος πίνακας 10 θέσεων.', data: '23 7 41 15 8 41 3 30 19 12' },
  '05-fysalida': { title: 'Ταξινόμηση φυσαλίδας', description: 'Ταξινόμηση με αντιμεταθέσεις (ευθεία ανταλλαγή).', data: '34 7 23 32 5 62 -4 18' },
  '06-diadiki-anazitisi': { title: 'Δυαδική αναζήτηση', description: 'Αναζήτηση σε ταξινομημένο πίνακα.', data: '13' },
  '07-dysdiastatos': { title: 'Δισδιάστατος πίνακας', description: 'Αθροίσματα γραμμών πίνακα 3×4 (δεδομένα CSV).', data: '1,2,3,4\n5,6,7,8\n9,10,11,12' },
  '08-ypoprogrammata': { title: 'Συνάρτηση και διαδικασία', description: 'Αναδρομικό παραγοντικό και αντιμετάθεση με διαδικασία.', data: '6\n10' },
  '09-epilexe': { title: 'ΕΠΙΛΕΞΕ και έλεγχος εγκυρότητας', description: 'ΑΡΧΗ_ΕΠΑΝΑΛΗΨΗΣ … ΜΕΧΡΙΣ_ΟΤΟΥ και πολλαπλή επιλογή.' },
  '10-syxnotites': { title: 'Πίνακας συχνοτήτων', description: 'Τμήμα κώδικα με δηλώσεις· κατάλληλο για αρχείο χιλιάδων τιμών.' },
};

export const EXAMPLES: Example[] = Object.entries(files)
  .map(([path, source]) => {
    const id = path.split('/').pop()!.replace(/\.glo$/, '');
    const m = META[id] ?? { title: id, description: '' };
    return { id, source, ...m };
  })
  .sort((a, b) => a.id.localeCompare(b.id));
