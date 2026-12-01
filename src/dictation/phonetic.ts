import { distance, norm } from './text';

/** Φωνητική «διπλοτυπία» των ελληνικών: ει/οι/υι/η/υ → ι, αι → ε, ω → ο, διπλά σύμφωνα → απλά. Για λέξεις που ακούγονται ίδια αλλά γράφονται αλλιώς. */
export function phon(s: string): string {
  return norm(s)
    .replace(/ου/g, 'Ω')
    .replace(/αι/g, 'ε')
    .replace(/ει|οι|υι|η|υ/g, 'ι')
    .replace(/ω/g, 'ο')
    .replace(/Ω/g, 'ου')
    .replace(/([β-ωΩ])\1+/g, '$1');
}

/** Απόσταση φωνητικών μορφών (για ασαφή αντιστοίχιση λέξεων-κλειδιών). */
export const phonDistance = (a: string, b: string) => distance(phon(a), phon(b));
