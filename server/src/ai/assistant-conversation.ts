/** Only complete social turns belong here; attached requests use normal grounding. */
export function socialReply(message: string): string | null {
  const text = message.normalize('NFKC').toLowerCase().trim()
    .replace(/[.!?,…]+$/u, '').trim().replace(/\s+/gu, ' ');
  if (/^(?:hi|hello|hey)(?:,? kobe)?$/u.test(text)) return 'Hi! What can I help you with?';
  if (/^how are you(?:,? kobe)?$/u.test(text)) return 'I’m here and ready to help. How are you?';
  if (/^(?:habari|jambo|hujambo|mambo|salama)(?:,? kobe)?$/u.test(text)) {
    if (text.startsWith('hujambo')) return 'Sijambo! Nikusaidie nini leo?';
    if (text.startsWith('mambo')) return 'Poa! Nikusaidie nini leo?';
    return 'Habari! Nikusaidie nini leo?';
  }
  if (/^(?:thanks|thank you|thanks a lot|thank you so much)(?:,? kobe)?$/u.test(text)) return 'You’re welcome!';
  if (/^asante(?: sana)?(?:,? kobe)?$/u.test(text)) return 'Karibu!';
  return null;
}
