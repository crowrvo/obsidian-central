// Dias úteis: seg a sex, fora feriados nacionais e folgas. Datas sempre 'YYYY-MM-DD'.
const DAY = 86400000;
const toMs = (s) => Date.parse(s + 'T00:00:00Z');
const toStr = (ms) => new Date(ms).toISOString().slice(0, 10);

// Domingo de Páscoa (algoritmo gregoriano de Meeus/Butcher).
export function easter(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return toStr(Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1));
}

const FIXED = {
  '01-01': 'Confraternização Universal',
  '04-21': 'Tiradentes',
  '05-01': 'Dia do Trabalho',
  '09-07': 'Independência',
  '10-12': 'Nossa Senhora Aparecida',
  '11-02': 'Finados',
  '11-15': 'Proclamação da República',
  '11-20': 'Consciência Negra',
  '12-25': 'Natal',
};

export function holidayName(date) {
  if (FIXED[date.slice(5)]) return FIXED[date.slice(5)];
  return date === toStr(toMs(easter(Number(date.slice(0, 4)))) - 2 * DAY) ? 'Sexta-feira Santa' : '';
}

// [{date, endDate, name}] -> Map(data -> nome)
export function folgaDays(list) {
  const out = new Map();
  for (const f of list) {
    const first = toMs(f.date);
    const last = Math.max(first, toMs(f.endDate || f.date));
    for (let t = first; t <= last && t - first <= 366 * DAY; t += DAY) out.set(toStr(t), f.name || 'Folga');
  }
  return out;
}

export function isWeekend(date) {
  const d = new Date(toMs(date)).getUTCDay();
  return d === 0 || d === 6;
}

// Nome da folga ou do feriado ('' = nenhum).
export function dayOffName(date, folgas) {
  return (folgas && folgas.get(date)) || holidayName(date);
}

export function isDiaUtil(date, folgas) {
  return !isWeekend(date) && !dayOffName(date, folgas);
}

// Primeiro dia útil depois de `date`.
export function proximoDiaUtil(date, folgas) {
  let t = toMs(date);
  for (let i = 0; i < 3660; i++) {
    t += DAY;
    if (isDiaUtil(toStr(t), folgas)) break;
  }
  return toStr(t);
}

// Migração única: os antigos padrões 7/22 viram 10/19. Retorna true se precisa gravar.
export function migrateWorkHours(settings) {
  if (settings.workHoursMigrated) return false;
  if (settings.workStart === 7 && settings.workEnd === 22) { settings.workStart = 10; settings.workEnd = 19; }
  settings.workHoursMigrated = true;
  return true;
}
