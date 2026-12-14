// Monitores de prontidão (SAE J1979, PID 0101 bytes B, C e D), como o app (Readiness.kt; nomes conferidos por teste):
// quais autodiagnósticos a central suporta e se já completaram desde a última vez que os códigos foram apagados.

/** Byte B: bits 0–2 = suportado, bits 4–6 = incompleto (1) para os monitores contínuos. */
export const CONTINUOUS = [['misfire', 'Falha de ignição'], ['fuel_system', 'Sistema de combustível'], ['components', 'Componentes']];

/** Bytes C (suportado) e D (incompleto), motor a gasolina/etanol. */
export const SPARK = [
  ['catalyst', 'Catalisador'], ['heated_catalyst', 'Catalisador aquecido'], ['evap', 'Sistema evaporativo (cânister)'],
  ['secondary_air', 'Ar secundário'], ['ac_refrigerant', 'Gás do ar-condicionado'], ['o2_sensor', 'Sonda lambda'],
  ['o2_heater', 'Aquecimento da sonda'], ['egr', 'Recirculação de gases (EGR)'],
];

/** Bytes C e D, motor diesel. */
export const COMPRESSION = [
  ['nmhc_catalyst', 'Catalisador NMHC'], ['nox_scr', 'NOx/SCR'], ['reserved2', 'Reservado'],
  ['boost', 'Pressão do turbo'], ['reserved4', 'Reservado'], ['exhaust_sensor', 'Sensor de gases de escape'],
  ['pm_filter', 'Filtro de partículas'], ['egr_vvt', 'EGR/VVT'],
];

const isByte = (v) => Number.isInteger(v) && v >= 0 && v <= 255;

/**
 * Decodifica os três bytes; null se algum faltar. Devolve os monitores suportados, quantos estão em teste e o texto da
 * etiqueta, iguais aos do app ("Todos completos" ou "N em teste").
 */
export function decodeReadiness(b, c, d) {
  if (![b, c, d].every(isByte)) return null;
  const diesel = (b & 0x08) !== 0;
  const monitors = [];
  CONTINUOUS.forEach(([id, name], i) => {
    if ((b >> i) & 1) monitors.push({ id, name, complete: ((b >> (i + 4)) & 1) === 0 });
  });
  (diesel ? COMPRESSION : SPARK).forEach(([id, name], i) => {
    if ((c >> i) & 1 && !id.startsWith('reserved')) monitors.push({ id, name, complete: ((d >> i) & 1) === 0 });
  });
  const pending = monitors.filter((m) => !m.complete).length;
  const allComplete = monitors.length > 0 && pending === 0;
  return { diesel, monitors, pending, allComplete, label: allComplete ? 'Todos completos' : `${pending} em teste` };
}

/** A prontidão que a API manda ({ b, c, d, at }) pronta para a tela, ou null. */
export function readinessView(r) {
  if (!r) return null;
  const out = decodeReadiness(r.b, r.c, r.d);
  return out && { ...out, at: r.at };
}
