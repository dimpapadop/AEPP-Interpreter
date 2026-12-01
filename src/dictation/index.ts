/** Module υπαγόρευσης: φυσική ελληνική ομιλία → κώδικας ΓΛΩΣΣΑΣ/Ψευδογλώσσας (headless, χωρίς DOM). */
export { convertDictation, pickBest, scoreText, renderLine, type Conversion, type ConvertOptions, type Note, type Tok } from './convert';
export { applyUtterance, emptyVoice, type VoiceState } from './commands';
export { planInsert, type InsertPlan } from './place';
export { detectProvider, consentText, CONSENT_VERSION, type Provider } from './provider';
