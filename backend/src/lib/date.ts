// «Oggi» (YYYY-MM-DD) nel fuso del server (Europe/Rome). `toISOString()` darebbe la data UTC:
// tra mezzanotte e l'1-2 di notte sarebbe ancora «ieri».
export function todayRome(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
}
